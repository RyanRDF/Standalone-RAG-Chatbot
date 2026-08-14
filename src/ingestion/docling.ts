import { createHash } from 'node:crypto';
import { blocksFromMarkdown, type DocumentBlock } from '@/ingestion/chunker';

export interface ExtractedImage {
  data: Buffer;
  mimeType: string;
  caption: string | null;
  page: number | null;
  /** Portion of the source page occupied by the picture bounding box (0-1). */
  pageCoverage?: number | null;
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

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/v1/convert/file`, {
      method: 'POST',
      headers,
      body: form,
      signal: AbortSignal.timeout(Number(process.env.DOCLING_TIMEOUT_MS) || 10 * 60 * 1000),
    });
  } catch (error) {
    const reason = error instanceof Error && error.name === 'TimeoutError'
      ? 'the request timed out'
      : 'the service refused the connection';
    throw new Error(
      `Docling Serve is unavailable at ${baseUrl} (${reason}). ` +
      'Start Docling Serve before processing PDF or DOCX files; TXT and Markdown do not require it.',
      { cause: error }
    );
  }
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

  const images = extractPictureImages(jsonContent, markdown);

  return {
    blocks,
    images,
    links: extractLinks([markdown, plainText, ...collectExternalLinks(jsonContent)].filter(Boolean).join('\n')),
    metadata: {
      status: result.status,
      processingTime: result.processing_time,
      errors: result.errors,
      parser: 'docling-serve',
      structuredPictureCount: images.length,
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

export function blocksFromDoclingJson(value: unknown): DocumentBlock[] {
  const root = asRecord(value);
  if (!root) return [];
  const document = root;
  const blocks: DocumentBlock[] = [];
  const seen = new Set<string>();
  const visitedRefs = new Set<string>();
  let currentHeading: string | null = null;

  function append(record: Record<string, unknown>, label: string, text: string, kind: DocumentBlock['kind']) {
    const normalized = normalizeExtractedText(text);
    if (!normalized) return;
    const page = pageFromNode(record);
    const key = `${page ?? 'none'}|${label}|${normalized}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (/title|heading|section_header/i.test(label)) currentHeading = normalized;
    blocks.push({
      text: normalized,
      heading: currentHeading,
      page,
      kind,
      boundingBox: boundingBoxFromNode(record),
    });
  }

  function visit(node: unknown) {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const record = asRecord(node);
    if (!record) return;

    const reference = stringValue(record.$ref);
    if (reference) {
      if (visitedRefs.has(reference)) return;
      visitedRefs.add(reference);
      visit(resolveJsonPointer(document, reference));
      return;
    }

    const label = stringValue(record.label) || stringValue(record.type);
    const text = stringValue(record.text) || stringValue(record.content);
    if (/page_header|page_footer/i.test(label)) return;
    if (/table/i.test(label)) {
      const table = text || tableText(record);
      if (table) append(record, label, table, 'table');
      return;
    }
    if (text) {
      append(
        record,
        label,
        text,
        /title|heading|section_header/i.test(label)
          ? 'heading'
          : /caption|picture|figure/i.test(label)
            ? 'figure'
            : 'prose'
      );
      return;
    }

    const children = record.children ?? record.items;
    if (children) visit(children);
  }

  visit(document.body);
  if (blocks.length === 0) {
    visit(document.texts);
    visit(document.tables);
    visit(document.key_value_items);
    visit(document.form_items);
  }
  return blocks;
}

function tableText(record: Record<string, unknown>): string {
  const data = asRecord(record.data);
  const cells = Array.isArray(data?.table_cells) ? data.table_cells : [];
  const rows = new Map<number, Array<{ column: number; text: string }>>();
  for (const value of cells) {
    const cell = asRecord(value);
    if (!cell) continue;
    const text = normalizeExtractedText(stringValue(cell.text));
    if (!text) continue;
    const row = numberValue(cell.start_row_offset_idx) ?? numberValue(cell.row) ?? 0;
    const column = numberValue(cell.start_col_offset_idx) ?? numberValue(cell.column) ?? 0;
    const values = rows.get(row) ?? [];
    values.push({ column, text });
    rows.set(row, values);
  }
  return [...rows.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, values]) => values.sort((left, right) => left.column - right.column).map((cell) => cell.text).join(' | '))
    .join('\n');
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

/** Extracts real Docling picture objects, never the page-render images under `pages`. */
export function extractPictureImages(value: unknown, markdown = ''): ExtractedImage[] {
  const root = asRecord(value);
  const images: ExtractedImage[] = [];
  const seen = new Set<string>();
  const pictures = root && Array.isArray(root.pictures) ? root.pictures : collectPictureNodes(root);

  for (const value of pictures) {
    const picture = asRecord(value);
    if (!picture) continue;
    const decoded = decodeDataImage(findDataImageUri(picture.image ?? picture.data ?? picture));
    if (!decoded || decoded.data.length < 2_048) continue;
    const hash = createHash('sha256').update(decoded.data).digest('hex');
    if (seen.has(hash)) continue;
    seen.add(hash);
    const page = pageFromNode(picture);
    images.push({
      ...decoded,
      caption: captionFromPicture(picture, root),
      page,
      pageCoverage: picturePageCoverage(picture, root, page),
    });
    if (images.length >= 50) return images;
  }

  // Some Docling Serve versions embed exported pictures only in Markdown.
  if (images.length === 0) {
    const pattern = /!\[([^\]]*)\]\((data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\r\n]+)\)/g;
    for (const match of markdown.matchAll(pattern)) {
      const decoded = decodeDataImage(match[2]);
      if (!decoded || decoded.data.length < 2_048) continue;
      const hash = createHash('sha256').update(decoded.data).digest('hex');
      if (seen.has(hash)) continue;
      seen.add(hash);
      images.push({ ...decoded, caption: normalizeExtractedText(match[1]) || null, page: null, pageCoverage: null });
      if (images.length >= 50) break;
    }
  }
  return images;
}

