// Supabase Edge Function: media-url (Task 11.4, Req 4.12, 4.13, 27.27)
import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

const SIGNED_URL_EXPIRY_SECONDS = 300; // at most 300 s (Req 4.12)

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return jsonResponse({ error: 'TT_UNAUTHENTICATED', message: 'Missing Authorization header' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'TT_INTERNAL', message: 'Server configuration error' }, 500);
  }

  // Authenticate user with their JWT
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
    error: authError,
  } = await userClient.auth.getUser();

  if (authError || !user) {
    return jsonResponse({ error: 'TT_UNAUTHENTICATED', message: 'Invalid or expired session' }, 401);
  }

  // Parse body
  let body: { asset_id?: string; report_id?: string; reason?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'TT_VALIDATION', message: 'Invalid JSON request body' }, 400);
  }

  const { asset_id, report_id, reason } = body;
  if (!asset_id) {
    return jsonResponse({ error: 'TT_VALIDATION', message: 'Missing asset_id parameter' }, 400);
  }

  const serviceClient = createClient(supabaseUrl, serviceRoleKey);
  let bucket = 'capsule-media';
  let storagePath: string;

  if (report_id && reason) {
    // Admin report inspection branch (Req 27.43; full test/implementation in task 27.2)
    const { data: adminPath, error: adminError } = await userClient.rpc(
      'admin_authorize_media_view',
      {
        p_report_id: report_id,
        p_asset_id: asset_id,
        p_reason: reason,
      }
    );
    if (adminError || !adminPath) {
      return jsonResponse(
        { error: adminError?.message || 'TT_FORBIDDEN', message: 'Admin media view not authorized' },
        403
      );
    }
    storagePath = adminPath;
  } else {
    // User-scoped read of media_assets with RLS applied (Req 4.12, 4.13, 27.27)
    // The policy on public.media_assets uses app.can_read_media(media_assets).
    const { data: asset, error: assetError } = await userClient
      .from('media_assets')
      .select('id, bucket, storage_path')
      .eq('id', asset_id)
      .maybeSingle();

    if (assetError || !asset) {
      // Unauthorized or not found
      return jsonResponse(
        {
          error: 'TT_FORBIDDEN',
          message: 'You are not authorized to view this media asset or it does not exist.',
        },
        403
      );
    }

    bucket = asset.bucket;
    storagePath = asset.storage_path;
  }

  // Sign URL using service-role client for at most 300 seconds
  const { data: signedData, error: signError } = await serviceClient.storage
    .from(bucket)
    .createSignedUrl(storagePath, SIGNED_URL_EXPIRY_SECONDS);

  if (signError || !signedData?.signedUrl) {
    return jsonResponse(
      { error: 'TT_STORAGE_ERROR', message: 'Failed to create signed URL' },
      500
    );
  }

  return jsonResponse({
    ok: true,
    signed_url: signedData.signedUrl,
    expires_in: SIGNED_URL_EXPIRY_SECONDS,
  });
});
