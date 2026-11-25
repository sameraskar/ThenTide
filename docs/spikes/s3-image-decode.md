# Spike S3: Edge image decoding feasibility (task 1.4)

> **SUPERSEDED 2026-11-18: Docker/local-stack run types are not permitted; kept as history.** Any statement below that delegates a run to CI, a Docker runner, `supabase start` or `supabase functions serve` no longer applies. Local and CI Edge Runtime runs are not available. The only remaining validation is an owner-approved hosted probe (S1, S3) or an owner-approved isolated test strategy or hosted verification (S2). All stay DEFERRED and are never reported as passed (Requirement 23.50).

**Run type: LOCAL-DENO** (Deno 2.1.10 on Windows, no Docker, no Supabase Edge Runtime, no hosted project).
**Status: DEFERRED-PARTIAL, decision (b).** Full server-side decode and re-encode of an image at the 2,048 x 2,048 maximum is **not reliable** against the documented 2 s CPU limit. Production default until the owner decides: **fail closed, `TT_MEDIA_UNAVAILABLE`, photo contributions disabled** (design section 5a, Open Decision OD11). Recommended supported alternative: **decode-to-validate plus structural sanitizer** (section 7). **Hosted validation is DEFERRED** (owner gate, section 9). Nothing here proves hosted Edge Function compatibility.

**Owner decision (recorded): OD11 DECIDED as design direction; decision accepted by owner; validation deferred.** Alternative A is approved: mandatory client re-encode (longest side at most 2048, metadata stripped, EXIF orientation applied by pixel rotation with orientation 1 or no EXIF, JPEG/WebP/PNG), then independent server-side decode-to-validate and structural sanitization, no server re-encode. Requirements 4.8, 4.21 and the new 4.25 and 4.26 record this, including a decoded pixel cap of 4,194,304 (2048 x 2048) justified by the section 5.3 data (118 MiB peak, 0.16 to 0.66 s CPU) against the 12 MP memory overrun. This approves the direction, NOT uploads: `MEDIA_UPLOADS_ENABLED=false` by default and `finalize-media` returns `TT_MEDIA_UNAVAILABLE` until the implementation, the security tests (Req 23.48) and an owner-approved hosted Edge Runtime validation pass. Local Deno benchmarks do not prove hosted compatibility. **Outstanding:** hosted validation and implementation tests; they block enabling uploads (M5, tasks 11.x).

Requirements: 4.20 to 4.24 (4.21 and 4.22 are the ones at stake). Design: section 5a, Limitation L16.

## 1. Environment

