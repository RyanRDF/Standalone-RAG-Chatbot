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

  it('does not merge different pages into one citation chunk', () => {
    const chunks = chunkDocument([
      { text: 'Page one content.', page: 1, kind: 'prose' },
      { text: 'Page two content.', page: 2, kind: 'prose' },
    ]);
    expect(chunks).toHaveLength(2);
    expect(chunks.map((chunk) => [chunk.pageStart, chunk.pageEnd])).toEqual([[1, 1], [2, 2]]);
  });

  it('keeps short consecutive cover headings together', () => {
    const chunks = chunkDocument([
      { text: 'Document title', heading: 'Document title', page: 1, kind: 'heading' },
      { text: 'THESIS', heading: 'THESIS', page: 1, kind: 'heading' },
      { text: 'Author name', heading: 'Author name', page: 1, kind: 'heading' },
      { text: 'Next page', heading: 'Next page', page: 2, kind: 'heading' },
    ]);
    expect(chunks).toHaveLength(2);
    expect(chunks[0].content).toContain('Document title\n\nTHESIS\n\nAuthor name');
  });
});
