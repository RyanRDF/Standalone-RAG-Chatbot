import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import { sha256 } from '@/server/secrets';

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.docx', '.txt', '.md', '.markdown']);
const MAX_BYTES = Number(process.env.MAX_UPLOAD_BYTES) || 50 * 1024 * 1024;

export interface ValidatedDocument {
  extension: '.pdf' | '.docx' | '.txt' | '.md';
  mimeType: string;
  sha256: string;
  sizeBytes: number;
}

export async function validateDocumentUpload(fileName: string, data: Buffer): Promise<ValidatedDocument> {
  const rawExtension = path.extname(fileName).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(rawExtension)) {
    throw new Error('Only PDF, DOCX, TXT and Markdown files are supported.');
  }
  if (data.length === 0) throw new Error('The uploaded file is empty.');
  if (data.length > MAX_BYTES) throw new Error(`The uploaded file exceeds the ${Math.round(MAX_BYTES / 1024 / 1024)} MB limit.`);

  const extension = rawExtension === '.markdown' ? '.md' : (rawExtension as ValidatedDocument['extension']);
  const detected = await fileTypeFromBuffer(data);

  if (extension === '.pdf' && detected?.mime !== 'application/pdf') {
    throw new Error('The file content is not a valid PDF.');
  }
  if (
    extension === '.docx' &&
    detected?.mime !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' &&
    detected?.mime !== 'application/zip'
  ) {
    throw new Error('The file content is not a valid DOCX container.');
  }
  if ((extension === '.txt' || extension === '.md') && data.includes(0)) {
    throw new Error('The text document contains binary data.');
  }

  const mimeType =
    extension === '.txt'
      ? 'text/plain'
      : extension === '.md'
        ? 'text/markdown'
        : detected?.mime || 'application/octet-stream';

  return { extension, mimeType, sha256: sha256(data), sizeBytes: data.length };
}

export function safeDisplayFileName(value: string): string {
  return path.basename(value).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255) || 'document';
}
