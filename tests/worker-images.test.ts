import { describe, expect, it } from 'vitest';
import { filterDecorativeImages } from '@/worker/processor';

describe('document image filtering', () => {
  it('drops tiny and repeated uncaptioned artwork but retains captioned figures', () => {
    const repeated = Buffer.alloc(5000, 7);
    const images = [
      { data: Buffer.alloc(100), mimeType:'image/png', caption:null, page:1 },
      { data: repeated, mimeType:'image/webp', caption:null, page:1 },
      { data: repeated, mimeType:'image/webp', caption:null, page:2 },
      { data: repeated, mimeType:'image/webp', caption:'Important diagram', page:3 },
    ];
    const retained = filterDecorativeImages(images);
    expect(retained).toHaveLength(1);
    expect(retained[0].caption).toBe('Important diagram');
  });
});
