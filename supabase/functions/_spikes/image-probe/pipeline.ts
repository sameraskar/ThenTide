// Spike S3: finalize-media processing pipeline (sniff, header dimensions, decode, re-encode).
// Pinned WASM codecs: @jsquash/jpeg 1.6.0 (MozJPEG), @jsquash/png 3.1.1 (Rust png crate),
// @jsquash/webp 1.5.0 (libwebp). Exact versions, no ranges.
import { sanitize } from "./sanitize.ts";
import {
  checkBudget,
  type Dimensions,
  type ImageKind,
  MediaError,
  MIME_BY_KIND,
  parseDimensions,
  sniff,
} from "./header.ts";

export const MAX_OUTPUT_BYTES = 3 * 1024 * 1024; // 3,145,728
export const TARGET_QUALITY = 85;
const MIN_QUALITY = 40;

export interface Codecs {
  decode(kind: ImageKind, bytes: Uint8Array): Promise<ImageData>;
  encode(kind: ImageKind, img: ImageData, quality: number): Promise<Uint8Array>;
}

/** Counters so tests can prove that a rejected file never reached a decoder. */
export const stats = { decodes: 0, encodes: 0 };

let cached: Codecs | undefined;
export async function loadCodecs(): Promise<Codecs> {
  if (cached) return cached;
  const [jpeg, png, webp] = await Promise.all([
    import("npm:@jsquash/jpeg@1.6.0"),
    import("npm:@jsquash/png@3.1.1"),
    import("npm:@jsquash/webp@1.5.0"),
  ]);
  cached = {
    async decode(kind, bytes) {
      stats.decodes++;
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      if (kind === "jpeg") return await jpeg.decode(ab);
      if (kind === "png") return await png.decode(ab);
      return await webp.decode(ab);
    },
    async encode(kind, img, quality) {
      stats.encodes++;
      let ab: ArrayBuffer;
      const fast = (Deno.env.get("TT_PROFILE") ?? "default") === "fast";
      if (kind === "jpeg") {
        ab = await jpeg.encode(
          img,
          fast ? { quality, progressive: false, optimize_coding: false, baseline: true } : { quality },
        );
      } else if (kind === "png") ab = await png.encode(img);
      else ab = await webp.encode(img, fast ? { quality, method: 1 } : { quality });
      return new Uint8Array(ab);
    },
  };
  return cached;
}

/** Area-average (box) downscale on RGBA. Pure TS; its CPU cost is part of the measurement. */
export function boxDownscale(src: ImageData, dw: number, dh: number): ImageData {
  const { width: sw, height: sh, data: s } = src;
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor((y * sh) / dh);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / dh));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor((x * sw) / dw);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / dw));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        let i = (yy * sw + x0) * 4;
        for (let xx = x0; xx < x1; xx++, i += 4) {
          r += s[i]; g += s[i + 1]; b += s[i + 2]; a += s[i + 3]; n++;
        }
      }
      const o = (y * dw + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
    }
  }
  return { data: out, width: dw, height: dh, colorSpace: "srgb" } as ImageData;
}

export interface ProcessOptions {
  declaredMime?: string;
  /** Download cap, step 2. Benchmarks of hypothetical inputs set this to Infinity. */
  maxInputBytes?: number;
  /** "reject" is the design (step 4). "resize" is the benchmarked ALTERNATIVE: not in the design. */
  policy?: "reject" | "resize";
  /** Only used by policy "resize": hard ceiling of input pixels the server would attempt to decode. */
  maxDecodePixels?: number;
  /** "reencode" is the design (step 5). "validate-sanitize" is the OD11 ALTERNATIVE: decode to validate, keep original pixel stream, strip structure. */
  mode?: "reencode" | "validate-sanitize";
  /** Output cap. Default 3 MiB (Req 4.9). Tests lower it to force the quality loop. */
  maxOutputBytes?: number;
}

