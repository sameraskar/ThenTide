// supabase/functions/keepalive/index.ts
// Supabase Keepalive Edge Function (Task 17.3, Req 21.1, 21.3, 21.4)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { timingSafeEqual } from '../_shared/timing-safe.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-keepalive-secret, content-type',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function extractSecret(req: Request): string | null {
  const headerSecret = req.headers.get('x-keepalive-secret');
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

  // 1. Keepalive secret timing-safe validation (Req 21.3; Property 41)
  const expectedSecret = Deno.env.get('KEEPALIVE_SECRET');
  if (!expectedSecret) {
    return jsonResponse({ error: 'Server configuration error: KEEPALIVE_SECRET not set' }, 500);
  }

  const providedSecret = extractSecret(req);
  if (!providedSecret) {
    return jsonResponse({ error: 'Unauthorized: missing keepalive secret' }, 401);
  }

  const isValidSecret = await timingSafeEqual(providedSecret, expectedSecret);
  if (!isValidSecret) {
    return jsonResponse({ error: 'Unauthorized: invalid keepalive secret' }, 401);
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

  try {
    const { data, error } = await supabase.rpc('worker_keepalive');
    if (error) {
      return jsonResponse({ error: error.message }, 500);
    }
    return jsonResponse(data ?? { ok: true, server_time: new Date().toISOString() }, 200);
  } catch (err) {
    return jsonResponse({ error: String(err) }, 500);
  }
});
