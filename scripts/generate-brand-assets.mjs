#!/usr/bin/env node

/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * Writes every logo and icon in the repository from the outlines in
 * brand-paths.mjs: site, PWA, splash screens, share image, plugins and apps.
 *
 * Usage: pnpm run pwa:icons
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { V, WORDMARK_LETTERS, WORDMARK_V } from './brand-paths.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NAVY = '#1e3a5f';
const GREEN = '#038b38';
const DARK = '#0a0a0a';

// ── Drawings ───────────────────────────────────────────────────────────

const round = (n) => Number(n.toFixed(2));

/** The V centred on (cx, cy), `height` tall. */
function v(cx, cy, height, fill = '#fff') {
  const scale = height / 511;
  return `<path transform="translate(${round(cx - 250 * scale)} ${round(cy - height / 2)}) scale(${round(scale * 1000) / 1000})" d="${V}" fill="${fill}"/>`;
}

const svg = (w, h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">\n  ${body.join('\n  ')}\n</svg>\n`;

/** App icon. `radius` 0 fills the square; `height` is the V's share of it. */
const tile = ({ size = 512, radius = 0.1875, height = 0.6 } = {}) =>
  svg(size, size, [
    `<rect width="${size}" height="${size}"${radius ? ` rx="${round(size * radius)}"` : ''} fill="${NAVY}"/>`,
    v(size / 2, size * 0.51, size * height),
  ]);

const ICON = tile();
const SMALL_ICON = tile({ height: 0.68 });
const SQUARE = tile({ radius: 0 });
const MASKABLE = tile({ radius: 0, height: 0.48 });

const wordmark = (letters) =>
  svg(1620, 540, [
    `<g transform="translate(0 -316)">`,
    `  <path d="${WORDMARK_V}" fill="${GREEN}"/>`,
    `  <path d="${WORDMARK_LETTERS}" fill="${letters}" fill-rule="evenodd"/>`,
    `</g>`,
  ]);

const SHARE_IMAGE = svg(1200, 630, [
  `<rect width="1200" height="630" fill="${DARK}"/>`,
  `<g transform="translate(168 -8) scale(.55)">`,
  // The bar runs off the left edge, as it does in the logo.
  `  <path d="M-320 331H10V371H-320Z" fill="${GREEN}"/>`,
  `  <path d="${WORDMARK_V}" fill="${GREEN}"/>`,
  `  <path d="${WORDMARK_LETTERS}" fill="#fff" fill-rule="evenodd"/>`,
  `</g>`,
]);

const splash = (w, h, background) => {
  const size = Math.round(Math.min(w, h) * 0.3);
  const left = (w - size) / 2;
  const top = (h - size) / 2;
  return svg(w, h, [
    `<rect width="${w}" height="${h}" fill="${background}"/>`,
    `<rect x="${left}" y="${top}" width="${size}" height="${size}" rx="${round(size * 0.1875)}" fill="${NAVY}"/>`,
    v(w / 2, h / 2 + size * 0.01, size * 0.6),
  ]);
};

const line = (d, width = 7) =>
  `<path d="${d}" fill="none" stroke="#fff" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const SHORTCUTS = {
  latest: line('M34 62L62 34M40 34H62V56'),
  breaking: `${line('M48 28V54', 9)}<circle cx="48" cy="68" r="5" fill="#fff"/>`,
  bitcoin: line('M38 32H51A8 8 0 0 1 51 48H38ZM38 48H54A8 8 0 0 1 54 64H38ZM42 24V32M51 24V32M42 64V72M51 64V72', 6),
  api: line('M36 34L22 48L36 62M60 34L74 48L60 62M53 30L43 66', 6),
};

// ── Output ─────────────────────────────────────────────────────────────

const outputs = [];

async function write(path, data) {
  const file = join(ROOT, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data);
  outputs.push(path);
}

const render = (source, width, height = width) =>
  sharp(Buffer.from(source), { density: 300 })
    .resize(width, height)
    .png({ compressionLevel: 9, palette: true, quality: 95 })
    .toBuffer();

const png = async (path, source, width, height) => write(path, await render(source, width, height));

/** An .ico holding PNG images, which every browser since IE 11 reads. */
async function ico(path, source, sizes) {
  const images = await Promise.all(sizes.map((size) => render(source, size)));
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  images.forEach((image, i) => {
    const entry = 6 + 16 * i;
    header.writeUInt8(sizes[i], entry);
    header.writeUInt8(sizes[i], entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(image.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += image.length;
  });
  await write(path, Buffer.concat([header, ...images]));
}

// Site
await write('public/favicon.svg', SMALL_ICON);
await ico('public/favicon.ico', SMALL_ICON, [16, 32, 48]);
await png('public/favicon-32x32.png', SMALL_ICON, 32);
// iOS rounds the corners itself and paints transparent ones black.
await write('public/apple-touch-icon.svg', tile({ size: 180, radius: 0 }));
await png('public/apple-touch-icon.png', SQUARE, 180);
await png('public/og-image.png', SHARE_IMAGE, 1200, 630);
// The logo that the structured data of the site points to.
await png('public/logo.png', SQUARE, 512);

// PWA
await write('public/icons/icon.svg', ICON);
await write('public/icons/maskable-icon.svg', MASKABLE);
for (const size of [16, 32]) await png(`public/icons/icon-${size}x${size}.png`, SMALL_ICON, size);
for (const size of [72, 96, 128, 144, 152, 192, 384, 512]) {
  await png(`public/icons/icon-${size}x${size}.png`, ICON, size);
}
for (const size of [192, 512]) await png(`public/icons/maskable-icon-${size}x${size}.png`, MASKABLE, size);
// Android shows only the shape of a notification badge, in its own colour.
await png('public/icons/badge-72x72.png', svg(72, 72, [v(36, 36, 56)]), 72);
for (const size of [70, 150, 310]) await png(`public/icons/ms-icon-${size}x${size}.png`, SQUARE, size);
await png(
  'public/icons/ms-icon-310x150.png',
  svg(310, 150, [`<rect width="310" height="150" fill="${NAVY}"/>`, v(155, 76, 90)]),
  310,
  150,
);
for (const [name, symbol] of Object.entries(SHORTCUTS)) {
  const source = svg(96, 96, [`<rect width="96" height="96" rx="18" fill="${NAVY}"/>`, symbol]);
  await write(`public/icons/shortcut-${name}.svg`, source);
  await png(`public/icons/shortcut-${name}.png`, source, 96);
}
for (const [w, h] of [
  [640, 1136],
  [750, 1334],
  [1125, 2436],
  [1242, 2688],
  [1536, 2048],
  [1668, 2388],
  [2048, 2732],
]) {
  await png(`public/splash/apple-splash-${w}-${h}.png`, splash(w, h, DARK), w, h);
}
await png('public/splash/apple-splash-dark.png', splash(1125, 2436, DARK), 1125, 2436);
await png('public/splash/apple-splash-light.png', splash(1125, 2436, '#ffffff'), 1125, 2436);

// Wordmark: black letters for light pages, white for dark ones
await write('logo.svg', wordmark('#000'));
await write('public/logo.svg', wordmark('#000'));
await write('public/logo-dark.svg', wordmark('#fff'));
await png('logo-1024.png', SQUARE, 1024);

// Docs, plugins and apps
await write('docs/assets/logo.svg', ICON);
await write('docs/assets/favicon.svg', SMALL_ICON);
await write('plugins/free-crypto-news/assets/logo.svg', SQUARE);
await png('plugins/free-crypto-news/.claude-plugin/icon.png', SQUARE, 512);
await png('alfred/icon.png', ICON, 512);
await png('raycast/assets/extension-icon.png', ICON, 512);
await png('copilot-extension/media/icon.png', ICON, 128);
await png('mobile/assets/icon.png', SQUARE, 1024);
await png('mobile/assets/adaptive-icon.png', svg(1024, 1024, [v(512, 522, 440)]), 1024);
await png('mobile/assets/splash.png', splash(1284, 2778, DARK), 1284, 2778);
await png('mobile/assets/favicon.png', SMALL_ICON, 48);

console.log(`Wrote ${outputs.length} files:\n${outputs.map((path) => `  ${path}`).join('\n')}`);
