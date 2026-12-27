/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Article cards use a "stretched link": the headline link's ::after overlay covers the
 * whole card (whose wrapper must be `relative`), so the card stays clickable without
 * wrapping the source, author and tag links in another <a>. Nested anchors are invalid
 * HTML; the browser splits them while parsing, so the server markup stops matching
 * React's and hydration fails (React error #418). Inner links sit above the overlay
 * with INNER_LINK_LAYER.
 */
export const STRETCHED_LINK = 'after:absolute after:inset-0 after:content-[""]';
export const INNER_LINK_LAYER = 'relative z-10';
