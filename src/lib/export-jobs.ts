/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 */

/**
 * Background export jobs and the files they produce, for /api/export and
 * /api/exports. They live in the shared database, so whichever replica answers
 * can report on a job another one runs. Both are gone after an hour.
 *
 * The random id is the only key to a job: jobs are never listed, because the
 * id is also enough to delete one.
 *
 * @module lib/export-jobs
 */

import { db } from '@/lib/database';

export const EXPORT_TTL_SECONDS = 3600;

const ID_PATTERN = /^export_[\w-]{16,80}$/;
const jobKey = (id: string) => `export:job:${id}`;
const fileKey = (id: string) => `export:file:${id}`;

export interface ExportFile {
  filename: string;
  contentType: string;
  body: string | Uint8Array;
}

type StoredFile = Omit<ExportFile, 'body'> & { body: string; base64: boolean };

export async function saveExportJob(job: { id: string }): Promise<void> {
  await db.set(jobKey(job.id), job, EXPORT_TTL_SECONDS);
}

export async function readExportJob<T>(id: string): Promise<T | null> {
  return ID_PATTERN.test(id) ? db.get<T>(jobKey(id)) : null;
}

export async function saveExportFile(id: string, file: ExportFile): Promise<void> {
  const base64 = typeof file.body !== 'string';
  const stored: StoredFile = {
    ...file,
    base64,
    body: typeof file.body === 'string' ? file.body : Buffer.from(file.body).toString('base64'),
  };
  await db.set(fileKey(id), stored, EXPORT_TTL_SECONDS);
}

export async function readExportFile(id: string): Promise<ExportFile | null> {
  const stored = ID_PATTERN.test(id) ? await db.get<StoredFile>(fileKey(id)) : null;
  if (!stored) return null;
  const { base64, body, ...rest } = stored;
  return { ...rest, body: base64 ? new Uint8Array(Buffer.from(body, 'base64')) : body };
}

export async function deleteExport(id: string): Promise<boolean> {
  if (!ID_PATTERN.test(id)) return false;
  await db.delete(fileKey(id));
  return db.delete(jobKey(id));
}

/** The file as an HTTP download. */
export function exportFileResponse(file: ExportFile, headers: Record<string, string> = {}): Response {
  return new Response(file.body as BodyInit, {
    headers: {
      'Content-Type': file.contentType,
      'Content-Disposition': `attachment; filename="${file.filename}"`,
      ...headers,
    },
  });
}
