// supabase/functions/fetch-source-metadata/index.ts
// Edge Function for SSRF-safe metadata fetching (Task 23.4)
// Requirements: 11.1, 11.3, 11.7, 11.22, 11.23, 11.25, 11.26, 20.30. Design lines 774-796.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { pinningAvailable } from '../_shared/ssrf/capabilities.ts';
import { pinnedFetch } from '../_shared/ssrf/http1.ts';
import { extractMetadata } from '../_shared/ssrf/html-meta.ts';
import { validateUrl, FetchFail } from '../_shared/ssrf/url.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function jsonResponse(data: Record<string, any>, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function unavailableResponse(): Response {
  return jsonResponse({ status: 'metadata_unavailable', manualEntry: true });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  try {
    // 1. Check feature flag (Req 11.25, 11.26: EXTERNAL_FETCH_ENABLED defaults to false)
    const externalFetchEnabled = Deno.env.get('EXTERNAL_FETCH_ENABLED') === 'true';
    if (!externalFetchEnabled) {
      return unavailableResponse();
    }

    // 2. Authentication check (Req 11.1, 11.7)
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return unavailableResponse();
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    if (!supabaseUrl || !serviceRoleKey) {
      return unavailableResponse();
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const token = authHeader.replace(/^Bearer\s+/i, '');
    const { data: { user }, error: authError } = await adminClient.auth.getUser(token);
    if (authError || !user) {
      return unavailableResponse();
    }

    // 3. Parse input: source_card_id only (Req 11.7: URL is NEVER taken from request body)
    let body: any = {};
    try {
      body = await req.json();
    } catch {
      return unavailableResponse();
    }

    const sourceCardId = body?.source_card_id;
    if (!sourceCardId || typeof sourceCardId !== 'string') {
      return unavailableResponse();
    }

    // 4. Load source card from database (verifying author and demo scope)
    const { data: card, error: cardError } = await adminClient
      .from('source_cards')
      .select('id, author_id, url, demo_scope, sandbox_id, event_id, contribution_id')
      .eq('id', sourceCardId)
      .maybeSingle();

    if (cardError || !card) {
      return unavailableResponse();
    }

    // Author check
    if (card.author_id !== user.id) {
      return unavailableResponse();
    }

    // Sandbox check (Req 20.30: Sandbox cards return unavailable without network access)
    if (card.demo_scope !== 'none' || card.sandbox_id !== null) {
      return unavailableResponse();
    }

    // Check runtime IP-pinning capability
    if (!pinningAvailable) {
      return unavailableResponse();
    }

    // 5. Perform pinned fetch and metadata extraction
    try {
      const fetchRes = await pinnedFetch(card.url);
      const meta = extractMetadata(fetchRes.body);

      // Persist extracted metadata
      const updatePayload: Record<string, any> = {
        title: meta.title,
        publisher: meta.publisher,
        description: meta.description,
        thumbnail_url: meta.thumbnailUrl,
        metadata_status: 'ok',
        metadata_retrieved_at: new Date().toISOString(),
      };

      if (meta.publishedAt) {
        try {
          updatePayload.published_at = new Date(meta.publishedAt).toISOString();
        } catch {
          // ignore date parse failure
        }
      }

      await adminClient
        .from('source_cards')
        .update(updatePayload)
        .eq('id', card.id);

      return jsonResponse({
        status: 'ok',
        title: meta.title,
        publisher: meta.publisher,
        published_at: updatePayload.published_at ?? null,
        thumbnail_url: meta.thumbnailUrl,
      });
    } catch (err: any) {
      // Req 11.23: audit log on unexpected network/TLS errors without query string or body
      if (err instanceof FetchFail) {
        if (err.category === 'network') {
          try {
            const parsed = validateUrl(card.url);
            await adminClient.rpc('worker_audit_source_fetch', {
              p_source_card_id: card.id,
              p_outcome: 'network_error',
              p_metadata: {
                category: err.category,
                scheme: parsed.url.protocol,
                hostname: parsed.host,
                at: new Date().toISOString(),
              },
            });
          } catch {
            // Ignore audit write failure
          }
        }
      }

      return unavailableResponse();
    }
  } catch {
    return unavailableResponse();
  }
});