| Item | Value |
|---|---|
| Date | 2026 (M0 spike session) |
| OS | Windows 11 Pro (NT 10.0.26300), PowerShell |
| CPU / RAM | Intel Core i5-2400 @ 3.10 GHz (2011, Sandy Bridge, 4 cores, no AVX2), 8 GB |
| Deno | **2.1.10** stable (V8 13.0.245.12, TypeScript 5.6.2), portable at `%TEMP%\deno-spike`, not installed globally, PATH unchanged |
| Why 2.1.x | Hosted regions run a "Deno 2.1 compatible" Edge Runtime ([Supabase changelog](https://supabase.com/changelog/37941-all-regions-now-run-deno-2-1-compatible-release)) |
| Codecs (exact pins) | `npm:@jsquash/jpeg@1.6.0` (MozJPEG), `npm:@jsquash/png@3.1.1` (Rust `png` crate), `npm:@jsquash/webp@1.5.0` (libwebp) |
| Supabase CLI | 3.2.0, not used. Docker not installed, so `supabase functions serve` was not run |
| Hosted project | Not linked, not contacted, nothing deployed. `supabase/config.toml` untouched |
| Fixtures | Generated programmatically into `%TEMP%\tt-s3-images` (outside the repository, never committed) |

**Local Deno is a proxy.** Supabase says the CLI uses its own Edge Runtime rather than the Deno CLI ([development environment](https://supabase.com/docs/guides/functions/development-environment)) and the runtime is a custom Deno build ([supabase/edge-runtime](https://github.com/supabase/edge-runtime)).

## 2. BENCHMARK versus ENFORCEMENT

| | What it is | Done here? |
|---|---|---|
| **BENCHMARK** | Measures CPU time, peak memory and wall time of the pipeline under local Deno. Says how much work the pipeline needs on this machine. | **Yes, everything in sections 4 to 6.** |
| **ENFORCES hosted limits** | A run where the platform (hosted Edge Runtime, or a local Edge Runtime configured with equivalent limits) kills or fails the function when it exceeds the limit (`546`, `CPUTime` shutdown). | **No.** Draft in `docs/spikes/s3-ci-job.yml` (local Edge Runtime, Docker) and the owner-gated hosted procedure in section 9. |

No local test in this spike enforces a limit. Every "above" or "below" statement is a comparison of a local measurement with the documented number and is labelled **benchmark vs documented limit, not enforced**.

## 3. Documented hosted limits

Source: [Edge Functions limits](https://supabase.com/docs/guides/functions/limits) and [Understanding Edge Function CPU limits](https://supabase.com/kb/troubleshooting/edge-function-cpu-limits) (fetched during this spike).

| Limit | Documented value |
|---|---|
| Memory | 256 MB |
| CPU time | **2 s** per request, "actual time spent on the CPU, does not include async I/O". Exceeding it gives `546` / `CPUTime` shutdown. Soft and hard limits exist; the KB page does not give the soft value |
| Wall clock | 150 s (Free), 400 s (paid). Request idle timeout 150 s |
| Function size | 20 MB bundled locally via the CLI, **5 MB bundled server-side** (Management API or Dashboard) |
| Static files | "Cannot be deployed using the API flag. You need to build them with Docker on the CLI" |
| Multithreaded native libraries | `libvips` and `sharp` are **not supported**. WebAssembly codecs are the only in-function option |
| Web Worker API | Not available |

Codec sizes (npm cache, bytes): `mozjpeg_dec.wasm` 166,470, `mozjpeg_enc.wasm` 251,524, `squoosh_png_bg.wasm` 181,088, `webp_dec.wasm` 137,960, `webp_enc.wasm` 281,261, `webp_enc_simd.wasm` 345,584. Total WASM about 1.36 MB; npm unpacked size of the three packages 0.53 + 0.22 + 0.91 = 1.67 MB. Both are far below 5 MB. The static-file note matters: the codecs load their `.wasm` through `import.meta.url`, which an API-flag bundle may drop (section 9).

## 4. Method

Code: `supabase/functions/_spikes/image-probe/`.

| File | Purpose |
|---|---|
| `header.ts` | Magic-byte sniffer (JPEG, PNG, WebP; GIF, ISO-BMFF/HEIC/AVIF and everything else rejected) and **bounded header dimension parser**. It reads at most 256 KiB and 512 JPEG segments, never decodes, and rejects zero, animated WebP, and malformed headers. `checkBudget`: longest side at most 2,048 and at most 2,048 x 2,048 pixels |
| `pipeline.ts` | Design steps 2 to 5: size cap, sniff, declared-MIME check, header dimensions, decode, check decoded size equals header size, box downscale (only in the benchmarked alternative), re-encode with quality loop (JPEG and WebP: 85, then minus 10 down to 40; PNG lossless, no loop), 3 MiB output cap |
| `metadata.ts` | Structural scan plus byte search for EXIF, XMP, IPTC, comments, text chunks, GPS canary strings |
| `sanitize.ts` | Structural sanitizer (the OD11 alternative): JPEG drops APPn and COM and everything after EOI; PNG keeps IHDR, PLTE, tRNS, IDAT, IEND; WebP keeps VP8, VP8L, ALPH and a VP8X with only the alpha flag |
| `gen.ts`, `cases.ts` | Synthetic photograph generator (gradients, sine texture, 40 random shapes, per-pixel grain), screenshot generator, EXIF/GPS/XMP injectors for JPEG, PNG and WebP, crafted bomb headers |
| `measure.ts`, `bench_child.ts`, `run_bench.ts`, `summarize.ts` | One fresh process per run, 5 runs per case, median and max |
| `index.ts` | HTTP probe: `GET /` capabilities, `GET /selftest?size=`, `POST /process?mime=` |
| `header_test.ts`, `pipeline_test.ts` | 17 Deno tests, real codecs, no mocks: **17 passed, 0 failed, 23 s** |

**How things are measured**

| Quantity | Method | Caveat |
|---|---|---|
| CPU time | Windows `GetProcessTimes` (user + kernel, 100 ns units) read through `Deno.dlopen("kernel32.dll")` before and after each phase. **`process.cpuUsage()` is "Not implemented" in Deno 2.1.10 (returns 0, prints a warning) and `Deno.cpuUsage` does not exist**, so they were not used. A Linux branch (`/proc/self/stat`) is written but **untested** | Process-wide: includes V8 background threads (WASM compilation, GC). That is an upper bound for what the isolate itself consumes, and probably close to how a CPU limit would be charged, but the hosted accounting is not documented in detail |
| Wall time | `performance.now()` around the same phases | |
| Peak memory | Windows `PeakWorkingSetSize` (`K32GetProcessMemoryInfo`) at the end of the run | Process-wide working set including the Deno runtime. An empty Deno process with the three codecs initialised peaks at **69 MiB** (median of 5), so image work adds peak minus 69 MiB. The hosted 256 MB limit's exact accounting is not documented |
| Cold cost | Each run is a fresh process. "CPU" in the tables is codec init (WASM compile and instantiate, about 80 to 110 ms) plus the pipeline | A warm isolate serving a second request would skip the init part |
| Quality loop cost | `attempts` column and the unit test `quality loop` | |

Profiles: `default` (design: JPEG quality 85 with MozJPEG defaults, which include progressive and optimized Huffman, WebP method 4) and `fast` (baseline JPEG without optimization, WebP method 1).

**Fixture realism.** The "photographs" are synthetic and deliberately noisy. The JPEG at 2,048 x 2,048 is encoded near the 3 MB cap (2.5 MiB), which is more entropy than a typical camera photo reduced to 2,048 px (usually 0.5 to 1.5 MB). Treat the JPEG and WebP rows as a **worst-case-for-entropy** bound, and note the bound is what an attacker or a user with a noisy night photo will hit.

## 5. Results: accepted and benchmarked images

Medians and maxima over 5 fresh-process runs. Wall and CPU include codec init. Inputs of the "H" rows exceed 3 MiB or 2,048 px; they are **hypothetical** (a server that resized instead of rejecting) and exist only to answer "what if the client did not downscale" and "is 48 MP feasible".

### 5.1 `default` profile, re-encode (the design)

| Case | In KiB | In dims | Out KiB | Out dims | Quality / encode attempts | Wall ms med / max | CPU ms med / max | Peak MiB med / max |
|---|---|---|---|---|---|---|---|---|
| A1_jpeg_2048x2048_exif_gps | 2,591 | 2048x2048 | 2,454 | 2048x2048 | 85/1 | 5,550 / 5,643 | 5,063 / 5,094 | 200 / 200 |
| A5_webp_2048x2048_exif_xmp | 2,753 | 2048x2048 | 2,158 | 2048x2048 | 85/1 | 2,440 / 2,520 | 2,469 / 2,563 | 187 / 188 |
| A6_jpeg_2048x2048_maxnoise_exif_gps | 2,842 | 2048x2048 | 2,970 | 2048x2048 | 85/1 | 6,530 / 6,835 | 5,953 / 6,031 | 207 / 208 |
| A2_jpeg_2048x1536_exif_gps | 2,521 | 2048x1536 | 1,149 | 2048x1536 | 85/1 | 3,202 / 3,304 | 3,016 / 3,188 | 171 / 171 |
| A3_png_screenshot_1920x1080 | 154 | 1920x1080 | 154 | 1920x1080 | - | 166 / 255 | 250 / 313 | 84 / 85 |
| A4_png_photo_800x800 | 1,686 | 800x800 | 1,686 | 800x800 | - | 164 / 182 | 297 / 359 | 82 / 82 |
| H12_jpeg_4000x3000_exif_gps_policy_resize | 2,511 | 4000x3000 | 307 | 2048x1536 | 85/1 | 1,977 / 2,079 | 1,875 / 2,000 | 270 / 272 |
| H24_jpeg_6000x4000_exif_gps_policy_resize | 4,941 | 6000x4000 | 176 | 2048x1365 | 85/1 | 2,321 / 2,436 | 2,234 / 2,297 | 406 / 406 |
| H48_jpeg_8000x6000_exif_gps_policy_resize | 9,825 | 8000x6000 | 155 | 2048x1536 | 85/1 | 3,588 / 3,634 | 3,297 / 3,406 | 702 / 703 |
| H12_png_screenshot_4000x3000_policy_resize | 900 | 4000x3000 | 558 | 2048x1536 | - | 657 / 666 | 703 / 844 | 172 / 173 |
| H12_webp_4000x3000_policy_resize | 2,252 | 4000x3000 | 362 | 2048x1536 | 85/1 | 1,969 / 2,123 | 1,984 / 2,047 | 220 / 221 |

### 5.2 `fast` profile, re-encode

| Case | In KiB | In dims | Out KiB | Out dims | Quality / encode attempts | Wall ms med / max | CPU ms med / max | Peak MiB med / max |
|---|---|---|---|---|---|---|---|---|
| A1_jpeg_2048x2048_exif_gps | 2,591 | 2048x2048 | 2,762 | 2048x2048 | 85/1 | 4,662 / 4,733 | 4,438 / 4,500 | 189 / 190 |
| A5_webp_2048x2048_exif_xmp | 2,753 | 2048x2048 | 2,157 | 2048x2048 | 85/1 | 1,192 / 1,233 | 1,375 / 1,438 | 156 / 156 |
| A6_jpeg_2048x2048_maxnoise_exif_gps | 2,842 | 2048x2048 | 1,923 | 2048x2048 | 75/2 | 10,066 / 10,192 | 9,203 / 9,453 | 191 / 191 |
| A2_jpeg_2048x1536_exif_gps | 2,521 | 2048x1536 | 1,330 | 2048x1536 | 85/1 | 2,601 / 2,738 | 2,469 / 2,516 | 167 / 167 |
| A3_png_screenshot_1920x1080 | 154 | 1920x1080 | 154 | 1920x1080 | - | 150 / 163 | 281 / 297 | 78 / 81 |
| A4_png_photo_800x800 | 1,686 | 800x800 | 1,686 | 800x800 | - | 144 / 146 | 281 / 297 | 78 / 81 |
| H12_jpeg_4000x3000_exif_gps_policy_resize | 2,511 | 4000x3000 | 360 | 2048x1536 | 85/1 | 1,534 / 1,540 | 1,625 / 1,688 | 272 / 273 |
| H24_jpeg_6000x4000_exif_gps_policy_resize | 4,941 | 6000x4000 | 204 | 2048x1365 | 85/1 | 1,742 / 1,834 | 1,906 / 1,969 | 405 / 409 |
| H48_jpeg_8000x6000_exif_gps_policy_resize | 9,825 | 8000x6000 | 174 | 2048x1536 | 85/1 | 2,731 / 2,834 | 2,781 / 2,891 | 700 / 710 |
| H12_png_screenshot_4000x3000_policy_resize | 900 | 4000x3000 | 558 | 2048x1536 | - | 571 / 576 | 766 / 781 | 170 / 171 |
| H12_webp_4000x3000_policy_resize | 2,252 | 4000x3000 | 376 | 2048x1536 | 85/1 | 1,175 / 1,195 | 1,500 / 1,547 | 215 / 215 |

### 5.3 Alternative: decode to validate plus structural sanitize (no re-encode)

| Case | In KiB | In dims | Out KiB | Out dims | Quality / encode attempts | Wall ms med / max | CPU ms med / max | Peak MiB med / max |
|---|---|---|---|---|---|---|---|---|
| A1_jpeg_2048x2048_exif_gps | 2,591 | 2048x2048 | 2,590 | 2048x2048 | - | 407 / 420 | 453 / 469 | 116 / 116 |
| A5_webp_2048x2048_exif_xmp | 2,753 | 2048x2048 | 2,753 | 2048x2048 | - | 478 / 565 | 547 / 656 | 101 / 101 |
| A6_jpeg_2048x2048_maxnoise_exif_gps | 2,842 | 2048x2048 | 2,842 | 2048x2048 | - | 421 / 422 | 500 / 547 | 118 / 118 |
| A2_jpeg_2048x1536_exif_gps | 2,521 | 2048x1536 | 2,521 | 2048x1536 | - | 372 / 391 | 438 / 469 | 110 / 110 |
| A3_png_screenshot_1920x1080 | 154 | 1920x1080 | 154 | 1920x1080 | - | 106 / 107 | 172 / 188 | 75 / 75 |
| A4_png_photo_800x800 | 1,686 | 800x800 | 1,686 | 800x800 | - | 89 / 93 | 156 / 172 | 78 / 78 |

Output pixels are bit-identical to the input pixels (unit test `structural sanitizer`: decoded RGBA arrays compared). Output size is the input minus metadata, so it is always at most the input size and the 3 MiB input cap already bounds it.

### 5.4 Metadata removal (Req 4.21)

Every `OK` run of every case was verified by `metadata.ts` on the **output bytes**: no APPn/COM segment (JPEG), no `eXIf`/`tEXt`/`iTXt`/`iCCP` or any other ancillary chunk (PNG), no `EXIF`/`XMP `/`ICCP` chunk and no VP8X EXIF/XMP/ICC flags (WebP), and none of the planted canary strings (`TT-GPS-CANARY-51.5007N-0.1246W`, `TT-CANARY-CAMERA-MAKE`, `Exif\0\0`, `http://ns.adobe.com/xap`, `<x:xmpmeta`, `GPSLatitude`). The inputs were checked to contain them. Result: **every run clean, in both re-encode and sanitize modes.** The fixtures carry a real little-endian TIFF with ImageDescription, Make, and a GPS IFD (latitude, longitude with rationals), not just strings.

### 5.5 Limits comparison (benchmark vs documented limit, not enforced)

Reference: CPU 2,000 ms, memory 256 MiB, wall 150 s. The i5-2400 is slow (2011, no AVX2), so a faster hosted CPU would shrink the CPU figures. The factor is **not known**, so none is applied. The last column states what speed-up would be needed, which is arithmetic, not a prediction.

| Scenario (default profile, cold, median CPU) | CPU ms | vs 2,000 ms | Speed-up needed to fit | Peak MiB | vs 256 MiB | Wall ms |
|---|---|---|---|---|---|---|
| JPEG 2048x2048, max entropy (A1) | 5,063 | **above (2.5x)** | 2.5x | 200 | below | 5,550 |
| JPEG 2048x2048, max noise (A6) | 5,953 | **above (3.0x)** | 3.0x | 207 | below | 6,530 |
| JPEG 2048x1536, noisy (A2) | 3,016 | **above (1.5x)** | 1.5x | 171 | below | 3,202 |
| WebP 2048x2048 (A5) | 2,469 | **above (1.2x)** | 1.2x | 187 | below | 2,440 |
| PNG screenshot 1920x1080 (A3) | 250 | below | none | 84 | below | 166 |
| PNG photo 800x800 (A4) | 297 | below | none | 82 | below | 164 |
| JPEG 12 MP resize alternative | 1,875 (max 2,000) | at the limit | about 1.0x | 270 | **above** | 1,977 |
| JPEG 24 MP resize alternative | 2,234 | **above** | 1.1x | 406 | **above** | 2,321 |
| JPEG 48 MP resize alternative | 3,297 | **above** | 1.7x | 702 | **above (2.7x)** | 3,588 |
| Structural sanitize, worst of A1/A2/A5/A6 | 547 max | below (3.7x headroom) | none | 118 | below | 478 |

Stage split for A1 (default): decode 354 ms, **encode 5,196 ms**. The encoder (MozJPEG with trellis quantisation, always on in jsquash) dominates; decode is cheap. WebP: decode 429 ms, encode 1,923 ms.

Findings:
- **The design estimate "0.3 to 1.0 s CPU" is not supported by this measurement** for JPEG and WebP at the maximum size. It holds for PNG screenshots.
- Wall time is not a constraint (all cases under 11 s against 150 s). CPU time is.
- Memory at 2,048 x 2,048 stays near 200 MiB peak including about 69 MiB of runtime baseline. This is under 256 MiB with thin margin, and only if the hosted accounting matches working-set measurement.
- A server that resizes large inputs instead of rejecting them is **not viable**: 12 MP is already above 256 MiB peak, 24 MP and 48 MP are far above on both CPU and memory. This confirms the design choice to reject by header dimension before decoding.
- The `fast` profile helps WebP (2.5 s to 1.4 s) and mid-entropy JPEG (A2 3.0 s to 2.5 s) but not high-entropy JPEG (A1 4.4 s) and it produces **larger** files: A6 exceeded 3 MiB at quality 85 and needed a second encode (quality 75), which cost **9.2 s CPU**. So the quality loop doubles the cost exactly when the image is hardest.

## 6. Results: failure cases (design policy, re-encode, default profile)

All 5 runs of every row behaved identically. "CPU ms" includes the harness's codec warm-up (about 50 to 110 ms), so the header-rejection rows are dominated by init, not by parsing: the header parse step itself is about 0.1 ms (`stageMs.header`).

| Case | Input bytes | Expected | Actual (5 runs) | Decoder calls in process step | CPU ms med / max | Output check | Result |
|---|---|---|---|---|---|---|---|
| R12_jpeg_4000x3000_design_policy_header_reject | 2571503 | TT_MEDIA_DIMENSIONS | TT_MEDIA_DIMENSIONS | 0 | 94 / 109 |  | PASS |
| R24_jpeg_6000x4000_design_policy_header_reject | 5059914 | TT_MEDIA_DIMENSIONS | TT_MEDIA_DIMENSIONS | 0 | 94 / 109 |  | PASS |
| R48_jpeg_8000x6000_design_policy_header_reject | 10060810 | TT_MEDIA_DIMENSIONS | TT_MEDIA_DIMENSIONS | 0 | 94 / 125 |  | PASS |
| R12_png_screenshot_4000x3000_design_policy | 921253 | TT_MEDIA_DIMENSIONS or TT_MEDIA_SIZE | TT_MEDIA_DIMENSIONS | 0 | 63 / 63 |  | PASS |
| B1_png_header_claims_40000x40000 | 45 | TT_MEDIA_DIMENSIONS | TT_MEDIA_DIMENSIONS | 0 | 47 / 94 |  | PASS |
| B2_jpeg_header_claims_65535x65535 | 96 | TT_MEDIA_DIMENSIONS | TT_MEDIA_DIMENSIONS | 0 | 109 / 141 |  | PASS |
| B3_webp_vp8x_claims_16384x16384 | 30 | TT_MEDIA_DIMENSIONS | TT_MEDIA_DIMENSIONS | 0 | 109 / 125 |  | PASS |
| B4_jpeg_header_claims_2049x1 | 96 | TT_MEDIA_DIMENSIONS | TT_MEDIA_DIMENSIONS | 0 | 94 / 109 |  | PASS |
| B5_png_header_claims_2^31-1 | 45 | TT_MEDIA_DIMENSIONS | TT_MEDIA_DIMENSIONS | 0 | 47 / 47 |  | PASS |
| F1_zero_byte | 0 | TT_MEDIA_TYPE | TT_MEDIA_TYPE | 0 | 0 / 0 |  | PASS |
| F2_heic_ftyp | 2012 | TT_MEDIA_TYPE | TT_MEDIA_TYPE | 0 | 0 / 0 |  | PASS |
| F2b_heic_declared_jpeg | 2012 | TT_MEDIA_TYPE | TT_MEDIA_TYPE | 0 | 0 / 0 |  | PASS |
| F3_gif89a | 14 | TT_MEDIA_TYPE | TT_MEDIA_TYPE | 0 | 0 / 0 |  | PASS |
| F3b_gif_declared_png | 14 | TT_MEDIA_TYPE | TT_MEDIA_TYPE | 0 | 0 / 0 |  | PASS |
| F4_truncated_jpeg_half | 1326492 | OK or TT_MEDIA_TYPE | OK | 1 | 3,531 / 3,625 | out 1578 KiB, 2048x2048, metadata=[], trailer=False | PASS |
| F4b_truncated_jpeg_in_header | 300 | TT_MEDIA_TYPE | TT_MEDIA_TYPE | 0 | 0 / 0 |  | PASS |
| F5_truncated_png_half | 78929 | TT_MEDIA_TYPE | TT_MEDIA_TYPE | 1 | 141 / 141 |  | PASS |
| F6_truncated_webp_half | 1409492 | TT_MEDIA_TYPE | TT_MEDIA_TYPE | 1 | 109 / 109 |  | PASS |
| F7_corrupt_jpeg_scan_bytes | 2652984 | OK or TT_MEDIA_TYPE | TT_MEDIA_TYPE | 1 | 250 / 266 |  | PASS |
| F8_corrupt_png_idat | 157859 | TT_MEDIA_TYPE | TT_MEDIA_TYPE | 1 | 141 / 156 |  | PASS |
| F9_png_declared_jpeg | 157859 | TT_MEDIA_TYPE | TT_MEDIA_TYPE | 0 | 47 / 78 |  | PASS |
| F10_jpeg_declared_png | 2652984 | TT_MEDIA_TYPE | TT_MEDIA_TYPE | 0 | 94 / 141 |  | PASS |
| F11_webp_declared_gif | 2818984 | TT_MEDIA_TYPE | TT_MEDIA_TYPE | 0 | 94 / 125 |  | PASS |
| F12_polyglot_png_magic_html | 46 | TT_MEDIA_TYPE | TT_MEDIA_TYPE | 0 | 0 / 0 |  | PASS |
| F13_text_file_declared_jpeg | 64 | TT_MEDIA_TYPE | TT_MEDIA_TYPE | 0 | 0 / 0 |  | PASS |
| F14_polyglot_jpeg_plus_zip_html | 80568 | OK | OK | 1 | 359 / 391 | out 38 KiB, 640x480, metadata=[], trailer=False | PASS |
| F15_jpeg_header_lies_small_100x100 | 74111 | OK or TT_MEDIA_TYPE | OK | 1 | 141 / 172 | out 2 KiB, 100x100, metadata=[], trailer=False | PASS |
| F16_png_photo_2048x2048_over_3MB | 9203172 | TT_MEDIA_SIZE | TT_MEDIA_SIZE | 0 | 31 / 94 |  | PASS |

What this shows:
- **Decompression-bomb headers** (a 45-byte PNG claiming 40,000 x 40,000, a 96-byte JPEG claiming 65,535 x 65,535, a 30-byte WebP claiming 16,384 x 16,384, and a PNG claiming 2^31 - 1 on each side) are rejected by the header parser with `TT_MEDIA_DIMENSIONS` and **the decoder is never called** (decoder-call counter 0, also asserted in the unit test). Peak memory for these runs equals the 53 to 66 MiB baseline.
- **Wrong declared MIME** (PNG declared JPEG, JPEG declared PNG, WebP declared GIF), **HEIC** (`ftypheic`, `ftypmif1`), **GIF**, **zero bytes**, **text/SVG**, and a **PNG-magic polyglot** are all rejected with `TT_MEDIA_TYPE` before decoding.
- **Truncated or corrupt PNG and WebP** are rejected by the decoder with `TT_MEDIA_TYPE`.
- **Truncated JPEG (F4, half of the file): the decoder tolerates it** and the pipeline outputs a valid, partly grey 2,048 x 2,048 image (3.5 s CPU wasted). That is not a security problem (the output is a fresh, clean encode) but it is a quality problem and a CPU cost. In sanitize mode the missing EOI marker rejects it (`TT_MEDIA_TYPE`, section 5.3 run). Recommendation for any final design: require the EOI marker.
- **Polyglot JPEG + ZIP + HTML** (F14): accepted, and the re-encode **removes the trailer** (no `PK\x03\x04`, no `<script>` in the output). The sanitizer also drops everything after EOI (unit-tested).
- **Header that lies small** (F15, SOF patched to 100 x 100 over 512 x 512 data): MozJPEG decodes 100 x 100, output is consistent (100 x 100, 2 KiB, no metadata). Harmless. The pipeline also rejects `decoded size != header size`.
- **Lossless PNG of a noisy 2,048 x 2,048 photograph** is 8.8 MB, so it can never be staged (3 MiB cap) and a PNG has no quality loop. The client should convert photographs to JPEG or WebP before upload.

## 7. Additional findings that affect the design

1. **EXIF orientation is lost on re-encode.** jsquash decodes with `preserveOrientation: false`; a 64 x 32 JPEG with `Orientation = 6` came out 64 x 32, but a browser shows it as 32 x 64 (unit test prints this). Stripping EXIF without rotating pixels turns every portrait phone photo sideways. The client canvas path normally bakes orientation in (all modern browsers apply it on decode), so with a mandatory client re-encode the problem disappears, but the server must either rotate (more CPU) or **reject orientation other than 1 / absent** when it strips. Without a mandatory client step this is a correctness bug.
2. **ICC profiles are dropped** in both modes (design says "ICC text" is stripped). Wide-gamut (Display P3) photos from a client that did not convert to sRGB will look less saturated. Client canvas export converts to sRGB in current browsers.
3. The pixel budget (`<= 2,048 x 2,048` pixels) is **redundant** with "longest side <= 2,048" (2,048 squared is the maximum possible area). Keep it only as a cheap defensive check.
4. `decoded size == header size` is cheap and worth keeping (a lying header cannot smuggle a larger decode, and it feeds `media_assets.width/height` from the real image).
5. The Free plan's 2 s CPU is **per request**, and the soft limit retires the isolate rather than killing it, but a request that overruns the hard limit returns `546`, not a coded `TT_MEDIA_*` error. A pipeline that can hit that cannot honour Req 4.23's "display the reason". This is a second reason to avoid a design that is near the limit.
6. `Deno.dlopen`, `Deno.memoryUsage`, `WebAssembly` and WASM SIMD were all available in local Deno 2.1.10 (`GET /` report: `simd: true`). Availability in the hosted runtime is unknown. `process.cpuUsage()` and `Deno.cpuUsage` do not work in Deno 2.1.10, so in-function CPU self-measurement is not possible there either; CPU on the hosted platform has to be read from the dashboard or logs.

## 8. Decision

| Option | Verdict |
|---|---|
| (a) Full decode and re-encode within documented limits | **Not supported.** Above 2 s CPU on this machine for JPEG (1.5x to 3.0x) and WebP (1.2x). Peak memory below 256 MiB but with a thin margin. PNG screenshots fit. |
| (b) Not reliable, fail closed | **Selected as the production default.** `finalize-media` returns `TT_MEDIA_UNAVAILABLE`, photo contributions are disabled, every other function keeps working. Never silently bypass the image constraints. |

**Supported alternatives (owner decision OD11), in recommended order**

| # | Alternative | Measured here | Residual risk |
|---|---|---|---|
| A | **Mandatory client re-encode (canvas, sRGB, orientation baked in, no EXIF) plus server-side decode-to-validate plus structural sanitize and EOI check.** The server decodes with MozJPEG, libwebp or the PNG decoder to prove the pixel data is a well-formed image of the header size, then rewrites the container keeping the original pixel stream | CPU **0.16 to 0.55 s** (max 656 ms), peak **118 MiB**, wall under 0.5 s, all 6 accepted cases pass, polyglot trailer and metadata removed, truncated JPEG rejected | The stored bytes are the client's encode, not a server encode. A hostile client can still choose its own encoder settings and put valid but odd entropy data in it. The browser's decoder is the final consumer. The WASM decoder runs only on a bounded, header-validated input of at most 3 MiB and 4.19 MP. Orientation and ICC are not normalised by the server, so reject orientation not equal to 1 |
| B | Server re-encode only for small images (reject above a lower pixel ceiling, for example 1,280 x 1,280) | CPU scales roughly with pixels: A1 is about 1.2 s per megapixel here, so about 1.6 MP fits 2 s on this machine for the worst entropy | Visible quality loss for the product, still needs the hosted CPU measurement, `546` on overrun |
| C | External image processing (a separate worker, or a hosted image service) | Not measured | New dependency and a possible cost. The owner's budget is $0 and no paid billing is allowed, so a paid image service is excluded; a GitHub Actions-driven worker adds latency and a new trust path. Not evaluated further |

Recommendation: **A**, and fail closed (`TT_MEDIA_UNAVAILABLE`) until the owner approves it, because A weakens the literal wording of Requirement 4.21 ("processing re-encodes the image") from server-side to client-plus-server-validated.

## 9. Hosted validation: DEFERRED (owner gate)

Nothing was deployed, linked, or contacted. Updated 2026-11-18 (MCP-only workflow): the earlier CLI procedure (`supabase functions deploy image-probe --project-ref <REF>`, local Docker bundling, `Get-Content supabase\.temp\project-ref`, `supabase functions delete`) is SUPERSEDED and never used; the Supabase CLI is not used in this project. Procedure for the owner:

1. The owner explicitly approves a probe deployment to the **dev** project, immediately before it. Through MCP read-only tools (`list_projects`) confirm the project id is `yozyuwvodwltxbzujofh`. No service-role key or secret is used by the probe.
2. Deploy with the MCP `deploy_edge_function` tool on project id `yozyuwvodwltxbzujofh`, function name `image-probe`, with the content of `supabase/functions/_spikes/image-probe/` minus `*_test.ts`, `bench_child.ts`, `run_bench.ts`, `summarize.ts` and `cases.ts` (not needed in the function). Keep JWT verification ON and call it with the project's publishable key (MCP `get_publishable_keys`), so the CPU-heavy probe is not open to the internet.
   **UNVERIFIED:** whether MCP `deploy_edge_function` can deploy the `.wasm` codec assets the probe loads is not known (the limits page says static files cannot be deployed through the API flag, and the earlier plan needed local Docker bundling, which is not permitted). If it cannot, S3 hosted validation stays blocked and DEFERRED, and uploads stay disabled (`MEDIA_UPLOADS_ENABLED=false`, `TT_MEDIA_UNAVAILABLE`). The owner is told rather than falling back to the CLI.3. Call and save the evidence: `GET /functions/v1/image-probe/` (record `runtime.deno`, `simd`, `codecLoad.status`, `codecLoad.cpu`), then `GET .../selftest?size=1024`, `1536`, `2048`, three times each; then `POST .../process?mime=image/jpeg` with `a1.jpg`, `a2.jpg`, `a5.webp`, `a3.png` generated by `run_bench.ts` (fixtures are not committed; regenerate them).
4. Read CPU and memory from the dashboard Edge Function logs and metrics, and look for `546`, `CPUTime` and memory shutdown reasons. Record the response `wallMs` and `stageMs` (self-reported wall only; CPU cannot be self-measured on hosted, section 7 item 6).
5. Delete the probe afterwards, through the owner's instruction (MCP tools only; if MCP offers no delete, report that to the owner).
6. **Pass (decision a)** only if all three formats at 2,048 x 2,048 return `200` without `546` on at least 5 consecutive calls including the max-entropy fixtures. Otherwise the decision stays (b) and alternative A (owner approval) applies. Record the result in this file and change the status line.

Local-Edge-Runtime alternative (needs Docker; SUPERSEDED 2026-11-18, not permitted, never run): `docs/spikes/s3-ci-job.yml` (draft, not in `.github/workflows/`). It is still **not** the hosted platform.

## 10. Amendments (proposed; not applied, owner approval needed)

**requirements.md**
- Req 4.21: if alternative A is approved, replace "processing re-encodes the image and strips EXIF metadata" with wording such as "processing validates the image by decoding it, rewrites its container to remove every metadata structure and trailing data, and rejects an image whose EXIF orientation is not 1" and state that the client re-encode is mandatory on every platform that can upload (Req 4.8 currently says "WHERE the platform provides client-side image processing").
- Req 4.21: add a **maximum decoded pixel count** (at most 2,048 x 2,048 = 4,194,304 pixels) next to the longest-side rule, and state that the decoded size must equal the header size.
- Req 4.10/4.21: state that animated or multi-frame WebP and any non-JPEG/PNG/WebP container (HEIC, GIF, AVIF) are rejected with a message.
- If neither the hosted probe passes nor OD11 is approved: Req 4.x photo contributions are unavailable and `TT_MEDIA_UNAVAILABLE` is the shown reason. The 5 photos limit and dependent properties stay unchanged.

**design.md section 5a**
- Step 4: add "header parser reads at most 256 KiB and 512 JPEG segments"; "decoded size must equal header size"; "JPEG without EOI is rejected".
- Step 5: replace "re-encode ... using a WebAssembly codec" with the chosen variant; record the codecs pinned here (jsquash 1.6.0, 3.1.1, 1.5.0) and that jsquash cannot disable MozJPEG trellis quantisation.
- Feasibility paragraph: replace "expected to take roughly 0.3 to 1.0 s of CPU" with the measured 3.0 to 6.0 s (JPEG, default profile), 1.2 to 2.5 s (WebP), 0.25 s (PNG screenshot) on an i5-2400 and mark hosted validation DEFERRED. Mention orientation and ICC (section 7 items 1 and 2).
- Task 11.2 should copy `header.ts`, `metadata.ts` (tests only), `sanitize.ts` and the relevant parts of `pipeline.ts`; the `_spikes` folder is deleted afterwards (as for S1).

**tech.md steering (task 1.6):** "S3: DEFERRED-PARTIAL, decision (b). Full re-encode exceeds the documented 2 s CPU on local Deno; fail closed `TT_MEDIA_UNAVAILABLE` until OD11 (alternative A) or a passing hosted probe."

## 11. Reproduce

```powershell
cd supabase\functions\_spikes\image-probe
& "$env:TEMP\deno-spike\deno.exe" test -A header_test.ts pipeline_test.ts            # 17 tests
& "$env:TEMP\deno-spike\deno.exe" run -A run_bench.ts --runs 5 --profile default --out "$env:TEMP\r-default.json"
& "$env:TEMP\deno-spike\deno.exe" run -A run_bench.ts --runs 5 --profile fast --out "$env:TEMP\r-fast.json"
& "$env:TEMP\deno-spike\deno.exe" run -A run_bench.ts --runs 5 --mode validate-sanitize --groups accept,reject --out "$env:TEMP\r-sanitize.json"
& "$env:TEMP\deno-spike\deno.exe" run -A summarize.ts "$env:TEMP\r-default.json" "$env:TEMP\r-default.md" "$env:TEMP\r-default.agg.json"
& "$env:TEMP\deno-spike\deno.exe" run -A index.ts                                      # probe on :8787
```

Evidence in the repository: `docs/spikes/s3-results-default.json`, `s3-results-fast.json`, `s3-results-sanitize.json` (aggregated per case: medians, maxima, stage times, pass/fail). The F15 row in section 6 comes from a separate 5-run re-run after the fixture was corrected (the first fixture patched a progressive JPEG's SOF at the wrong marker); `s3-results-default.json` still holds the earlier F15 run (512 x 512 output, no effect on the conclusions). Fixtures are in `%TEMP%\tt-s3-images`, not in git. The 48 MP inputs are 8000 x 6000 JPEGs of 9.6 MiB, so they could not be staged anyway.

## 12. Not tested

- Hosted Edge Runtime, and the local Edge Runtime (`supabase functions serve`): Docker missing.
- Whether `.wasm` assets from `npm:` packages bundle and load in the Edge Runtime at all.
- CPU accounting on the hosted platform (process-wide versus isolate-only; whether WASM compile threads are charged).
- Linux counters in `measure.ts` (written, untested).
- Real camera photographs (none downloaded). Real photos have less entropy than these fixtures, so JPEG CPU would be lower; the lower bound is not measured.
- Concurrent requests, isolate reuse, and warm-start cost.
- Animated WebP beyond the header rejection, and CMYK or 16-bit JPEG and PNG variants.
