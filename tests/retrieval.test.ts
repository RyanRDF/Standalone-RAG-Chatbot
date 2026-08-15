import { describe, expect, it } from 'vitest';
import { buildLexicalQuery, expandRetrievalQuestion, reciprocalRankFusion, summaryHeadingPriority } from '@/core/hybrid-retrieval';

describe('weighted reciprocal rank fusion', () => {
  it('uses the specified default formula', () => {
    expect(reciprocalRankFusion({ semanticRank: 1, lexicalRank: 2 })).toBeCloseTo(0.7 / 61 + 0.3 / 62, 12);
  });
  it('scores a result found by both retrievers above the same semantic-only result', () => {
    expect(reciprocalRankFusion({ semanticRank: 1, lexicalRank: 10 })).toBeGreaterThan(reciprocalRankFusion({ semanticRank: 1 }));
  });
});

describe('lexical query construction', () => {
  it('keeps meaningful Indonesian terms and joins them as alternatives', () => {
    expect(buildLexicalQuery('Isi skripsi Ryan apa saja?')).toBe('isi OR skripsi OR ryan OR abstrak OR abstract OR tujuan OR hasil');
  });

  it('deduplicates terms and removes English filler words', () => {
    expect(buildLexicalQuery('What can Ryan help Ryan with?')).toBe('ryan OR help');
  });

  it('does not confuse a table-of-contents request with a summary request', () => {
    expect(buildLexicalQuery('Berikan saya daftar isi dari skripsi Ryan')).toBe('daftar OR isi OR skripsi OR ryan');
    expect(expandRetrievalQuestion('Berikan saya daftar isi dari skripsi Ryan')).toBe('Berikan saya daftar isi dari skripsi Ryan');
  });

  it('expands a colloquial thesis-summary question for semantic retrieval', () => {
    expect(expandRetrievalQuestion('Isi skripsi Ryan apa saja?')).toContain('ABSTRAK ABSTRACT tujuan metode hasil kesimpulan');
  });

  it('prioritizes explicit abstract sections for summary questions', () => {
    expect(summaryHeadingPriority('ABSTRAK')).toBe(2);
    expect(summaryHeadingPriority('1.4 Tujuan Penelitian')).toBe(1);
    expect(summaryHeadingPriority('Cover')).toBe(0);
  });
});
