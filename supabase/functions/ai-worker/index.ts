// supabase/functions/ai-worker/index.ts
// AI Worker Edge Function (Task 25.5; Requirements 12.15-12.17, 12.20, 12.22, 12.27, 12.28, 21.8, 28.5)

import { createClient } from 'npm:@supabase/supabase-js@2';
import { timingSafeEqual } from '../_shared/timing-safe.ts';
import {
  AiProviderError,
  getProvider,
} from '../_shared/ai/adapter.ts';
import { buildProviderInput } from '../_shared/ai/input.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-worker-secret, content-type',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function extractSecret(req: Request): string | null {
  const headerSecret = req.headers.get('x-worker-secret');
  if (headerSecret) return headerSecret;

  const authHeader = req.headers.get('Authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }

  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  // 1. Worker secret authentication (Req 21.3)
  const expectedSecret = Deno.env.get('WORKER_SECRET');
  if (!expectedSecret) {
    return jsonResponse({ error: 'Server configuration error: WORKER_SECRET not set' }, 500);
  }

  const providedSecret = extractSecret(req);
  if (!providedSecret) {
    return jsonResponse({ error: 'Unauthorized: missing worker secret' }, 401);
  }

  const isValidSecret = await timingSafeEqual(providedSecret, expectedSecret);
  if (!isValidSecret) {
    return jsonResponse({ error: 'Unauthorized: invalid worker secret' }, 401);
  }

  // 2. Initialize Service-Role Supabase Client
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Server configuration error: Supabase credentials missing' }, 500);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 3. Check AI_ENABLED switch
  const aiEnabledEnv = Deno.env.get('AI_ENABLED');
  const isAiEnabled = aiEnabledEnv === 'true';

  // Synchronize private.ai_runtime_config
  try {
    await supabase
      .from('ai_runtime_config')
      .update({
        enabled: isAiEnabled,
        allows_private_content: false, // Invariant: free tier is false
        updated_at: new Date().toISOString(),
      })
      .eq('id', 1);
  } catch (_e) {
    // Non-blocking sync attempt
  }

  if (!isAiEnabled) {
    return jsonResponse({
      ok: true,
      enabled: false,
      message: 'AI processing is disabled by configuration (AI_ENABLED=false)',
      jobsClaimed: 0,
      jobsCompleted: 0,
    });
  }

  const provider = getProvider({
    AI_ENABLED: aiEnabledEnv,
    AI_PROVIDER_API_KEY: Deno.env.get('AI_PROVIDER_API_KEY'),
    AI_MODEL: Deno.env.get('AI_MODEL'),
    AI_MODEL_FALLBACK: Deno.env.get('AI_MODEL_FALLBACK'),
    AI_ALLOWS_PRIVATE_CONTENT: Deno.env.get('AI_ALLOWS_PRIVATE_CONTENT'),
  });

  // 4. Claim up to 10 jobs (Req 12.20; design lines 897-900)
  const { data: claimedJobs, error: claimErr } = await supabase.rpc('worker_claim_ai_jobs', { p_limit: 10 });
  if (claimErr) {
    return jsonResponse({ error: `claim_ai_jobs failed: ${claimErr.message}` }, 500);
  }

  const jobs = Array.isArray(claimedJobs) ? claimedJobs : [];
  let completed = 0;
  let deferred = 0;
  let notRequested = 0;
  let failed = 0;

  const globalLimit = parseInt(Deno.env.get('AI_DAILY_LIMIT_GLOBAL') || '200', 10);
  const userLimit = parseInt(Deno.env.get('AI_DAILY_LIMIT_PER_USER') || '20', 10);

  for (const job of jobs) {
    try {
      // 5. Evaluate eligibility gate
      const gateResult = await buildProviderInput(job, provider, supabase);

      if (!gateResult.eligible) {
        if (gateResult.status === 'not_requested') {
          notRequested++;
          await supabase
            .from('ai_jobs')
            .update({ status: 'not_requested', updated_at: new Date().toISOString() })
            .eq('id', job.id);

          if (job.job_type === 'capture_snapshot') {
            await supabase.from('ai_context_snapshots').upsert(
              {
                target_type: job.target_type,
                target_id: job.target_id,
                prompt_version: job.prompt_version,
                model: 'none',
                status: 'not_requested',
              },
              { onConflict: 'target_type, target_id, prompt_version' }
            );
          } else {
            await supabase.from('then_now_presentations').upsert(
              {
                contribution_id: job.target_id,
                prompt_version: job.prompt_version,
                model: 'none',
                status: 'not_requested',
              },
              { onConflict: 'contribution_id, prompt_version' }
            );
          }
        } else if (gateResult.status === 'deferred') {
          deferred++;
          await supabase
            .from('ai_jobs')
            .update({ status: 'deferred', updated_at: new Date().toISOString() })
            .eq('id', job.id);
        } else {
          // unavailable
          await supabase
            .from('ai_jobs')
            .update({ status: 'unavailable', updated_at: new Date().toISOString() })
            .eq('id', job.id);
        }
        continue;
      }

      // 6. Check daily usage limits & reserve slot (Req 12.26, 12.27)
      const { data: reserveOk, error: resErr } = await supabase.rpc('worker_ai_reserve', {
        p_user: gateResult.userId,
        p_global_limit: globalLimit,
        p_user_limit: userLimit,
      });

      if (resErr || !reserveOk) {
        // Daily quota reached: stay awaiting_retry until next UTC midnight without burning a retry count
        const tomorrow = new Date();
        tomorrow.setUTCHours(24, 0, 0, 0);

        await supabase
          .from('ai_jobs')
          .update({
            status: 'awaiting_retry',
            next_attempt_at: tomorrow.toISOString(),
            error_summary: 'daily_limit_reached',
            updated_at: new Date().toISOString(),
          })
          .eq('id', job.id);
        continue;
      }

      // 7. Call AI Provider
      if (!provider) continue;
      const rawResult = await provider.generate(gateResult.request, AbortSignal.timeout(30_000));

      // 8. Process and store output
      if (rawResult.kind === 'capture') {
        const out = rawResult.output as any;
        await supabase.from('ai_context_snapshots').upsert(
          {
            target_type: job.target_type,
            target_id: job.target_id,
            prompt_version: job.prompt_version,
            classification: out?.classification || 'insufficient_evidence',
            evidence_label: out?.evidence_label || 'UNVERIFIED',
            summary: out?.summary || [],
            claims: out?.claims || [],
            missing_evidence: Boolean(out?.missingEvidence),
            provider: provider.name,
            model: rawResult.modelUsed,
            status: 'ready',
            generated_at: new Date().toISOString(),
          },
          { onConflict: 'target_type, target_id, prompt_version' }
        );
      } else {
        const pres = rawResult.output as any;
        await supabase.from('then_now_presentations').upsert(
          {
            contribution_id: job.target_id,
            prompt_version: job.prompt_version,
            known_then: pres?.knownThen,
            happened_later: pres?.happenedLater,
            bigger_picture: pres?.biggerPicture,
            perspectives: pres?.perspectives,
            outcome: pres?.outcome || 'unresolved',
            model: rawResult.modelUsed,
            status: 'ready',
            generated_at: new Date().toISOString(),
          },
          { onConflict: 'contribution_id, prompt_version' }
        );
      }

      await supabase
        .from('ai_jobs')
        .update({
          status: 'ready',
          updated_at: new Date().toISOString(),
        })
        .eq('id', job.id);

      completed++;
    } catch (jobErr) {
      // 9. Error and retry handling (Req 12.20; 60s backoff, max 3 retries -> failed)
      failed++;
      const currentRetry = typeof job.retry_count === 'number' ? job.retry_count : 0;
      const category = jobErr instanceof AiProviderError ? jobErr.category : 'other';

      if (currentRetry < 3) {
        const nextAttempt = new Date(Date.now() + 60_000);
        await supabase
          .from('ai_jobs')
          .update({
            status: 'awaiting_retry',
            retry_count: currentRetry + 1,
            next_attempt_at: nextAttempt.toISOString(),
            error_summary: category,
            updated_at: new Date().toISOString(),
          })
          .eq('id', job.id);
      } else {
        await supabase
          .from('ai_jobs')
          .update({
            status: 'failed',
            retry_count: 4,
            error_summary: category,
            updated_at: new Date().toISOString(),
          })
          .eq('id', job.id);

        if (job.job_type === 'capture_snapshot') {
          await supabase.from('ai_context_snapshots').upsert(
            {
              target_type: job.target_type,
              target_id: job.target_id,
              prompt_version: job.prompt_version,
              model: 'failed',
              status: 'failed',
            },
            { onConflict: 'target_type, target_id, prompt_version' }
          );
        } else {
          await supabase.from('then_now_presentations').upsert(
            {
              contribution_id: job.target_id,
              prompt_version: job.prompt_version,
              model: 'failed',
              status: 'failed',
            },
            { onConflict: 'contribution_id, prompt_version' }
          );
        }
      }
    }
  }

  return jsonResponse({
    ok: true,
    jobsClaimed: jobs.length,
    jobsCompleted: completed,
    deferred,
    notRequested,
    failed,
  });
});
