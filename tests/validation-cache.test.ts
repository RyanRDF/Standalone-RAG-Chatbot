import { describe, expect, it } from 'vitest';
import { safeDisplayFileName, validateDocumentUpload } from '@/ingestion/validation';
import { exactCacheKey, normalizedExactQuestion } from '@/core/exact-cache';

describe('file validation', () => {
  it('accepts text and rejects binary text', async () => {
    await expect(validateDocumentUpload('notes.md', Buffer.from('# Safe'))).resolves.toMatchObject({ extension: '.md', mimeType: 'text/markdown' });
    await expect(validateDocumentUpload('notes.txt', Buffer.from([65, 0, 66]))).rejects.toThrow('binary');
  });
  it('removes path components and controls from display names', () => { expect(safeDisplayFileName('../folder/evil\u0000.txt')).toBe('evil.txt'); });
});

describe('exact cache', () => {
  it('normalizes only exact text representation and versions every dependency', () => {
    expect(normalizedExactQuestion('  HELLO   world ')).toBe('hello world');
    const base = { question:'hello world', locale:'en', configurationVersion:1, generationId:'g1', answerProfileKey:'p1', pipelineVersion:'v1' };
    expect(exactCacheKey(base)).toBe(exactCacheKey({ ...base, question:' HELLO  world ' }));
    expect(exactCacheKey(base)).not.toBe(exactCacheKey({ ...base, generationId:'g2' }));
    expect(exactCacheKey(base)).not.toBe(exactCacheKey({ ...base, pipelineVersion:'v2' }));
  });
});
