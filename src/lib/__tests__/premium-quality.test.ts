// @vitest-environment node
/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Paid answers have to be worth their price. Each answer here also goes through
 * the real payment gate, because what counts is whether the caller is charged.
 * Only the network, the chains, the news feed, market data and Next's after(),
 * which works only inside a request, are replaced.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, type NextResponse } from 'next/server';
import type * as NextServer from 'next/server';
import type * as CryptoNews from '@/lib/crypto-news';
import type * as WhaleTransfers from '@/lib/whale-transfers';
import type { MiddlewareContext } from '@/middleware/types';

const WALLET = '0x1111111111111111111111111111111111111111';

const mocks = vi.hoisted(() => {
  process.env.X402_PAY_TO = '0x1111111111111111111111111111111111111111';
  return {
    internalFetch: vi.fn(),
    getCoinDetails: vi.fn(),
    getLatestNews: vi.fn(),
    getWhaleTransfers: vi.fn(),
  };
});

vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal<typeof NextServer>()), after: vi.fn() }));
// @x402/next cannot load under vitest (it imports the extensionless `next/server`).
vi.mock('@x402/next', () => ({ paymentProxy: vi.fn(), withX402: vi.fn() }));
vi.mock('@vercel/kv', () => ({ kv: {} }));
vi.mock('@/lib/internal-fetch',() => ({ internalFetch: mocks.internalFetch }));
vi.mock('@/lib/market-data', () => ({ getCoinDetails: mocks.getCoinDetails, getTopCoins: vi.fn() }));
vi.mock('@/lib/crypto-news', async (importOriginal) => ({
  ...(await importOriginal<typeof CryptoNews>()),
  getLatestNews: mocks.getLatestNews,
}));
vi.mock('@/lib/whale-transfers', async (importOriginal) => ({
  ...(await importOriginal<typeof WhaleTransfers>()),
  getWhaleTransfers: mocks.getWhaleTransfers,
}));

import { resetAIProviderCooldowns } from '@/lib/ai-provider';
import { aiCache, staleCache } from '@/lib/cache';
import { analyzeSentiment } from '@/lib/premium-ai';
import { getSmartMoney } from '@/lib/premium-whales';
import { getCharge } from '@/lib/x402/charges';
import { buildPaymentRequirement } from '@/lib/x402/payment-required';
import { x402Gate } from '@/middleware/x402';

const SMART_MONEY = '/api/premium/smart-money';
const SENTIMENT = '/api/premium/ai/sentiment';

const aiFetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const settled = vi.fn();
let nonce = 0;

beforeEach(() => {
  for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  aiFetch.mockReset().mockImplementation(async () => new Response('{"error":{"message":"quota"}}', { status: 429 }));
  settled.mockReset();
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/verify')) return Response.json({ isValid: true, payer: '0xpayer' });
    if (url.endsWith('/settle')) {
      settled();
      return Response.json({ success: true, transaction: '0xtx' });
    }
    return aiFetch(url, init);
  });
  mocks.getCoinDetails.mockReset().mockResolvedValue(coin('bitcoin', 'btc', 'Bitcoin'));
  mocks.getLatestNews.mockReset();
  mocks.getWhaleTransfers.mockReset();
  resetAIProviderCooldowns();
  aiCache.clear();
  staleCache.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Pays for `path` and returns the answer, with whether the payment was taken. */
async function buy(handler: (request: NextRequest) => Promise<NextResponse>, path: string) {
  const request = (headers?: Record<string, string>) => new NextRequest(`https://cryptocurrency.cv${path}`, { headers });
  mocks.internalFetch.mockImplementation(() => handler(request()));
  const price = getCharge('GET', request().nextUrl.pathname)!;
  const payment = Buffer.from(
    JSON.stringify({ x402Version: 2, accepted: buildPaymentRequirement(price, WALLET), payload: { nonce: nonce++ } }),
  ).toString('base64');
  const paid = request({ 'payment-signature': payment });
  const response = (await x402Gate({
    request: paid,
    requestId: 'r',
    startTime: Date.now(),
    pathname: paid.nextUrl.pathname,
    isApiRoute: true,
    clientIp: '203.0.113.9',
    apiKeyTier: null,
    apiKeyId: null,
    headers: {},
  } as unknown as MiddlewareContext)) as NextResponse;
  return { status: response.status, body: await response.json(), charged: settled.mock.calls.length > 0 };
}

// ---------------------------------------------------------------------------
// Smart money
// ---------------------------------------------------------------------------

