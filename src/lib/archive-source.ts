/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Where the historical news archive is read from.
 *
 * The archive (monthly article JSONL, indexes, market snapshots and stats) is
 * published on this repository's `archive-data` branch. The Google Cloud Storage
 * bucket it used to live in answers 403 since its billing account closed. Set
 * ARCHIVE_BASE_URL to serve a mirror with the same layout.
 *
 * @module lib/archive-source
 */

export const ARCHIVE_BASE_URL = (
  process.env.ARCHIVE_BASE_URL || 'https://raw.githubusercontent.com/nirholas/cryptocurrency.cv/archive-data'
).replace(/\/+$/, '');