function collectPictureNodes(value: unknown): unknown[] {
  const pictures: unknown[] = [];
  function visit(node: unknown, key = '') {
    if (/^pages?$|page_images?|rendered_pages?|thumbnails?/i.test(key)) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, key);
      return;
    }
    const record = asRecord(node);
    if (!record) return;
    const label = stringValue(record.label) || stringValue(record.type);
    if (/picture|figure/i.test(label) && findDataImageUri(record.image ?? record.data ?? record)) {
      pictures.push(record);
      return;
    }
    for (const [childKey, child] of Object.entries(record)) visit(child, childKey);
  }
  visit(value);
  return pictures;
}

function findDataImageUri(value: unknown, depth = 0): string {
  if (depth > 4) return '';
  if (typeof value === 'string') return /^data:image\//i.test(value.trim()) ? value.trim() : '';
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findDataImageUri(item, depth + 1);
      if (found) return found;
    }
    return '';
  }
  const record = asRecord(value);
  if (!record) return '';
  for (const key of ['uri', 'data', 'content', 'image']) {
    const found = findDataImageUri(record[key], depth + 1);
    if (found) return found;
  }
  return '';
}

function decodeDataImage(value: string): Pick<ExtractedImage, 'data' | 'mimeType'> | null {
  const match = value.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\r\n]+)$/i);
  if (!match) return null;
  return { mimeType: match[1].toLowerCase(), data: Buffer.from(match[2].replace(/\s/g, ''), 'base64') };
}

function captionFromPicture(picture: Record<string, unknown>, root: Record<string, unknown> | null): string | null {
  for (const key of ['caption', 'title', 'description']) {
    const direct = normalizeExtractedText(stringValue(picture[key]));
    if (direct) return direct;
  }
  const captions = Array.isArray(picture.captions) ? picture.captions : [];
  const values: string[] = [];
  for (const value of captions) {
    const record = asRecord(value);
    const resolved = record?.$ref && root ? resolveJsonPointer(root, stringValue(record.$ref)) : value;
    const text = normalizeExtractedText(stringValue(asRecord(resolved)?.text) || stringValue(resolved));
    if (text) values.push(text);
  }
  return values.length ? values.join(' ') : null;
}

function picturePageCoverage(
  picture: Record<string, unknown>,
  root: Record<string, unknown> | null,
  page: number | null
): number | null {
  if (!root || page === null) return null;
  const box = boundingBoxFromNode(picture);
  if (!box) return null;
  const pages = asRecord(root.pages);
  const pageRecord = pages ? asRecord(pages[String(page)]) ?? asRecord(pages[String(page - 1)]) : null;
  const size = asRecord(pageRecord?.size) ?? asRecord(asRecord(pageRecord?.image)?.size);
  const pageWidth = numberValue(size?.width);
  const pageHeight = numberValue(size?.height);
  const left = numberValue(box.l) ?? numberValue(box.left) ?? numberValue(box.x0);
  const right = numberValue(box.r) ?? numberValue(box.right) ?? numberValue(box.x1);
  const top = numberValue(box.t) ?? numberValue(box.top) ?? numberValue(box.y1);
  const bottom = numberValue(box.b) ?? numberValue(box.bottom) ?? numberValue(box.y0);
  if (!pageWidth || !pageHeight || left === null || right === null || top === null || bottom === null) return null;
  const coverage = (Math.abs(right - left) * Math.abs(top - bottom)) / (pageWidth * pageHeight);
  return Math.max(0, Math.min(1, coverage));
}

function collectExternalLinks(value: unknown): string[] {
  const links: string[] = [];
  function visit(node: unknown) {
    if (typeof node === 'string') {
      if (/https?:\/\//i.test(node) && !/^data:/i.test(node)) links.push(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const record = asRecord(node);
    if (record) for (const item of Object.values(record)) visit(item);
  }
  visit(value);
  return links;
}

function resolveJsonPointer(root: Record<string, unknown>, reference: string): unknown {
  if (!reference.startsWith('#/')) return null;
  let value: unknown = root;
  for (const encoded of reference.slice(2).split('/')) {
    const key = encoded.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(value)) value = value[Number(key)];
    else value = asRecord(value)?.[key];
    if (value === undefined) return null;
  }
  return value;
}

function normalizeExtractedText(value: string): string {
  return value
    .replace(/\u00ad/g, '')
    .replace(/([a-z\u00c0-\u024f])([A-Z])/g, '$1 $2')
    .replace(/([,;:])(?=\S)/g, '$1 ')
    .replace(/([A-Za-z])([0-9])/g, '$1 $2')
    .replace(/([0-9])([A-Za-z])/g, '$1 $2')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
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

function numberValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