export interface ProcessResult {
  kind: ImageKind;
  mime: string;
  input: { bytes: number; width: number; height: number };
  output: { bytes: Uint8Array; width: number; height: number };
  quality: number | null;
  encodeAttempts: number;
  /** ms spent in each stage (wall) */
  stageMs: { header: number; decode: number; resize: number; encode: number };
}

export async function processImage(bytes: Uint8Array, opt: ProcessOptions = {}): Promise<ProcessResult> {
  const cap = opt.maxInputBytes ?? 3 * 1024 * 1024;
  const policy = opt.policy ?? "reject";
  if (bytes.byteLength === 0) throw new MediaError("TT_MEDIA_TYPE", "empty file");
  if (bytes.byteLength > cap) throw new MediaError("TT_MEDIA_SIZE", `input ${bytes.byteLength} > ${cap}`);

  let t = performance.now();
  const kind = sniff(bytes);
  if (opt.declaredMime !== undefined && opt.declaredMime !== MIME_BY_KIND[kind]) {
    throw new MediaError("TT_MEDIA_TYPE", `declared ${opt.declaredMime} but content is ${MIME_BY_KIND[kind]}`);
  }
  const dims: Dimensions = parseDimensions(bytes, kind);
  if (policy === "reject") checkBudget(dims);
  else if (dims.width * dims.height > (opt.maxDecodePixels ?? 12_000_000)) {
    throw new MediaError("TT_MEDIA_DIMENSIONS", `${dims.width}x${dims.height} over decode ceiling`);
  }
  const headerMs = performance.now() - t;

  let codecs: Codecs;
  try {
    codecs = await loadCodecs();
  } catch (e) {
    throw new MediaError("TT_MEDIA_UNAVAILABLE", `codec load failed: ${String(e).slice(0, 200)}`);
  }

  t = performance.now();
  let img: ImageData;
  try {
    img = await codecs.decode(kind, bytes);
  } catch (e) {
    throw new MediaError("TT_MEDIA_TYPE", `decode failed: ${String(e).slice(0, 120)}`);
  }
  const decodeMs = performance.now() - t;
  if (img.width !== dims.width || img.height !== dims.height) {
    throw new MediaError("TT_MEDIA_TYPE", "decoded size differs from header size");
  }

  if (opt.mode === "validate-sanitize") {
    t = performance.now();
    const clean = sanitize(bytes, kind);
    return {
      kind,
      mime: MIME_BY_KIND[kind],
      input: { bytes: bytes.byteLength, width: dims.width, height: dims.height },
      output: { bytes: clean, width: img.width, height: img.height },
      quality: null,
      encodeAttempts: 0,
      stageMs: { header: headerMs, decode: decodeMs, resize: 0, encode: performance.now() - t },
    };
  }

  t = performance.now();
  let work = img;
  const longest = Math.max(img.width, img.height);
  if (longest > 2048) {
    const k = 2048 / longest;
    work = boxDownscale(img, Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
  }
  const resizeMs = performance.now() - t;

  t = performance.now();
  let quality: number | null = kind === "png" ? null : TARGET_QUALITY;
  let attempts = 0;
  let out: Uint8Array;
  for (;;) {
    attempts++;
    try {
      out = await codecs.encode(kind, work, quality ?? 0);
    } catch (e) {
      throw new MediaError("TT_MEDIA_TYPE", `encode failed: ${String(e).slice(0, 120)}`);
    }
    if (out.byteLength <= (opt.maxOutputBytes ?? MAX_OUTPUT_BYTES)) break;
    if (quality === null || quality - 10 < MIN_QUALITY) {
      throw new MediaError("TT_MEDIA_SIZE", `output ${out.byteLength} bytes exceeds 3 MB after ${attempts} attempt(s)`);
    }
    quality -= 10;
  }
  const encodeMs = performance.now() - t;

  return {
    kind,
    mime: MIME_BY_KIND[kind],
    input: { bytes: bytes.byteLength, width: dims.width, height: dims.height },
    output: { bytes: out, width: work.width, height: work.height },
    quality,
    encodeAttempts: attempts,
    stageMs: { header: headerMs, decode: decodeMs, resize: resizeMs, encode: encodeMs },
  };
}
