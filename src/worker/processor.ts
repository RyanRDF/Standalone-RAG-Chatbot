import { hostname } from 'node:os';
import path from 'node:path';
import pool from '@/core/db';
import { embedTexts, describeImage } from '@/core/ai-runtime';
import { getPublishedConfiguration } from '@/core/configuration';
import { blocksFromMarkdown, chunkDocument, type DocumentBlock } from '@/ingestion/chunker';
import { convertWithDocling, type ExtractedImage } from '@/ingestion/docling';
import { readStoredFile, storeBuffer } from '@/ingestion/storage';
import { sha256 } from '@/server/secrets';

const workerId = `${hostname()}:${process.pid}`;

interface ClaimedJob {
  id: string;
  source_version_id: string;
  attempts: number;
  source_id: string;
  source_title: string;
  kind: 'manual' | 'file';
  original_file_name: string | null;
  stored_path: string | null;
  mime_type: string | null;
  manual_content: string | null;
}

export async function processNextJob(): Promise<boolean> {
  const job = await claimJob();
  if (!job) return false;
  try {
    await processJob(job);
    return true;
  } catch (error) {
    console.error(`[worker] job ${job.id} failed`, error);
    const message = error instanceof Error ? error.message.slice(0, 4000) : 'Unknown ingestion error';
    const terminal = job.attempts >= 3;
    await pool.query(
      `UPDATE ingestion_jobs
          SET status = $2, error = $3, locked_at = NULL, locked_by = NULL, updated_at = NOW()
        WHERE id = $1`,
      [job.id, terminal ? 'dead' : 'queued', message]
    );
    await pool.query(
      `UPDATE source_versions SET status = $2 WHERE id = $1`,
      [job.source_version_id, terminal ? 'failed' : 'processing']
    );
    await pool.query(
      `UPDATE knowledge_sources SET status = $2, updated_at = NOW() WHERE id = $1`,
      [job.source_id, terminal ? 'failed' : 'processing']
    );
    return true;
  }
}

