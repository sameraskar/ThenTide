// Spike S3: structural metadata scanner used to verify that re-encoded output carries no
// EXIF, XMP, IPTC, comment, text or GPS data. Also does a raw byte search for known canaries.
import type { ImageKind } from "./header.ts";

export const CANARIES = [
  "TT-GPS-CANARY-51.5007N-0.1246W",
  "TT-CANARY-CAMERA-MAKE",
  "Exif\0\0",
  "http://ns.adobe.com/xap",
  "<x:xmpmeta",
  "GPSLatitude",
];

function find(hay: Uint8Array, needle: string): number {
  const n = new TextEncoder().encode(needle);
  outer: for (let i = 0; i + n.length <= hay.length; i++) {
    for (let j = 0; j < n.length; j++) if (hay[i + j] !== n[j]) continue outer;
    return i;
  }
  return -1;
}

const tag = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

/** Returns the list of metadata-bearing structures found (empty means clean). */
export function findMetadata(b: Uint8Array, kind: ImageKind): string[] {
  const found: string[] = [];
  if (kind === "jpeg") {
    let p = 2;
    while (p + 4 <= b.length) {
      if (b[p] !== 0xff) break;
      const m = b[p + 1];
      if (m === 0xd9) break;
      if (m === 0xda) break; // entropy-coded data follows
      if (m === 0xff) { p++; continue; }
      const len = (b[p + 2] << 8) | b[p + 3];
      if (m === 0xe0) { /* JFIF APP0 carries density only: allowed */ }
      else if (m >= 0xe1 && m <= 0xef) found.push(`APP${m - 0xe0}`);
      else if (m === 0xfe) found.push("COM");
      p += 2 + len;
    }
  } else if (kind === "png") {
    let p = 8;
    while (p + 12 <= b.length) {
      const len = (b[p] * 0x1000000) + ((b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]);
      const t = tag(b, p + 4);
      if (!["IHDR", "PLTE", "tRNS", "IDAT", "IEND"].includes(t)) found.push(t);
      p += 12 + len;
    }
  } else {
    let p = 12;
    while (p + 8 <= b.length) {
      const t = tag(b, p);
      const len = b[p + 4] | (b[p + 5] << 8) | (b[p + 6] << 16) | (b[p + 7] * 0x1000000);
      if (!["VP8 ", "VP8L", "ALPH"].includes(t)) {
        if (t === "VP8X") {
          if (b[p + 8] & 0x2c) found.push("VP8X-flags(ICC/EXIF/XMP)");
        } else found.push(t);
      }
      p += 8 + len + (len & 1);
    }
  }
  for (const c of CANARIES) if (find(b, c) >= 0) found.push(`bytes:${c.replace("\0", "\\0")}`);
  return found;
}
