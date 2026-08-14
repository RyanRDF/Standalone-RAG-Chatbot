import { describe, expect, it } from 'vitest';
import { reciprocalRankFusion } from '@/core/hybrid-retrieval';

describe('weighted reciprocal rank fusion', () => {
  it('uses the specified default formula', () => {
    expect(reciprocalRankFusion({ semanticRank: 1, lexicalRank: 2 })).toBeCloseTo(0.7 / 61 + 0.3 / 62, 12);
  });
  it('scores a result found by both retrievers above the same semantic-only result', () => {
    expect(reciprocalRankFusion({ semanticRank: 1, lexicalRank: 10 })).toBeGreaterThan(reciprocalRankFusion({ semanticRank: 1 }));
  });
});
