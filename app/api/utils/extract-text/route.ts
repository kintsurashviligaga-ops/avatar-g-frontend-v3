/**
 * POST /api/utils/extract-text — decode a BINARY document attachment to plain text so
 * the film Director can read an attached script. The browser can already decode plain
 * text (.txt/.md) itself (OmniStudio.extractScriptText); this route covers the formats
 * it can't: PDF (pdf-parse) and DOCX (mammoth).
 *
 * Body: { dataUrl: string (data: or bare base64), mimeType?: string } → { text: string }.
 * Fail-open at every step → { text: '' } so a parser hiccup never blocks generation
 * (the caller then proceeds with no script, exactly as before).
 */
import { NextResponse, type NextRequest } from 'next/server';
import { checkRateLimit, RATE_LIMITS } from '@/lib/api/rate-limit';
import { MAX_PDF_PAGES, capExtractedText, docxWithinLimits, extractLimitsEnabled } from '@/lib/files/extractLimits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

function decodeDataUrl(dataUrl: string): Buffer | null {
  try {
    const comma = dataUrl.indexOf(',');
    const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
    const buf = Buffer.from(b64, 'base64');
    return buf.byteLength ? buf : null;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  // No provider spend (local unpdf / mammoth), so it stays open to the composer — but each call parses an arbitrary
  // document on our CPU for up to 30 s, so it is metered per IP (its own bucket inside WRITE).
  const limited = await checkRateLimit(req, RATE_LIMITS.WRITE, 'extract-text');
  if (limited) return limited;
  try {
    const body = (await req.json().catch(() => ({}))) as { dataUrl?: unknown; mimeType?: unknown };
    if (typeof body.dataUrl !== 'string') return NextResponse.json({ text: '' });
    const buf = decodeDataUrl(body.dataUrl);
    if (!buf) return NextResponse.json({ text: '' });

    const mt = String(body.mimeType ?? '').toLowerCase();
    const limits = extractLimitsEnabled();
    const isPdf = /pdf/.test(mt) || buf.subarray(0, 5).toString('latin1') === '%PDF-';
    // DOCX is a zip (magic PK\x03\x04); also match the office/word mime types.
    const isDocx = !isPdf && (/wordprocessingml|officedocument|msword|docx/.test(mt) || (buf[0] === 0x50 && buf[1] === 0x4b));

    if (isPdf) {
      try {
        // unpdf bundles a SERVERLESS-safe pdfjs build. CRITICAL: it MUST be in next.config
        // serverComponentsExternalPackages — when Next BUNDLES it, its pdfjs build breaks and
        // extraction returns EMPTY in the Vercel lambda (verified: bundled→0 chars, external
        // →13.8k chars). That empty result is why uploaded PDFs silently failed and the
        // storyboard went generic. (pdf-parse had the same lambda problem.)
        const { extractText, getDocumentProxy } = await import('unpdf');
        const pdf = await getDocumentProxy(new Uint8Array(buf));
        // Phase 8.27 (EXTRACT_TEXT_LIMITS): a PDF declaring hundreds of pages is not a script; refuse before parsing it.
        if (limits && (pdf.numPages ?? 0) > MAX_PDF_PAGES) return NextResponse.json({ text: '' });
        const { text } = await extractText(pdf, { mergePages: true });
        const out = String(Array.isArray(text) ? text.join('\n') : text ?? '').replace(/\n{3,}/g, '\n\n').trim();
        return NextResponse.json({ text: limits ? capExtractedText(out) : out });
      } catch {
        return NextResponse.json({ text: '' });
      }
    }

    if (isDocx) {
      try {
        // Phase 8.27 (EXTRACT_TEXT_LIMITS): read the ZIP directory first, so a zip bomb is refused before mammoth inflates it.
        if (limits && !docxWithinLimits(buf)) return NextResponse.json({ text: '' });
        const mammoth = await import('mammoth');
        const extract = (mammoth as { extractRawText?: (o: { buffer: Buffer }) => Promise<{ value: string }> }).extractRawText
          ?? (mammoth as { default?: { extractRawText: (o: { buffer: Buffer }) => Promise<{ value: string }> } }).default?.extractRawText;
        if (!extract) return NextResponse.json({ text: '' });
        const r = await extract({ buffer: buf });
        const out = String(r?.value ?? '').trim();
        return NextResponse.json({ text: limits ? capExtractedText(out) : out });
      } catch {
        return NextResponse.json({ text: '' });
      }
    }

    // Plain-text fallback (utf-8) — bounded so a huge file can't bloat the brief.
    return NextResponse.json({ text: buf.toString('utf-8').slice(0, 20_000).trim() });
  } catch {
    return NextResponse.json({ text: '' });
  }
}
