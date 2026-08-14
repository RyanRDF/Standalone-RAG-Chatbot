import { describe, expect, it } from 'vitest';
import { contextForImage, filterDecorativeImages } from '@/worker/processor';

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

  it('drops uncaptioned full-page renders', () => {
    const retained = filterDecorativeImages([
      { data: Buffer.alloc(6000, 1), mimeType: 'image/webp', caption: null, page: 1, pageCoverage: 0.96 },
      { data: Buffer.alloc(6000, 2), mimeType: 'image/webp', caption: 'Hospital promotion', page: 2, pageCoverage: 0.35 },
    ]);
    expect(retained).toHaveLength(1);
    expect(retained[0].caption).toBe('Hospital promotion');
  });

  it('uses text from the image page as vision context', () => {
    const context = contextForImage(
      [
        { text: 'Unrelated introduction', page: 1, kind: 'prose' },
        { text: 'Dental cleaning promotion valid through August', page: 7, kind: 'prose' },
      ],
      { page: 7, caption: null }
    );
    expect(context).toContain('Dental cleaning promotion');
    expect(context).not.toContain('Unrelated introduction');
  });
});
