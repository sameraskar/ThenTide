// supabase/functions/due-worker/index.ts
// Due_Worker Edge Function (Task 17.3, Req 21.1, 21.2, 21.3, 21.6, 21.7, 21.8, 21.10, 4.24, 20.34)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { timingSafeEqual } from '../_shared/timing-safe.ts';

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

  // 1. Worker Secret timing-safe validation (Req 21.3; Property 41)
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

  const errors: Array<{ step: string; message: string }> = [];

  // Step 1: Execute scheduled lifecycle transitions (Req 21.6; seal, cancel, expire, open)
  let transitions = {
    sealed: 0,
    cancelled: 0,
    invitations_expired: 0,
    requests_expired: 0,
    opened: 0,
    errors: 0,
  };

  try {
    const { data, error } = await supabase.rpc('worker_process_due_transitions', { p_limit: 500 });
    if (error) {
      errors.push({ step: 'process_due_transitions', message: error.message });
    } else if (data) {
      transitions = data;
    }
  } catch (err) {
    errors.push({ step: 'process_due_transitions', message: String(err) });
  }

  // Step 2: AI claim & retries (Req 21.6, 21.8; skip when AI_ENABLED is false)
  const aiJobsRetried = 0;
  // If AI_ENABLED becomes true in future milestone, invocation routes here

  // Step 3: Sandbox deletion (Req 20.26)
  let sandboxesDeleted = 0;
  try {
    const { data, error } = await supabase.rpc('worker_process_due_sandboxes', { p_limit: 50 });
    if (error) {
      errors.push({ step: 'process_due_sandboxes', message: error.message });
    } else if (data && typeof data.sandboxes_deleted === 'number') {
      sandboxesDeleted = data.sandboxes_deleted;
    }
  } catch (err) {
    errors.push({ step: 'process_due_sandboxes', message: String(err) });
  }

  // Step 4: Anonymous Auth user cleanup (Req 20.34, batches of <= 50)
  let anonymousUsersDeleted = 0;
  try {
    const { data: candidates, error } = await supabase.rpc('worker_list_expired_anonymous_users', { p_limit: 50 });
    if (error) {
      errors.push({ step: 'list_expired_anonymous_users', message: error.message });
    } else if (Array.isArray(candidates)) {
      for (const row of candidates) {
        const uid = row.user_id;
        try {
          const { error: delError } = await supabase.auth.admin.deleteUser(uid);
          if (delError) {
            errors.push({ step: `deleteUser:${uid}`, message: delError.message });
          } else {
            anonymousUsersDeleted++;
            // Dequeue and write anonymous deletion audit log (design line 1170)
            const { error: deqError } = await supabase.rpc('worker_record_anonymous_user_deleted', { p_user_id: uid });
            if (deqError) {
              errors.push({ step: `dequeueUser:${uid}`, message: deqError.message });
            }
          }
        } catch (delEx) {
          errors.push({ step: `deleteUser:${uid}`, message: String(delEx) });
        }
      }
    }
  } catch (err) {
    errors.push({ step: 'anonymous_user_cleanup', message: String(err) });
  }

  // Step 5: Staging & orphan media cleanup (Req 4.24)
  let stagingObjectsDeleted = 0;
  let orphanMediaDeleted = 0;

  try {
    // 5a. Stale staging objects (> 24 hours)
    const { data: staleStaging, error: stError } = await supabase.rpc('worker_list_stale_staging_objects');
    if (stError) {
      errors.push({ step: 'list_stale_staging_objects', message: stError.message });
    } else if (Array.isArray(staleStaging) && staleStaging.length > 0) {
      const paths = staleStaging.map((obj: { name: string }) => obj.name);
      const { data: removed, error: rmErr } = await supabase.storage.from('capsule-staging').remove(paths);
      if (rmErr) {
        errors.push({ step: 'remove_stale_staging', message: rmErr.message });
      } else if (removed) {
        stagingObjectsDeleted = removed.length;
      }
    }

    // 5b. Orphaned media objects (> 1 hour with no media_assets reference)
    const { data: orphanMedia, error: orError } = await supabase.rpc('worker_list_orphan_media_objects');
    if (orError) {
      errors.push({ step: 'list_orphan_media_objects', message: orError.message });
    } else if (Array.isArray(orphanMedia) && orphanMedia.length > 0) {
      const paths = orphanMedia.map((obj: { name: string }) => obj.name);
      const { data: removed, error: rmErr } = await supabase.storage.from('capsule-media').remove(paths);
      if (rmErr) {
        errors.push({ step: 'remove_orphan_media', message: rmErr.message });
      } else if (removed) {
        orphanMediaDeleted = removed.length;
      }
    }
  } catch (err) {
    errors.push({ step: 'storage_cleanup', message: String(err) });
  }

  return jsonResponse({
    ok: errors.length === 0,
    sealed: transitions.sealed,
    cancelled: transitions.cancelled,
    invitationsExpired: transitions.invitations_expired,
    requestsExpired: transitions.requests_expired,
    opened: transitions.opened,
    aiJobsRetried,
    sandboxesDeleted,
    anonymousUsersDeleted,
    stagingObjectsDeleted,
    orphanMediaDeleted,
    transitionErrors: transitions.errors,
    failed: errors,
  });
});
