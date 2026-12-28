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
 * All JavaScript examples, one object per file.
 *
 *   const { news, market } = require('./examples/javascript');
 *   const { articles } = await news.getNews({ limit: 3 });
 */
module.exports = {
  news: require('./news'),
  ai: require('./ai'),
  market: require('./market'),
  trading: require('./trading'),
  defi: require('./defi'),
  macro: require('./macro'),
  blockchain: require('./blockchain'),
  social: require('./social'),
  regulatory: require('./regulatory'),
  analytics: require('./analytics'),
  portfolio: require('./portfolio'),
  feeds: require('./feeds'),
  streaming: require('./streaming'),
};