describe('getSmartMoney', () => {
  const transfer = (from?: string, to?: string): WhaleTransfers.WhaleTransfer => ({
    chain: 'ethereum',
    symbol: 'ETH',
    hash: `0x${nonce++}`,
    amount: 1000,
    amountUsd: 2_000_000,
    from: { address: '0xaaaaaaaaaaaaaaaa', owner: from },
    to: { address: '0xbbbbbbbbbbbbbbbb', owner: to },
    timestamp: Date.now(),
  });
  const feed = (...transfers: WhaleTransfers.WhaleTransfer[]) =>
    mocks.getWhaleTransfers.mockResolvedValue({ transfers, coverage: {} });

  it('is degraded and free when no transfer involves an exchange', async () => {
    feed(transfer(), transfer());
    const { status, body, charged } = await buy(getSmartMoney, SMART_MONEY);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      degraded: true,
      meta: { degraded: true },
      dataQuality: { transactionsAnalyzed: 2, exchangeTransactions: 0 },
    });
    expect(body.reason).toMatch(/None of the 2 whale transfers .* known exchange wallet/);
    expect(body.dataQuality.reason).toBe(body.reason);
    expect(charged).toBe(false);
  });

  it('is degraded and free when there are no transfers at all', async () => {
    feed();
    const { body, charged } = await buy(getSmartMoney, `${SMART_MONEY}?token=eth`);
    expect(body).toMatchObject({ degraded: true, meta: { degraded: true } });
    expect(body.reason).toMatch(/^No ETH transfers of \$1M or more/);
    expect(charged).toBe(false);
  });

  it.each([
    ['inflow', transfer(undefined, 'Binance'), 'distribution'],
    ['outflow', transfer('Binance', undefined), 'accumulation'],
  ])('is charged for when there is an exchange %s', async (_what, exchangeTransfer, sentiment) => {
    feed(transfer(), exchangeTransfer);
    const { body, charged } = await buy(getSmartMoney, SMART_MONEY);
    expect(body).not.toHaveProperty('degraded');
    expect(body).not.toHaveProperty('reason');
    expect(body.meta).not.toHaveProperty('degraded');
    expect(body.signals.overallSentiment).toBe(sentiment);
    expect(charged).toBe(true);
  });

  it('is charged for when flows in and out cancel out, which is a finding', async () => {
    feed(transfer(undefined, 'Binance'), transfer('Kraken', undefined));
    const { body, charged } = await buy(getSmartMoney, SMART_MONEY);
    expect(body).not.toHaveProperty('degraded');
    expect(charged).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Sentiment
// ---------------------------------------------------------------------------

function coin(id: string, symbol: string, name: string) {
  return {
    id,
    symbol,
    name,
    market_data: {
      current_price: { usd: 48_500 },
      price_change_percentage_24h: -2,
      price_change_percentage_7d: -4,
      market_cap: { usd: 9e11 },
      total_volume: { usd: 3e10 },
    },
  };
}

const article = (title: string, description = ''): CryptoNews.NewsArticle => ({
  title,
  description,
  link: `https://www.coindesk.com/${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
  pubDate: new Date().toISOString(),
  source: 'CoinDesk',
  sourceKey: 'coindesk',
  category: 'general',
  timeAgo: '5m ago',
});

const feed = (...articles: CryptoNews.NewsArticle[]) =>
  mocks.getLatestNews.mockResolvedValue({ articles, totalCount: articles.length, sources: [], fetchedAt: '' });

const UNRELATED = [
  article('vLLM-Omni Adds MiniCPM-o 5.5 Support'),
  article('Solana rallies after Fidelity approval'),
  article('Bitcoin Cash jumps 10%'),
  article('Lenders ask whether rates have peaked', 'The post Lenders ask appeared first on Bitcoin Magazine.'),
];
const ABOUT_BITCOIN = [
  article('Bitcoin slips as liquidations hit leveraged traders'),
  article('Fund flows turn', 'BTC products lost $200M this week.'),
  article('Why is bitcoin falling?'),
];

/** Every provider answers with `content`; returns the prompts it was sent. */
function aiAnswers(content: unknown) {
  const prompts: string[] = [];
  aiFetch.mockImplementation(async (_url, init) => {
    prompts.push(String(init?.body));
    return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });
  });
  return prompts;
}

const verdict = (...sentiments: string[]) => ({
  score: -0.6,
  confidence: 0.8,
  reasoning: 'Liquidations and $200M of outflows weigh on the price.',
  articles: sentiments.map((sentiment, i) => ({ n: i + 1, sentiment })),
});

const titles = (body: { data: { articles: Array<{ title: string }> } }) => body.data.articles.map((a) => a.title);

describe('analyzeSentiment', () => {
  it('has the AI read only the articles about the coin, and is charged for', async () => {
    feed(UNRELATED[0], ABOUT_BITCOIN[0], UNRELATED[1], UNRELATED[2], ABOUT_BITCOIN[1], UNRELATED[3], ABOUT_BITCOIN[2]);
    const prompts = aiAnswers(verdict('negative', 'negative', 'neutral'));
    const { body, charged } = await buy(analyzeSentiment, `${SENTIMENT}?coin=bitcoin`);

    expect(titles(body)).toEqual(ABOUT_BITCOIN.map((a) => a.title));
    expect(prompts).toHaveLength(1);
    for (const { title } of ABOUT_BITCOIN) expect(prompts[0]).toContain(title);
    for (const { title } of UNRELATED) expect(prompts[0]).not.toContain(title);
    expect(body).toMatchObject({
      method: 'ai',
      data: {
        score: -0.6,
        label: 'bearish',
        overall: 'bearish',
        confidence: 0.8,
        reasoning: 'Liquidations and $200M of outflows weigh on the price.',
      },
    });
    expect(body).not.toHaveProperty('degraded');
    expect(charged).toBe(true);
  });

  it.each([
    ['near', 'near', 'NEAR Protocol', 'NEAR gains on AI roadmap', 'Bitcoin trades near $48,000'],
    ['optimism', 'op', 'Optimism', 'Optimism ships its upgrade', 'Traders voice optimism on rates'],
    ['ethereum', 'eth', 'Ethereum', 'Ether climbs 3%', 'Together, whether or not: a method'],
    ['ethereum', 'eth', 'Ethereum', 'ETH/BTC hits a low', 'Ethereum Classic miners leave'],
    ['ripple', 'xrp', 'XRP', 'Ripple wins in court', 'A ripple effect in bonds'],
    ['sonic-3', 's', 'Sonic', 'Traders pile into $S', 'U.S. lawmakers delay the bill'],
    ['polygon-ecosystem-token', 'pol', 'POL (ex-MATIC)', 'Polygon cuts fees', 'The pol who loves crypto'],
  ])('tells %s from ordinary words', async (id, symbol, name, about, notAbout) => {
    mocks.getCoinDetails.mockResolvedValue(coin(id, symbol, name));
    feed(article(notAbout), article(about));
    aiAnswers(verdict('positive'));
    const { body } = await buy(analyzeSentiment, `${SENTIMENT}?coin=${id}`);
    expect(titles(body)).toEqual([about]);
  });

  it('drops the articles the AI finds unrelated', async () => {
    feed(ABOUT_BITCOIN[0], article('Ten phones with a Bitcoin wallpaper'));
    aiAnswers(verdict('negative', 'unrelated'));
    const { body, charged } = await buy(analyzeSentiment, `${SENTIMENT}?coin=bitcoin`);
    expect(titles(body)).toEqual([ABOUT_BITCOIN[0].title]);
    expect(charged).toBe(true);
  });

  it('falls back to keywords for free when every AI provider fails', async () => {
    feed(UNRELATED[0], ...ABOUT_BITCOIN);
    const { status, body, charged } = await buy(analyzeSentiment, `${SENTIMENT}?coin=bitcoin`);
    expect(aiFetch).toHaveBeenCalled();
    expect(status).toBe(200);
    expect(body).toMatchObject({ degraded: true, method: 'keyword', degradedReason: 'ai_unavailable' });
    expect(titles(body)).toEqual(ABOUT_BITCOIN.map((a) => a.title));
    expect(body.data.articles[0].sentiment).toBe('negative');
    expect(body.data.confidence).toBeLessThanOrEqual(0.45);
    expect(charged).toBe(false);
  });

  it.each([
    ['no score', { ...verdict('negative'), score: undefined }],
    ['a score on another scale', { ...verdict('negative'), score: 65 }],
    ['no reasoning', { ...verdict('negative'), reasoning: ' ' }],
    ['no articles', { ...verdict(), articles: undefined }],
    ['nothing', null],
  ])('does not sell an AI answer with %s', async (_what, answer) => {
    feed(ABOUT_BITCOIN[0]);
    aiAnswers(answer);
    const { body, charged } = await buy(analyzeSentiment, `${SENTIMENT}?coin=bitcoin`);
    expect(body).toMatchObject({ degraded: true, method: 'keyword', degradedReason: 'ai_error' });
    expect(charged).toBe(false);
  });

  it('is free, and does not ask the AI, when no article is about the coin', async () => {
    feed(...UNRELATED);
    const { body, charged } = await buy(analyzeSentiment, `${SENTIMENT}?coin=bitcoin`);
    expect(body).toMatchObject({
      degraded: true,
      method: 'keyword',
      degradedReason: 'no_articles',
      data: { articles: [], confidence: 0 },
    });
    expect(aiFetch).not.toHaveBeenCalled();
    expect(charged).toBe(false);
  });

  it('is free when the AI finds none of the articles related', async () => {
    feed(article('Ten phones with a Bitcoin wallpaper'));
    aiAnswers(verdict('unrelated'));
    const { body, charged } = await buy(analyzeSentiment, `${SENTIMENT}?coin=bitcoin`);
    expect(body).toMatchObject({ degraded: true, degradedReason: 'no_articles', data: { articles: [] } });
    expect(charged).toBe(false);
  });
});
