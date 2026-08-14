export type DocumentBlockKind = 'heading' | 'prose' | 'table' | 'figure';

export interface DocumentBlock {
  text: string;
  heading?: string | null;
  page?: number | null;
  kind?: DocumentBlockKind;
  boundingBox?: Record<string, unknown> | null;
}

export interface PreparedChunk {
  ordinal: number;
  heading: string | null;
  content: string;
  pageStart: number | null;
  pageEnd: number | null;
  tokenCount: number;
  boundingBoxes: Record<string, unknown>[];
}

const TARGET_TOKENS = 700;
const OVERLAP_TOKENS = 80;

export function estimateTokens(value: string): number {
  return Math.max(1, Math.ceil(value.length / 4));
}

export function blocksFromMarkdown(markdown: string): DocumentBlock[] {
  const blocks: DocumentBlock[] = [];
  let heading: string | null = null;
  const sections = markdown.replace(/\r\n/g, '\n').split(/\n{2,}/);

  for (const section of sections) {
    const text = section.trim();
    if (!text) continue;
    const headingMatch = text.match(/^#{1,6}\s+(.+)$/m);
    if (headingMatch && headingMatch[0].trim() === text) {
      heading = headingMatch[1].trim();
      continue;
    }
    const isTable = /^\s*\|.+\|\s*$/m.test(text) && /^\s*\|?\s*:?-{3,}/m.test(text);
    blocks.push({ text, heading, kind: isTable ? 'table' : 'prose' });
  }
  return blocks;
}

export function chunkDocument(blocks: DocumentBlock[]): PreparedChunk[] {
  const chunks: PreparedChunk[] = [];
  let current: DocumentBlock[] = [];
  let tokens = 0;

  function flush(preserveOverlap = true) {
    if (current.length === 0) return;
    const content = current.map((block) => block.text.trim()).filter(Boolean).join('\n\n');
    const pages = current.map((block) => block.page).filter((page): page is number => typeof page === 'number');
    chunks.push({
      ordinal: chunks.length,
      heading: current.findLast((block) => !!block.heading)?.heading ?? null,
      content,
      pageStart: pages.length ? Math.min(...pages) : null,
      pageEnd: pages.length ? Math.max(...pages) : null,
      tokenCount: estimateTokens(content),
      boundingBoxes: current.map((block) => block.boundingBox).filter((box): box is Record<string, unknown> => !!box),
    });

    const overlapCharacters = OVERLAP_TOKENS * 4;
    const last = current.at(-1);
    current =
      preserveOverlap && last?.kind !== 'table' && last?.kind !== 'figure' && last && last.text.length > overlapCharacters
        ? [{ ...last, text: last.text.slice(-overlapCharacters) }]
        : [];
    tokens = current.reduce((sum, block) => sum + estimateTokens(block.text), 0);
  }

  for (const block of blocks) {
    const blockTokens = estimateTokens(block.text);
    const previous = current.at(-1);
    const pageChanged =
      typeof previous?.page === 'number' && typeof block.page === 'number' && previous.page !== block.page;
    const headingChanged = current.length > 0 && previous?.heading !== block.heading;
    const headingBoundary = headingChanged && !(tokens < 60 && current.every((item) => item.kind === 'heading'));
    if (current.length && (tokens + blockTokens > TARGET_TOKENS || headingBoundary || pageChanged)) {
      // Page and section boundaries should stay exact for citations and image association.
      flush(!headingBoundary && !pageChanged);
    }
    if (blockTokens > TARGET_TOKENS && block.kind !== 'table' && block.kind !== 'figure') {
      const maxCharacters = TARGET_TOKENS * 4;
      for (let start = 0; start < block.text.length; start += maxCharacters - OVERLAP_TOKENS * 4) {
        current.push({ ...block, text: block.text.slice(start, start + maxCharacters) });
        flush();
      }
      continue;
    }
    current.push(block);
    tokens += blockTokens;
  }
  flush();
  return chunks.filter((chunk) => chunk.content.trim().length > 0);
}
