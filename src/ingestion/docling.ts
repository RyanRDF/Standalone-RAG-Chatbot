import { blocksFromMarkdown, type DocumentBlock } from '@/ingestion/chunker';

export interface ExtractedImage {
  data: Buffer;
  mimeType: string;
  caption: string | null;
  page: number | null;
}

export interface ParsedDocument {
  blocks: DocumentBlock[];
  images: ExtractedImage[];
  links: string[];
  metadata: Record<string, unknown>;
}

export async function convertWithDocling(input: {
  data: Buffer;
  fileName: string;
  mimeType: string;
}): Promise<ParsedDocument> {
  const baseUrl = (process.env.DOCLING_URL?.trim() || 'http://localhost:5001').replace(/\/$/, '');
  const form = new FormData();
  form.append('files', new Blob([new Uint8Array(input.data)], { type: input.mimeType }), input.fileName);
  form.append('to_formats', 'json');
  form.append('do_ocr', 'true');
  form.append('image_export_mode', 'embedded');
  form.append('table_mode', 'accurate');
  form.append('include_images', 'true');
  form.append('generate_picture_images', 'true');

  const headers: HeadersInit = { Accept: 'application/json' };
  if (process.env.DOCLING_API_KEY?.trim()) headers['X-Api-Key'] = process.env.DOCLING_API_KEY.trim();

  const response = await fetch(`${baseUrl}/v1/convert/file`, {
    method: 'POST',
    headers,
    body: form,
    signal: AbortSignal.timeout(Number(process.env.DOCLING_TIMEOUT_MS) || 10 * 60 * 1000),
  });
  if (!response.ok) {
    throw new Error(`Docling conversion failed (${response.status}): ${(await response.text()).slice(0, 500)}`);
  }

  const result = (await response.json()) as Record<string, unknown>;
  const document = asRecord(result.document) ?? result;
  const jsonContent = parseJsonContent(document.json_content);
  const markdown = stringValue(document.md_content) || markdownFromDoclingJson(jsonContent);
  const plainText = stringValue(document.text_content);
  const structuredBlocks = blocksFromDoclingJson(jsonContent);
  const blocks = structuredBlocks.length
    ? structuredBlocks
    : markdown
      ? blocksFromMarkdown(markdown)
    : plainText
      ? [{ text: plainText, kind: 'prose' as const }]
      : blocksFromDoclingJson(jsonContent);
  if (blocks.length === 0) throw new Error('Docling returned no extractable text');

  const allStrings: string[] = [];
  collectStrings(document, allStrings);
  collectStrings(jsonContent, allStrings);

  return {
    blocks,
    images: extractDataImages(allStrings),
    links: extractLinks([markdown, plainText, ...allStrings].filter(Boolean).join('\n')),
    metadata: {
      status: result.status,
      processingTime: result.processing_time,
      errors: result.errors,
      parser: 'docling-serve',
    },
  };
}

function parseJsonContent(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function markdownFromDoclingJson(value: unknown): string {
  const record = asRecord(value);
  if (!record) return '';
  return stringValue(record.markdown) || stringValue(record.md_content) || '';
}

function blocksFromDoclingJson(value: unknown): DocumentBlock[] {
  const blocks: DocumentBlock[] = [];
  const seen = new Set<string>();

  function visit(node: unknown, heading: string | null) {
    if (Array.isArray(node)) {
      for (const item of node) visit(item, heading);
      return;
    }
    const record = asRecord(node);
    if (!record) return;
    const label = stringValue(record.label) || stringValue(record.type);
    const text = stringValue(record.text) || stringValue(record.content);
    const nextHeading = /title|heading|section_header/i.test(label) && text ? text : heading;
    if (text && !seen.has(text) && !/title|heading|section_header/i.test(label)) {
      seen.add(text);
      const page = pageFromNode(record);
      blocks.push({
        text,
        heading: nextHeading,
        page,
        kind: /table/i.test(label) ? 'table' : /picture|figure/i.test(label) ? 'figure' : 'prose',
        boundingBox: boundingBoxFromNode(record),
      });
    }
    for (const child of Object.values(record)) visit(child, nextHeading);
  }

  visit(value, null);
  return blocks;
}

function pageFromNode(record: Record<string, unknown>): number | null {
  const direct = record.page_no ?? record.page ?? record.pageNumber;
  if (typeof direct === 'number') return direct;
  const provenance = Array.isArray(record.prov) ? asRecord(record.prov[0]) : null;
  const value = provenance?.page_no ?? provenance?.page;
  return typeof value === 'number' ? value : null;
}

function boundingBoxFromNode(record: Record<string, unknown>): Record<string, unknown> | null {
  const provenance = Array.isArray(record.prov) ? asRecord(record.prov[0]) : null;
  return asRecord(record.bbox) ?? asRecord(provenance?.bbox) ?? null;
}

function collectStrings(value: unknown, output: string[]) {
  if (typeof value === 'string') {
    output.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, output);
    return;
  }
  const record = asRecord(value);
  if (record) for (const item of Object.values(record)) collectStrings(item, output);
}

function extractDataImages(values: string[]): ExtractedImage[] {
  const images: ExtractedImage[] = [];
  const seen = new Set<string>();
  const pattern = /data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\r\n]+)/g;
  for (const value of values) {
    for (const match of value.matchAll(pattern)) {
      const compact = match[2].replace(/\s/g, '');
      const key = compact.slice(0, 96);
      if (seen.has(key)) continue;
      seen.add(key);
      const data = Buffer.from(compact, 'base64');
      if (data.length < 2_048) continue;
      images.push({ data, mimeType: match[1], caption: null, page: null });
      if (images.length >= 50) return images;
    }
  }
  return images;
}

function extractLinks(value: string): string[] {
  const matches = value.match(/https?:\/\/[^\s)\]}>"']+/g) ?? [];
  return [...new Set(matches)].slice(0, 100);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
