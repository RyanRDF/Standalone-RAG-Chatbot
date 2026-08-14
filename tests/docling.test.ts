import { describe, expect, it } from 'vitest';
import { blocksFromDoclingJson, extractPictureImages } from '@/ingestion/docling';

describe('Docling structured extraction', () => {
  it('extracts picture objects but never page-render previews', () => {
    const pageRender = Buffer.alloc(3500, 1).toString('base64');
    const figure = Buffer.alloc(3500, 2).toString('base64');
    const document = {
      pages: {
        '3': {
          size: { width: 600, height: 800 },
          image: { uri: `data:image/png;base64,${pageRender}` },
        },
      },
      texts: [{ text: 'Gambar 1. Promo pembersihan gigi' }],
      pictures: [
        {
          label: 'picture',
          image: { uri: `data:image/png;base64,${figure}` },
          captions: [{ $ref: '#/texts/0' }],
          prov: [{ page_no: 3, bbox: { l: 100, b: 200, r: 500, t: 600 } }],
        },
      ],
    };

    const images = extractPictureImages(document);
    expect(images).toHaveLength(1);
    expect(images[0].data.equals(Buffer.alloc(3500, 2))).toBe(true);
    expect(images[0].caption).toBe('Gambar 1. Promo pembersihan gigi');
    expect(images[0].page).toBe(3);
    expect(images[0].pageCoverage).toBeCloseTo(1 / 3, 3);
  });

  it('follows body reading order and carries section headings', () => {
    const document = {
      body: { children: [{ $ref: '#/texts/0' }, { $ref: '#/texts/1' }, { $ref: '#/texts/2' }] },
      texts: [
        { label: 'section_header', text: 'Dental Services', prov: [{ page_no: 5 }] },
        { label: 'text', text: 'Teeth cleaning is available on weekdays.', prov: [{ page_no: 5 }] },
        { label: 'page_footer', text: '5', prov: [{ page_no: 5 }] },
      ],
    };

    const blocks = blocksFromDoclingJson(document);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ text: 'Dental Services', heading: 'Dental Services', page: 5, kind: 'heading' });
    expect(blocks[1]).toMatchObject({ heading: 'Dental Services', page: 5, kind: 'prose' });
  });
});
