// Pinned WASM decoders for decode-to-validate (Task 11.2, Req 4.21, OD11 Alternative A)
import { type Dimensions, type ImageKind, MediaError } from './types.ts';

interface Decoders {
  decode(kind: ImageKind, bytes: Uint8Array): Promise<{ width: number; height: number }>;
}

let cachedDecoders: Decoders | undefined;

export async function loadDecoders(): Promise<Decoders> {
  if (cachedDecoders) return cachedDecoders;

  try {
    const [jpeg, png, webp] = await Promise.all([
      import('npm:@jsquash/jpeg@1.6.0'),
      import('npm:@jsquash/png@3.1.1'),
      import('npm:@jsquash/webp@1.5.0'),
    ]);

    cachedDecoders = {
      async decode(kind: ImageKind, bytes: Uint8Array) {
        const ab = bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength
        ) as ArrayBuffer;

        let img: { width: number; height: number };
        if (kind === 'jpeg') {
          img = await jpeg.decode(ab);
        } else if (kind === 'png') {
          img = await png.decode(ab);
        } else {
          img = await webp.decode(ab);
        }
        return { width: img.width, height: img.height };
      },
    };
    return cachedDecoders;
  } catch (err) {
    throw new MediaError(
      'TT_MEDIA_UNAVAILABLE',
      `failed to load WebAssembly decoders: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

/**
 * Decodes the image using pinned WebAssembly decoder only to validate pixel data integrity.
 * The decoded pixels are discarded immediately; never re-encoded on the server.
 */
export async function decodeToValidate(
  kind: ImageKind,
  bytes: Uint8Array
): Promise<Dimensions> {
  const decoders = await loadDecoders();
  try {
    return await decoders.decode(kind, bytes);
  } catch (err) {
    throw new MediaError(
      'TT_MEDIA_TYPE',
      `malformed or truncated image data: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}
