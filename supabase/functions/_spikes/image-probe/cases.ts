// Spike S3: test case catalogue and fixture builder. Output goes OUTSIDE the repository
// (default %TEMP%\tt-s3-images) so generated images never reach git.
import {
  encodeFixture,
  injectJpegExif,
  injectPngMetadata,
  injectWebpMetadata,
  jpegHeaderClaiming,
  pngHeaderClaiming,
  synthPhoto,
  synthScreenshot,
  webpVp8xClaiming,
} from "./gen.ts";

export type Group = "accept" | "reject" | "hypothetical";

export interface Case {
  id: string;
  group: Group;
  file: string;
  declaredMime?: string;
  /** Expected outcome: "OK" or a TT_ code, or an array of acceptable outcomes. */
  expect: string | string[];
  opts?: { maxInputBytes?: number | null; policy?: "reject" | "resize"; maxDecodePixels?: number };
  /** If true the test asserts that no decoder call happened (header rejection). */
  noDecode?: boolean;
  note?: string;
}

const MiB = 1048576;

async function fitJpeg(img: ImageData, maxBytes: number): Promise<Uint8Array> {
  for (let q = 90; q >= 40; q -= 5) {
    const b = await encodeFixture("jpeg", img, q);
    if (b.byteLength <= maxBytes) return b;
  }
  throw new Error("cannot fit jpeg");
}
async function fitWebp(img: ImageData, maxBytes: number): Promise<Uint8Array> {
  for (let q = 90; q >= 40; q -= 5) {
    const b = await encodeFixture("webp", img, q);
    if (b.byteLength <= maxBytes) return b;
  }
  throw new Error("cannot fit webp");
}

const enc = (s: string) => new TextEncoder().encode(s);
const cat = (...p: Uint8Array[]) => {
  const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let k = 0;
  for (const x of p) { o.set(x, k); k += x.length; }
  return o;
};

