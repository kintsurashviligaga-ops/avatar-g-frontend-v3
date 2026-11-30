/** @jest-environment node */
import JSZip from 'jszip';
import {
  MAX_DOCX_UNCOMPRESSED_BYTES, MAX_EXTRACTED_CHARS, capExtractedText, docxWithinLimits, extractLimitsEnabled,
  zipDeclaredUncompressedBytes,
} from './extractLimits';

const zip = async (files: Record<string, string | Buffer>) => {
  const z = new JSZip();
  for (const [k, v] of Object.entries(files)) z.file(k, v);
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
};

describe('extract-text limits (Phase 8.27)', () => {
  it('reads the declared uncompressed total from the central directory', async () => {
    const buf = await zip({ 'word/document.xml': 'a'.repeat(10_000), '[Content_Types].xml': 'b'.repeat(500) });
    expect(zipDeclaredUncompressedBytes(buf)).toBe(10_500);
    expect(docxWithinLimits(buf)).toBe(true);
  });

  it('refuses a zip bomb before anything is inflated', async () => {
    // ~51 MB of zeros compresses to a few tens of KB: small on the wire, huge once inflated.
    const buf = await zip({ 'word/document.xml': Buffer.alloc(MAX_DOCX_UNCOMPRESSED_BYTES + 1024 * 1024) });
    expect(buf.length).toBeLessThan(1024 * 1024);
    expect(docxWithinLimits(buf)).toBe(false);
  });

  it('refuses something that is not a zip at all', () => {
    expect(zipDeclaredUncompressedBytes(Buffer.from('PK not really a zip'))).toBeNull();
    expect(docxWithinLimits(Buffer.from('PK not really a zip'))).toBe(false);
  });

  it('caps the returned text', () => {
    expect(capExtractedText('x'.repeat(MAX_EXTRACTED_CHARS + 5))).toHaveLength(MAX_EXTRACTED_CHARS);
    expect(capExtractedText('short')).toBe('short');
  });

  it('is off unless EXTRACT_TEXT_LIMITS is truthy', () => {
    expect(extractLimitsEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(extractLimitsEnabled({ EXTRACT_TEXT_LIMITS: '1' } as unknown as NodeJS.ProcessEnv)).toBe(true);
  });
});