async function claimJob(): Promise<ClaimedJob | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<ClaimedJob>(
      `SELECT ij.id, ij.source_version_id, ij.attempts + 1 AS attempts,
              sv.source_id, ks.title AS source_title, ks.kind,
              sv.original_file_name, sv.stored_path, sv.mime_type, sv.manual_content
         FROM ingestion_jobs ij
         JOIN source_versions sv ON sv.id = ij.source_version_id
         JOIN knowledge_sources ks ON ks.id = sv.source_id
        WHERE ij.status = 'queued'
          AND (ij.updated_at < NOW() - INTERVAL '10 seconds' OR ij.attempts = 0)
        ORDER BY ij.created_at
        LIMIT 1
        FOR UPDATE OF ij SKIP LOCKED`
    );
    if (!rows[0]) {
      await client.query('ROLLBACK');
      return null;
    }
    await client.query(
      `UPDATE ingestion_jobs
          SET status = 'processing', attempts = attempts + 1, progress = 5,
              locked_by = $2, locked_at = NOW(), updated_at = NOW(), error = NULL
        WHERE id = $1`,
      [rows[0].id, workerId]
    );
    await client.query('COMMIT');
    return rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function processJob(job: ClaimedJob): Promise<void> {
  await pool.query(`UPDATE source_versions SET status = 'processing' WHERE id = $1`, [job.source_version_id]);
  await pool.query(`UPDATE knowledge_sources SET status = 'processing', updated_at = NOW() WHERE id = $1`, [job.source_id]);

  let blocks: DocumentBlock[];
  let images: ExtractedImage[] = [];
  let links: string[] = [];
  let parserMetadata: Record<string, unknown> = { parser: 'plain-text' };

  if (job.kind === 'manual') {
    blocks = blocksFromMarkdown(job.manual_content ?? '');
  } else {
    if (!job.stored_path || !job.original_file_name || !job.mime_type) throw new Error('File source metadata is incomplete');
    const data = await readStoredFile(job.stored_path);
    const extension = path.extname(job.original_file_name).toLowerCase();
    if (extension === '.txt' || extension === '.md' || extension === '.markdown') {
      blocks = blocksFromMarkdown(data.toString('utf8'));
    } else {
      const parsed = await convertWithDocling({ data, fileName: job.original_file_name, mimeType: job.mime_type });
      blocks = parsed.blocks;
      images = parsed.images;
      links = parsed.links;
      parserMetadata = parsed.metadata;
    }
  }

  const config = (await getPublishedConfiguration()).configuration;
  const storedImages: Array<ExtractedImage & { storagePath: string; description: string | null; hash: string; width: number | null; height: number | null }> = [];
  const filteredImages = filterDecorativeImages(images).slice(0, 50);
  parserMetadata = { ...parserMetadata, extractedImageCount: images.length, retainedImageCount: filteredImages.length };
  for (const [index, image] of filteredImages.entries()) {
    const extension = image.mimeType === 'image/jpeg' ? '.jpg' : `.${image.mimeType.split('/')[1] || 'png'}`;
    const storagePath = await storeBuffer({
      directory: `sources/${job.source_id}/${job.source_version_id}/images`,
      extension,
      data: image.data,
    });
    let description = image.caption;
    if (!description && config.features.describeUncaptionedImages && index < 10) {
      try {
        description = await describeImage(
          `data:${image.mimeType};base64,${image.data.toString('base64')}`,
          contextForImage(blocks, image) || job.source_title
        );
      } catch (error) {
        console.warn(`[worker] image ${index + 1} description failed`, error);
      }
    }
    const imageSize = imageDimensions(image.data, image.mimeType);
    storedImages.push({ ...image, storagePath, description, hash: sha256(image.data), width: imageSize?.width ?? null, height: imageSize?.height ?? null });
    if (description) {
      blocks.push({ text: `Figure: ${description}`, heading: image.caption || 'Document figure', page: image.page, kind: 'figure' });
    }
  }

  const prepared = chunkDocument(blocks);
  if (prepared.length === 0) throw new Error('The parser produced no searchable chunks');
  await pool.query(`UPDATE ingestion_jobs SET progress = 35, updated_at = NOW() WHERE id = $1`, [job.id]);

  const vectors: number[][] = [];
  let profileKey = '';
  let dimensions = 0;
  for (let start = 0; start < prepared.length; start += 64) {
    const batch = prepared.slice(start, start + 64);
    const embedded = await embedTexts(
      batch.map((chunk) => `${job.source_title}\n${chunk.heading ?? ''}\n${chunk.content}`),
      job.id
    );
    if (profileKey && embedded.profileKey !== profileKey) throw new Error('Embedding profile changed while processing the document');
    profileKey = embedded.profileKey;
    dimensions = embedded.dimensions;
    vectors.push(...embedded.embeddings);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`DELETE FROM knowledge_chunks WHERE source_version_id = $1`, [job.source_version_id]);
    await client.query(`DELETE FROM knowledge_assets WHERE source_version_id = $1 AND kind <> 'document'`, [job.source_version_id]);

    const chunkIds: Array<{ id: string; pageStart: number | null; pageEnd: number | null; content: string }> = [];
    for (const [index, chunk] of prepared.entries()) {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO knowledge_chunks
           (source_id, source_version_id, ordinal, heading, content, page_start, page_end, token_count, metadata)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
         RETURNING id`,
        [job.source_id, job.source_version_id, chunk.ordinal, chunk.heading, chunk.content, chunk.pageStart, chunk.pageEnd, chunk.tokenCount, JSON.stringify({ boundingBoxes: chunk.boundingBoxes })]
      );
      chunkIds.push({ id: inserted.rows[0].id, pageStart: chunk.pageStart, pageEnd: chunk.pageEnd, content: chunk.content });
      await client.query(
        `INSERT INTO chunk_embeddings (chunk_id, profile_key, dimensions, embedding)
         VALUES ($1, $2, $3, $4::vector)`,
        [inserted.rows[0].id, profileKey, dimensions, `[${vectors[index].join(',')}]`]
      );
    }

    for (const [index, image] of storedImages.entries()) {
      const asset = await client.query<{ id: string }>(
        `INSERT INTO knowledge_assets
           (source_id, source_version_id, kind, storage_path, mime_type, file_name, title, caption, alt_text, page, sha256, width, height, approved)
         VALUES ($1, $2, 'image', $3, $4, $5, $6, $7, $7, $8, $9, $10, $11, FALSE)
         RETURNING id`,
        [
          job.source_id,
          job.source_version_id,
          image.storagePath,
          image.mimeType,
          `figure-${index + 1}.${image.mimeType.split('/')[1] || 'png'}`,
          `${job.source_title} - figure ${index + 1}`,
          image.description,
          image.page,
          image.hash,
          image.width,
          image.height,
        ]
      );
      const describedChunk = image.description
        ? chunkIds.find((chunk) => chunk.content.includes(image.description!.slice(0, 160)))
        : null;
      const chunk = describedChunk ?? nearestChunk(chunkIds, image.page) ?? chunkIds[0];
      if (chunk) await client.query(`INSERT INTO chunk_assets (chunk_id, asset_id) VALUES ($1, $2)`, [chunk.id, asset.rows[0].id]);
    }

    for (const [index, url] of links.entries()) {
      const asset = await client.query<{ id: string }>(
        `INSERT INTO knowledge_assets
           (source_id, source_version_id, kind, external_url, title, approved)
         VALUES ($1, $2, 'link', $3, $4, FALSE)
         RETURNING id`,
        [job.source_id, job.source_version_id, url, `Related link ${index + 1}`]
      );
      if (chunkIds[0]) await client.query(`INSERT INTO chunk_assets (chunk_id, asset_id) VALUES ($1, $2)`, [chunkIds[0].id, asset.rows[0].id]);
    }

    await client.query(
      `UPDATE source_versions SET status = 'ready', parser_metadata = $2::jsonb WHERE id = $1`,
      [job.source_version_id, JSON.stringify(parserMetadata)]
    );
    await client.query(
      `UPDATE knowledge_sources SET status = 'ready', updated_at = NOW() WHERE id = $1`,
      [job.source_id]
    );
    await client.query(
      `UPDATE ingestion_jobs
          SET status = 'review', progress = 100, completed_at = NOW(), updated_at = NOW(), locked_at = NULL, locked_by = NULL
        WHERE id = $1`,
      [job.id]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function nearestChunk(
  chunks: Array<{ id: string; pageStart: number | null; pageEnd: number | null }>,
  page: number | null
) {
  if (page === null) return chunks[0];
  return chunks.reduce<(typeof chunks)[number] | null>((best, chunk) => {
    if (chunk.pageStart === null) return best;
    if (!best || best.pageStart === null) return chunk;
    return Math.abs(chunk.pageStart - page) < Math.abs(best.pageStart - page) ? chunk : best;
  }, null);
}

/** Removes common logos, rules, icons and repeated header/footer artwork before costly vision calls. */
export function filterDecorativeImages(images: ExtractedImage[]): ExtractedImage[] {
  const counts = new Map<string, number>();
  for (const image of images) {
    const hash = sha256(image.data);
    counts.set(hash, (counts.get(hash) ?? 0) + 1);
  }
  return images.filter(image => {
    if (image.data.length < 4096) return false;
    if ((image.pageCoverage ?? 0) >= 0.82 && !image.caption?.trim()) return false;
    const dimensions = imageDimensions(image.data, image.mimeType);
    if (dimensions) {
      const { width, height } = dimensions;
      const aspect = Math.max(width / height, height / width);
      if (width < 120 || height < 80 || width * height < 20_000 || aspect > 8) return false;
    }
    const repeats = counts.get(sha256(image.data)) ?? 1;
    return repeats < 3 || !!image.caption?.trim();
  });
}

/** Gives vision text from the same page instead of an unrelated block at the image index. */
export function contextForImage(blocks: DocumentBlock[], image: Pick<ExtractedImage, 'page' | 'caption'>): string {
  const samePage = typeof image.page === 'number'
    ? blocks.filter((block) => block.page === image.page && block.kind !== 'figure')
    : [];
  const candidates = samePage.length ? samePage : blocks.slice(0, 6);
  return [image.caption, ...candidates.map((block) => block.text)]
    .filter((value): value is string => !!value?.trim())
    .join('\n\n')
    .slice(0, 3000);
}

function imageDimensions(data: Buffer, mimeType: string): { width: number; height: number } | null {
  if (mimeType === 'image/png' && data.length >= 24 && data.toString('ascii', 1, 4) === 'PNG') {
    return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  }
  if (mimeType === 'image/jpeg' && data.length > 10) {
    let offset = 2;
    while (offset + 9 < data.length) {
      if (data[offset] !== 0xff) { offset += 1; continue; }
      const marker = data[offset + 1];
      if (marker === 0xd8 || marker === 0xd9) { offset += 2; continue; }
      const length = data.readUInt16BE(offset + 2);
      if (length < 2 || offset + length + 2 > data.length) break;
      if (marker >= 0xc0 && marker <= 0xc3) {
        return { height: data.readUInt16BE(offset + 5), width: data.readUInt16BE(offset + 7) };
      }
      offset += length + 2;
    }
  }
  return null;
}