export async function buildAll(dir: string, log: (s: string) => void = console.log): Promise<Case[]> {
  await Deno.mkdir(dir, { recursive: true });
  const cases: Case[] = [];
  const put = async (c: Case, bytes: Uint8Array) => {
    await Deno.writeFile(`${dir}/${c.file}`, bytes);
    cases.push(c);
    log(`  ${c.id.padEnd(34)} ${(bytes.length / MiB).toFixed(2)} MiB`);
  };
  const limit = 3 * MiB - 20_000; // leave room for injected metadata

  // ---- ACCEPT: inputs a real client could stage (<= 3 MiB), design policy (reject oversize)
  {
    const img = synthPhoto(2048, 2048, 1, 70);
    const base = await fitJpeg(img, limit);
    await put({ id: "A1_jpeg_2048x2048_exif_gps", group: "accept", file: "a1.jpg", declaredMime: "image/jpeg", expect: "OK" }, injectJpegExif(base));
    const w = await fitWebp(img, limit);
    await put({ id: "A5_webp_2048x2048_exif_xmp", group: "accept", file: "a5.webp", declaredMime: "image/webp", expect: "OK" }, injectWebpMetadata(w, 2048, 2048));
  }
  {
    // worst case: so noisy that re-encoding at q85 can exceed 3 MB even though the input fit (quality loop)
    const img = synthPhoto(2048, 2048, 21, 120);
    const base = await fitJpeg(img, limit);
    await put({ id: "A6_jpeg_2048x2048_maxnoise_exif_gps", group: "accept", file: "a6.jpg", declaredMime: "image/jpeg", expect: ["OK", "TT_MEDIA_SIZE"], note: "tests the quality loop" }, injectJpegExif(base));
  }
  {
    const img = synthPhoto(2048, 1536, 2, 30);
    await put({ id: "A2_jpeg_2048x1536_exif_gps", group: "accept", file: "a2.jpg", declaredMime: "image/jpeg", expect: "OK" }, injectJpegExif(await fitJpeg(img, limit)));
  }
  {
    const img = synthScreenshot(1920, 1080);
    const png = await encodeFixture("png", img, 0);
    await put({ id: "A3_png_screenshot_1920x1080", group: "accept", file: "a3.png", declaredMime: "image/png", expect: "OK" }, injectPngMetadata(png));
  }
  {
    const img = synthPhoto(800, 800, 3, 12);
    const png = await encodeFixture("png", img, 0);
    await put({ id: "A4_png_photo_800x800", group: "accept", file: "a4.png", declaredMime: "image/png", expect: png.length < limit ? "OK" : "TT_MEDIA_SIZE" }, injectPngMetadata(png));
  }

  // ---- HYPOTHETICAL / REJECT-BY-HEADER: large camera-sized images (inputs > 3 MiB cannot be staged)
  const big: [string, number, number, number][] = [["12", 4000, 3000, 11], ["24", 6000, 4000, 12], ["48", 8000, 6000, 13]];
  for (const [mp, w, h, seed] of big) {
    try {
      const img = synthPhoto(w, h, seed, 18);
      const jpg = injectJpegExif(await encodeFixture("jpeg", img, 85));
      const file = `big${mp}.jpg`;
      await put({ id: `H${mp}_jpeg_${w}x${h}_exif_gps_policy_resize`, group: "hypothetical", file, declaredMime: "image/jpeg", expect: mp === "48" ? ["OK", "TT_MEDIA_DIMENSIONS", "TT_MEDIA_TYPE", "TT_MEDIA_UNAVAILABLE"] : "OK", opts: { policy: "resize", maxInputBytes: null, maxDecodePixels: 50_000_000 }, note: "NOT the design policy; measures a server-side-resize alternative" }, jpg);
      cases.push({ id: `R${mp}_jpeg_${w}x${h}_design_policy_header_reject`, group: "reject", file, declaredMime: "image/jpeg", expect: "TT_MEDIA_DIMENSIONS", opts: { maxInputBytes: null }, noDecode: true, note: "size cap lifted only to prove the dimension check fires first" });
    } catch (e) {
      log(`  (could not generate ${mp} MP jpeg: ${String(e).slice(0, 120)})`);
    }
  }
  {
    const img = synthScreenshot(4000, 3000);
    const png = await encodeFixture("png", img, 0);
    await put({ id: "H12_png_screenshot_4000x3000_policy_resize", group: "hypothetical", file: "big12.png", declaredMime: "image/png", expect: "OK", opts: { policy: "resize", maxInputBytes: null, maxDecodePixels: 50_000_000 }, note: png.length <= 3 * MiB ? "input fits 3 MiB, so a client could stage it; design rejects by dimensions" : "" }, injectPngMetadata(png));
    cases.push({ id: "R12_png_screenshot_4000x3000_design_policy", group: "reject", file: "big12.png", declaredMime: "image/png", expect: ["TT_MEDIA_DIMENSIONS", "TT_MEDIA_SIZE"], noDecode: true });
    const wimg = synthPhoto(4000, 3000, 14, 18);
    const web = injectWebpMetadata(await encodeFixture("webp", wimg, 80), 4000, 3000);
    await put({ id: "H12_webp_4000x3000_policy_resize", group: "hypothetical", file: "big12.webp", declaredMime: "image/webp", expect: "OK", opts: { policy: "resize", maxInputBytes: null, maxDecodePixels: 50_000_000 } }, web);
  }

  // ---- REJECT: decompression-bomb style headers (tiny files, huge claimed dimensions)
  await put({ id: "B1_png_header_claims_40000x40000", group: "reject", file: "b1.png", declaredMime: "image/png", expect: "TT_MEDIA_DIMENSIONS", noDecode: true }, pngHeaderClaiming(40000, 40000));
  await put({ id: "B2_jpeg_header_claims_65535x65535", group: "reject", file: "b2.jpg", declaredMime: "image/jpeg", expect: "TT_MEDIA_DIMENSIONS", noDecode: true }, jpegHeaderClaiming(65535, 65535));
  await put({ id: "B3_webp_vp8x_claims_16384x16384", group: "reject", file: "b3.webp", declaredMime: "image/webp", expect: "TT_MEDIA_DIMENSIONS", noDecode: true }, webpVp8xClaiming(16384, 16384));
  await put({ id: "B4_jpeg_header_claims_2049x1", group: "reject", file: "b4.jpg", declaredMime: "image/jpeg", expect: "TT_MEDIA_DIMENSIONS", noDecode: true }, jpegHeaderClaiming(2049, 1));
  await put({ id: "B5_png_header_claims_2^31-1", group: "reject", file: "b5.png", declaredMime: "image/png", expect: "TT_MEDIA_DIMENSIONS", noDecode: true }, pngHeaderClaiming(0x7fffffff, 0x7fffffff));

  // ---- REJECT: structural failures
  const a1 = await Deno.readFile(`${dir}/a1.jpg`);
  const a3 = await Deno.readFile(`${dir}/a3.png`);
  const a5 = await Deno.readFile(`${dir}/a5.webp`);
  await put({ id: "F1_zero_byte", group: "reject", file: "f1.bin", declaredMime: "image/jpeg", expect: "TT_MEDIA_TYPE", noDecode: true }, new Uint8Array(0));
  await put({ id: "F2_heic_ftyp", group: "reject", file: "f2.heic", declaredMime: "image/heic", expect: "TT_MEDIA_TYPE", noDecode: true }, cat(new Uint8Array([0, 0, 0, 0x18]), enc("ftypheic"), new Uint8Array(2000)));
  await put({ id: "F2b_heic_declared_jpeg", group: "reject", file: "f2b.jpg", declaredMime: "image/jpeg", expect: "TT_MEDIA_TYPE", noDecode: true }, cat(new Uint8Array([0, 0, 0, 0x18]), enc("ftypmif1"), new Uint8Array(2000)));
  await put({ id: "F3_gif89a", group: "reject", file: "f3.gif", declaredMime: "image/gif", expect: "TT_MEDIA_TYPE", noDecode: true }, cat(enc("GIF89a"), new Uint8Array([1, 0, 1, 0, 0, 0, 0, 0x3b])));
  await put({ id: "F3b_gif_declared_png", group: "reject", file: "f3b.png", declaredMime: "image/png", expect: "TT_MEDIA_TYPE", noDecode: true }, cat(enc("GIF89a"), new Uint8Array([1, 0, 1, 0, 0, 0, 0, 0x3b])));
  await put({ id: "F4_truncated_jpeg_half", group: "reject", file: "f4.jpg", declaredMime: "image/jpeg", expect: ["OK", "TT_MEDIA_TYPE"], note: "MozJPEG may tolerate truncated scans; outcome recorded" }, a1.subarray(0, Math.floor(a1.length / 2)));
  await put({ id: "F4b_truncated_jpeg_in_header", group: "reject", file: "f4b.jpg", declaredMime: "image/jpeg", expect: "TT_MEDIA_TYPE", noDecode: true }, a1.subarray(0, 300));
  await put({ id: "F5_truncated_png_half", group: "reject", file: "f5.png", declaredMime: "image/png", expect: "TT_MEDIA_TYPE" }, a3.subarray(0, Math.floor(a3.length / 2)));
  await put({ id: "F6_truncated_webp_half", group: "reject", file: "f6.webp", declaredMime: "image/webp", expect: "TT_MEDIA_TYPE" }, a5.subarray(0, Math.floor(a5.length / 2)));
  {
    const c = a1.slice();
    for (let i = 0; i < 4000; i += 1) c[Math.floor(c.length * 0.6) + i] ^= 0xa5;
    await put({ id: "F7_corrupt_jpeg_scan_bytes", group: "reject", file: "f7.jpg", declaredMime: "image/jpeg", expect: ["OK", "TT_MEDIA_TYPE"], note: "garbage in the entropy-coded data; decoder behaviour recorded" }, c);
  }
  {
    const c = a3.slice();
    for (let i = 0; i < 400; i++) c[Math.floor(c.length / 2) + i] ^= 0x5a;
    await put({ id: "F8_corrupt_png_idat", group: "reject", file: "f8.png", declaredMime: "image/png", expect: "TT_MEDIA_TYPE" }, c);
  }
  await put({ id: "F9_png_declared_jpeg", group: "reject", file: "f9.png", declaredMime: "image/jpeg", expect: "TT_MEDIA_TYPE", noDecode: true }, a3);
  await put({ id: "F10_jpeg_declared_png", group: "reject", file: "f10.jpg", declaredMime: "image/png", expect: "TT_MEDIA_TYPE", noDecode: true }, a1);
  await put({ id: "F11_webp_declared_gif", group: "reject", file: "f11.webp", declaredMime: "image/gif", expect: "TT_MEDIA_TYPE", noDecode: true }, a5);
  await put({ id: "F12_polyglot_png_magic_html", group: "reject", file: "f12.png", declaredMime: "image/png", expect: "TT_MEDIA_TYPE", noDecode: true }, cat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), enc("<html><script>alert(1)</script></html>")));
  await put({ id: "F13_text_file_declared_jpeg", group: "reject", file: "f13.jpg", declaredMime: "image/jpeg", expect: "TT_MEDIA_TYPE", noDecode: true }, enc("<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>"));
  {
    // valid JPEG + trailing ZIP local header and HTML: a classic polyglot. Must be ACCEPTED only if the
    // trailer is gone from the re-encoded output.
    const trailer = cat(enc("PK\x03\x04"), new Uint8Array(40), enc("<script>alert('TT-POLYGLOT-TRAILER')</script>"));
    await put({ id: "F14_polyglot_jpeg_plus_zip_html", group: "reject", file: "f14.jpg", declaredMime: "image/jpeg", expect: "OK", note: "re-encode must drop the trailer" }, cat(await fitJpeg(synthPhoto(640, 480, 5, 6), limit), trailer));
  }
  {
    const small = await fitJpeg(synthPhoto(512, 512, 6, 6), limit);
    const c = small.slice();
    for (let i = 2; i < 400; i++) {
      if (c[i] === 0xff && (c[i + 1] === 0xc0 || c[i + 1] === 0xc2)) { c[i + 5] = 0; c[i + 6] = 100; c[i + 7] = 0; c[i + 8] = 100; break; }
    }
    await put({ id: "F15_jpeg_header_lies_small_100x100", group: "reject", file: "f15.jpg", declaredMime: "image/jpeg", expect: ["OK", "TT_MEDIA_TYPE"], note: "SOF patched smaller than the data; outcome recorded, output must be consistent" }, c);
  }
  {
    const img = synthPhoto(2048, 2048, 9, 6);
    const png = await encodeFixture("png", img, 0);
    await put({ id: "F16_png_photo_2048x2048_over_3MB", group: "reject", file: "f16.png", declaredMime: "image/png", expect: "TT_MEDIA_SIZE", note: "lossless PNG of a noisy photograph cannot fit 3 MB" }, png);
  }
  return cases;
}
