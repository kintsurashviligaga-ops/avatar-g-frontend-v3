/**
 * lib/files/extractLimits.ts — bounds for /api/utils/extract-text (Phase 8.27 red team, flag EXTRACT_TEXT_LIMITS).
 *
 * WHY. The route is open to guests (it calls no provider) and parses whatever document it is sent. A request body is
 * capped at ~4.5 MB by Vercel, but a DOCX is a ZIP: a 4 MB "zip bomb" can declare gigabytes once inflated, and mammoth
 * would try to inflate it inside the function (out-of-memory, the instance dies for everyone it serves). A PDF can
 * declare thousands of pages. And PDF/DOCX text came back uncapped, while the plain-text branch was already capped.
 *
 * WHAT. Read the ZIP's central directory (no inflating) and refuse when the declared total is over the limit, when an
 * entry uses ZIP64 sizes, or when there are too many entries. Cap PDF pages and the returned text. Every refusal is
 * the route's existing fail-open answer `{ text: '' }` — the composer then goes on without the script, as it already
 * does for any unreadable file.
 *
 * OFF unless EXTRACT_TEXT_LIMITS is truthy.
 */
import { isTruthyFlag } from '@/lib/env/flag';

export const MAX_DOCX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 2_000;
export const MAX_PDF_PAGES = 300;
export const MAX_EXTRACTED_CHARS = 200_000;

export function extractLimitsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return isTruthyFlag(env.EXTRACT_TEXT_LIMITS);
}

/**
 * The total uncompressed size a ZIP's central directory declares, or null when the archive is unreadable, uses ZIP64,
 * or has more than MAX_ZIP_ENTRIES entries (all treated as "refuse" by the caller).
 */
export function zipDeclaredUncompressedBytes(buf: Buffer): number | null {
  const EOCD = 0x06054b50;
  const CEN = 0x02014b50;
  // The End Of Central Directory record is 22 bytes plus a comment of at most 65,535 bytes.
  const stop = Math.max(0, buf.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buf.length - 22; i >= stop; i--) {
    if (buf.readUInt32LE(i) === EOCD) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const entries = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (entries === 0xffff || cdOffset === 0xffffffff) return null; // ZIP64
  if (entries > MAX_ZIP_ENTRIES) return null;
  let p = cdOffset;
  let total = 0;
  for (let n = 0; n < entries; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CEN) return null;
    const size = buf.readUInt32LE(p + 24);
    if (size === 0xffffffff) return null; // ZIP64 entry
    total += size;
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return total;
}

/** True when this DOCX (a ZIP) is safe to inflate. */
export function docxWithinLimits(buf: Buffer): boolean {
  const total = zipDeclaredUncompressedBytes(buf);
  return total !== null && total <= MAX_DOCX_UNCOMPRESSED_BYTES;
}

export function capExtractedText(text: string): string {
  return text.length > MAX_EXTRACTED_CHARS ? text.slice(0, MAX_EXTRACTED_CHARS) : text;
}
