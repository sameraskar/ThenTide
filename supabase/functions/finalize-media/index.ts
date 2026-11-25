// Supabase Edge Function: finalize-media (Task 11.3, Req 4.20-4.23, 4.25, 4.26)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { MediaError, validateAndSanitize } from '../_shared/image/index.ts';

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

const EXT_BY_KIND: Record<string, string> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  // 1. Gate: MEDIA_UPLOADS_ENABLED (Req 4.25)
  const uploadsEnabled = (Deno.env.get('MEDIA_UPLOADS_ENABLED') ?? 'false') === 'true';
  if (!uploadsEnabled) {
    return jsonResponse(
      { error: 'TT_MEDIA_UNAVAILABLE', message: 'Photo uploads are currently disabled.' },
      200
    );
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

  // Verify caller user JWT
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

  // Parse request body
  let body: { contribution_id?: string; staging_path?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'TT_VALIDATION', message: 'Invalid JSON request body' }, 400);
  }

  const { contribution_id, staging_path } = body;
  if (!contribution_id || !staging_path) {
    return jsonResponse(
      { error: 'TT_VALIDATION', message: 'Missing contribution_id or staging_path' },
      400
    );
  }

  const serviceClient = createClient(supabaseUrl, serviceRoleKey);

  // 1. Pre-check via private.finalize_precheck
  const { data: precheckData, error: precheckError } = await serviceClient.rpc(
    'worker_finalize_precheck',
    {
      p_uploader: user.id,
      p_contribution_id: contribution_id,
      p_staging_path: staging_path,
    }
  );

  if (precheckError) {
    // Failure at precheck: delete staged object and return error
    await serviceClient.storage.from('capsule-staging').remove([staging_path]);
    return jsonResponse(
      { error: precheckError.message || 'TT_FORBIDDEN', detail: precheckError.details },
      400
    );
  }

  const capsuleId = precheckData?.capsule_id ?? staging_path.split('/')[1];

  // 2. Download staged object with 3 MB hard cap
  const { data: blob, error: downloadError } = await serviceClient.storage
    .from('capsule-staging')
    .download(staging_path);

  if (downloadError || !blob) {
    await serviceClient.storage.from('capsule-staging').remove([staging_path]);
    return jsonResponse(
      { error: 'TT_NOT_FOUND', message: 'Staged media object could not be found' },
      404
    );
  }

  if (blob.size > 3 * 1024 * 1024) {
    await serviceClient.storage.from('capsule-staging').remove([staging_path]);
    return jsonResponse(
      { error: 'TT_MEDIA_TOO_LARGE', message: 'Staged file exceeds 3 MB limit' },
      400
    );
  }

  // 3-6. Sniff, validate dimensions, decode-to-validate, and structurally sanitize
  let validation;
  try {
    const rawBytes = new Uint8Array(await blob.arrayBuffer());
    validation = await validateAndSanitize(rawBytes);
  } catch (err) {
    // Delete staged object on any validation failure
    await serviceClient.storage.from('capsule-staging').remove([staging_path]);
    if (err instanceof MediaError) {
      return jsonResponse({ error: err.code, message: err.message }, 400);
    }
    return jsonResponse(
      { error: 'TT_MEDIA_TYPE', message: err instanceof Error ? err.message : String(err) },
      400
    );
  }

  // 7. Move: upload sanitized bytes to capsule-media
  const ext = EXT_BY_KIND[validation.kind] ?? 'jpg';
  const objectUuid = crypto.randomUUID();
  const finalPath = `capsule/${capsuleId}/${contribution_id}/${objectUuid}.${ext}`;

  const { error: uploadError } = await serviceClient.storage
    .from('capsule-media')
    .upload(finalPath, validation.sanitizedBytes, {
      contentType: validation.mime,
      upsert: false,
    });

  if (uploadError) {
    await serviceClient.storage.from('capsule-staging').remove([staging_path]);
    return jsonResponse(
      { error: 'TT_STORAGE_ERROR', message: 'Failed to write sanitized media object' },
      500
    );
  }

  // 8. Call private.finalize_media_asset (re-checks locks & inserts row)
  const { data: assetData, error: rpcError } = await serviceClient.rpc(
    'worker_finalize_media_asset',
    {
      p_uploader: user.id,
      p_contribution_id: contribution_id,
      p_staging_path: staging_path,
      p_final_path: finalPath,
      p_mime: validation.mime,
      p_size: validation.sizeBytes,
      p_width: validation.width,
      p_height: validation.height,
      p_checksum: validation.checksumSha256,
    }
  );

  if (rpcError) {
    // Delete newly uploaded final object and delete staged object
    await serviceClient.storage.from('capsule-media').remove([finalPath]);
    await serviceClient.storage.from('capsule-staging').remove([staging_path]);
    return jsonResponse(
      { error: rpcError.message || 'TT_VALIDATION', detail: rpcError.details },
      400
    );
  }

  // 9. Cleanup staged object on success
  await serviceClient.storage.from('capsule-staging').remove([staging_path]);

  return jsonResponse({
    ok: true,
    asset_id: assetData.asset_id,
    storage_path: finalPath,
  });
});
