import { describe, expect, it } from 'vitest';
import { blocksFromMarkdown, chunkDocument } from '@/ingestion/chunker';

describe('structure-aware chunking', () => {
  it('preserves heading boundaries and tables', () => {
    const blocks = blocksFromMarkdown('# First\n\nParagraph one.\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n# Second\n\nParagraph two.');
    const chunks = chunkDocument(blocks);
    expect(chunks).toHaveLength(2);
    expect(chunks[0].heading).toBe('First');
    expect(chunks[0].content).toContain('| A | B |');
    expect(chunks[1].heading).toBe('Second');
  });

  it('splits oversized prose without losing all content', () => {
    const text = 'word '.repeat(4000);
    const chunks = chunkDocument([{ text, heading: 'Long', kind: 'prose', page: 4 }]);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every(chunk => chunk.pageStart === 4)).toBe(true);
  });
});
