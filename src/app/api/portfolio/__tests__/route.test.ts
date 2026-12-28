/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { mockGetLatestNews } = vi.hoisted(() => ({ mockGetLatestNews: vi.fn() }));

vi.mock('@/lib/crypto-news', () => ({ getLatestNews: mockGetLatestNews }));

type Handler = (url: URL) => unknown;
type Provider = 'coingecko' | 'binance' | 'kraken' | 'coinpaprika' | 'dexscreener';

const HOSTS: Record<string, Provider> = {
  'api.coingecko.com': 'coingecko',
  'data-api.binance.vision': 'binance',
  'api.kraken.com': 'kraken',
  'api.coinpaprika.com': 'coinpaprika',
  'api.dexscreener.com': 'dexscreener',
};

const SPOOFED_BTC = '4rwrm53U2nF6qfw8DwUorsqjMmGyHqdFZUnFKVAbrZm4';
const EVM_TOKEN = '0x6982508145454Ce325dDbE47a25d4ec3d2311933';

let handlers: Partial<Record<Provider, Handler>>;
let calls: Record<Provider, URL[]>;

/** A provider with no handler answers 429, so nothing succeeds by accident. */
async function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input);
  const provider = HOSTS[url.hostname];
  if (!provider) throw new Error(`Unexpected request to ${url}`);
  calls[provider].push(url);
  expect(init?.signal).toBeInstanceOf(AbortSignal);
  const handler = handlers[provider];
  if (!handler) return new Response('rate limited', { status: 429 });
  return Response.json(await handler(url));
}

const never = () => new Promise<never>(() => {});

const binanceTickers =
  (prices: Record<string, string>, closeTime = Date.now()): Handler =>
  (url) =>
    (JSON.parse(url.searchParams.get('symbols') ?? '[]') as string[]).map((symbol) => ({
      symbol,
      lastPrice: prices[symbol] ?? '0',
      priceChangePercent: '1.5',
      quoteVolume: '1000000',
      closeTime,
    }));

function dexPair(overrides: Record<string, unknown> = {}) {
  return {
    chainId: 'ethereum',
    dexId: 'uniswap',
    pairAddress: '0xpair',
    baseToken: { address: EVM_TOKEN, name: 'Zed Token', symbol: 'ZED' },
    priceUsd: '0.5',
    priceChange: { h24: 2 },
    volume: { h24: 20_000 },
    liquidity: { usd: 100_000 },
    ...overrides,
  };
}

const spoofedBtcPair = dexPair({
  chainId: 'solana',
  dexId: 'raydium',
  baseToken: { address: SPOOFED_BTC, name: 'Bitcoin', symbol: 'BTC' },
  priceUsd: '63662.24',
  volume: { h24: 0.39 },
  liquidity: { usd: 6_360_685_850 },
});

const article = (title: string) => ({
  title,
  link: `https://news.example/${encodeURIComponent(title)}`,
  pubDate: '2026-12-27T00:00:00Z',
});

describe('GET /api/portfolio', () => {
  let GET: (request: NextRequest) => Promise<Response>;

  const get = async (query: string) => {
    const response = await GET(new NextRequest(`http://localhost/api/portfolio?${query}`));
    return { response, body: await response.json() };
  };

  beforeEach(async () => {
    handlers = {};
    calls = { coingecko: [], binance: [], kraken: [], coinpaprika: [], dexscreener: [] };
    mockGetLatestNews.mockReset().mockResolvedValue({ articles: [article('Bitcoin rallies')] });
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // The price and news caches are module state
    vi.resetModules();
    ({ GET } = await import('../route'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('canonical coins', () => {
    it('prices all of them with one CoinGecko request and never asks DexScreener', async () => {
      handlers.coingecko = () => ({
        bitcoin: { usd: 49_908, usd_24h_change: -1.2, usd_24h_vol: 8e9, usd_market_cap: 9.9e11 },
        ethereum: { usd: 1_580 },
        solana: { usd: 60 },
      });
      handlers.dexscreener = () => ({ pairs: [spoofedBtcPair] });

      const { response, body } = await get('coins=BTC,ETH,SOL&prices=true');

      expect(body.portfolio.map((c: { token: unknown }) => c.token)).toMatchObject([
        { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', priceUsd: 49_908, source: 'coingecko' },
        { id: 'ethereum', symbol: 'ETH', priceUsd: 1_580, source: 'coingecko' },
        { id: 'solana', symbol: 'SOL', priceUsd: 60, source: 'coingecko' },
      ]);
      expect(calls.coingecko).toHaveLength(1);
      expect(calls.coingecko[0].searchParams.get('ids')).toBe('bitcoin,ethereum,solana');
      expect(calls.binance).toHaveLength(0);
      expect(calls.dexscreener).toHaveLength(0);
      expect(response.headers.get('Cache-Control')).toBe(
        'public, s-maxage=60, stale-while-revalidate=120',
      );
    });

    it('falls back to one Binance request when CoinGecko answers 429', async () => {
      handlers.binance = binanceTickers({
        BTCUSDT: '49300.01',
        ETHUSDT: '1579.85',
        SOLUSDT: '59.93',
      });
      handlers.dexscreener = () => ({ pairs: [spoofedBtcPair] });

      const { body } = await get('coins=BTC,ETH,SOL&prices=true');

      const btc = body.portfolio[0].token;
      expect(btc).toMatchObject({ name: 'Bitcoin', priceUsd: 49_300.01, source: 'binance' });
      expect(btc.address).toBeUndefined();
      expect(btc.chain).toBeUndefined();
      expect(calls.binance).toHaveLength(1);
      expect(calls.dexscreener).toHaveLength(0);
    });

    it('ignores a halted Binance pair and asks the next provider only for that coin', async () => {
      handlers.binance = (url) => {
        const tickers = binanceTickers({ BTCUSDT: '49300', GRAMUSDT: '1.6' })(url) as Array<{
          symbol: string;
          closeTime: number;
        }>;
        const halted = tickers.find((t) => t.symbol === 'GRAMUSDT');
        if (halted) halted.closeTime = Date.now() - 13 * 24 * 60 * 60 * 1000;
        return tickers;
      };
      handlers.kraken = () => ({ result: { TONUSD: { c: ['0.71', '1'] } } });

      const { body } = await get('coins=BTC,TON');

      expect(body.portfolio[0].token).toMatchObject({ priceUsd: 49_300, source: 'binance' });
      expect(body.portfolio[1].token).toMatchObject({ priceUsd: 0.71, source: 'kraken' });
      expect(calls.kraken[0].searchParams.get('pair')).toBe('TONUSD');
    });

    it("reads Kraken's prefixed keys for older listings", async () => {
      handlers.kraken = () => ({
        result: { XXBTZUSD: { c: ['49281.1', '1'] }, USDTZUSD: { c: ['0.99926', '1'] } },
      });

      const { body } = await get('coins=BTC,USDT');

      expect(body.portfolio[0].token).toMatchObject({ priceUsd: 49_281.1, source: 'kraken' });
      expect(body.portfolio[1].token).toMatchObject({ priceUsd: 0.99926, source: 'kraken' });
    });

    it('uses CoinPaprika for coins no exchange lists', async () => {
      handlers.coinpaprika = () => ({ quotes: { USD: { price: 1_007, percent_change_24h: 0.6 } } });

      const { body } = await get('coins=MKR');

      expect(body.portfolio[0].token).toMatchObject({ priceUsd: 1_007, source: 'coinpaprika' });
      expect(calls.coinpaprika[0].pathname).toBe('/v1/tickers/mkr-maker');
    });

    it('returns Bitcoin without a price when every provider fails', async () => {
      handlers.dexscreener = () => ({ pairs: [spoofedBtcPair] });

      const { response, body } = await get('coins=BTC');

      expect(body.portfolio[0].token).toEqual({
        id: 'bitcoin',
        symbol: 'BTC',
        name: 'Bitcoin',
        priceUsd: null,
        priceUnavailable: true,
        source: 'canonical',
      });
      expect(calls.dexscreener).toHaveLength(0);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    });

    it('does not wait for a provider that hangs', async () => {
      handlers.coingecko = never;
      handlers.binance = binanceTickers({ BTCUSDT: '49300' });

      const started = performance.now();
      const { body } = await get('coins=BTC');

      expect(body.portfolio[0].token.source).toBe('binance');
      expect(performance.now() - started).toBeLessThan(1_500);
    });

    it.each([
      ['btc', 'bitcoin'],
      ['XBT', 'bitcoin'],
      ['$BTC', 'bitcoin'],
      ['Bitcoin Cash', 'bitcoin-cash'],
      ['avalanche-2', 'avalanche-2'],
      ['matic', 'polygon-ecosystem-token'],
      ['toncoin', 'the-open-network'],
    ])('recognises %s', async (query, id) => {
      const { body } = await get(`coins=${encodeURIComponent(query)}`);

      expect(body.portfolio[0].token.id).toBe(id);
      expect(calls.dexscreener).toHaveLength(0);
    });

    it('reuses a price for 60 seconds', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      handlers.coingecko = () => ({ bitcoin: { usd: 49_908 } });

      await get('coins=BTC');
      vi.advanceTimersByTime(59_000);
      const { body } = await get('coins=bitcoin');
      expect(body.portfolio[0].token.priceUsd).toBe(49_908);
      expect(calls.coingecko).toHaveLength(1);

      vi.advanceTimersByTime(2_000);
      await get('coins=BTC');
      expect(calls.coingecko).toHaveLength(2);
    });

    it('skips every price request when prices=false', async () => {
      const { body } = await get('coins=BTC&prices=false');

      expect(body.portfolio[0]).toMatchObject({ token: null, newsCount: 1 });
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe('long-tail tokens', () => {
    it.each([
      ['volume below $10k', { volume: { h24: 9_999 }, liquidity: { usd: 5_000_000 } }],
      ['liquidity below $50k', { volume: { h24: 500_000 }, liquidity: { usd: 49_999 } }],
      ['no volume or liquidity data', { volume: undefined, liquidity: undefined }],
      ['a different symbol', { baseToken: { address: '0x1', name: 'Zed', symbol: 'ZEDX' } }],
    ])('rejects a pair with %s', async (_reason, overrides) => {
      handlers.dexscreener = () => ({ pairs: [dexPair(overrides)] });

      const { body } = await get('coins=zed');

      expect(calls.dexscreener).toHaveLength(1);
      expect(body.portfolio[0].token).toBeNull();
    });

    it('picks the deepest eligible pair, volume breaking ties', async () => {
      handlers.dexscreener = () => ({
        pairs: [
          dexPair({ pairAddress: 'shallow' }),
          dexPair({ pairAddress: 'spoofed', liquidity: { usd: 9e9 }, volume: { h24: 0.39 } }),
          dexPair({ pairAddress: 'deep-quiet', liquidity: { usd: 300_000 } }),
          dexPair({ pairAddress: 'deep-busy', liquidity: { usd: 300_000 }, volume: { h24: 90_000 } }),
        ],
      });

      const { body } = await get('coins=ZED');

      expect(body.portfolio[0].token).toMatchObject({
        pairAddress: 'deep-busy',
        priceUsd: 0.5,
        source: 'dexscreener',
      });
    });

    it('accepts only an exact CoinGecko match as the fallback', async () => {
      handlers.coingecko = (url) =>
        url.pathname.endsWith('/search')
          ? { coins: [{ id: 'zedx', symbol: 'ZEDX', name: 'ZedX' }, { id: 'zed-run', symbol: 'ZED', name: 'Zed Run' }] }
          : { 'zed-run': { usd: 0.01 } };

      expect((await get('coins=zed')).body.portfolio[0].token).toMatchObject({
        name: 'Zed Run',
        priceUsd: 0.01,
        source: 'coingecko',
      });
      expect((await get('coins=ze')).body.portfolio[0].token).toBeNull();
    });
  });

  describe('contract addresses', () => {
    it('resolves an EVM address through /tokens/{address}, even in a thin market', async () => {
      handlers.dexscreener = () => ({
        pairs: [
          // The token is the quote side here, so this price belongs to another token
          dexPair({
            baseToken: { address: '0xother', name: 'Other', symbol: 'OTHER' },
            liquidity: { usd: 9e9 },
          }),
          dexPair({
            baseToken: { address: EVM_TOKEN.toLowerCase(), name: 'Pepe', symbol: 'PEPE' },
            volume: { h24: 5 },
          }),
        ],
      });

      const { body } = await get(`coins=${EVM_TOKEN}`);

      expect(calls.dexscreener[0].pathname).toBe(`/latest/dex/tokens/${EVM_TOKEN}`);
      expect(body.portfolio[0].token).toMatchObject({ symbol: 'PEPE', source: 'dexscreener' });
    });

    it('resolves a Solana mint and prefers a traded pair over a deeper dead one', async () => {
      const mint = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
      const baseToken = { address: mint, name: 'Bonk', symbol: 'Bonk' };
      handlers.dexscreener = () => ({
        pairs: [
          dexPair({ baseToken, pairAddress: 'dead', liquidity: { usd: 9e9 }, volume: { h24: 0 } }),
          dexPair({ baseToken, pairAddress: 'traded' }),
        ],
      });

      const { body } = await get(`coins=${mint}`);

      expect(calls.dexscreener[0].pathname).toBe(`/latest/dex/tokens/${mint}`);
      expect(body.portfolio[0].token.pairAddress).toBe('traded');
    });
  });

  describe('news', () => {
    const curatedFirst = (full: () => Promise<unknown>) =>
      mockGetLatestNews.mockImplementation(
        (_limit: number, _source?: string, options?: { homepageOnly?: boolean }) =>
          options?.homepageOnly
            ? Promise.resolve({ articles: [article('Bitcoin curated')] })
            : full(),
      );

    it('answers a cold start from the curated feeds while the full set loads', async () => {
      let finishFull = (_: unknown) => {};
      curatedFirst(() => new Promise((resolve) => (finishFull = resolve)));

      const cold = await get('coins=BTC&prices=false');
      expect(cold.body.newsStatus).toBe('partial');
      expect(cold.body.combinedFeed[0].title).toBe('Bitcoin curated');

      finishFull({ articles: [article('Bitcoin full')] });
      curatedFirst(async () => ({ articles: [article('Bitcoin full')] }));
      const warm = await get('coins=BTC&prices=false');
      expect(warm.body.newsStatus).toBe('fresh');
      expect(warm.body.combinedFeed[0].title).toBe('Bitcoin full');
    });

    it('serves the previous articles while a slow refresh runs', async () => {
      await get('coins=BTC&prices=false');

      mockGetLatestNews.mockImplementation(never);
      const started = performance.now();
      const { body } = await get('coins=BTC&prices=false');

      expect(performance.now() - started).toBeLessThan(1_500);
      expect(body.newsStatus).toBe('stale');
      expect(body.combinedFeed[0].title).toBe('Bitcoin rallies');
    });

    it('waits for the full set when the curated feeds are down', async () => {
      mockGetLatestNews.mockResolvedValueOnce({ articles: [] });

      const { body } = await get('coins=BTC&prices=false');

      expect(body.newsStatus).toBe('fresh');
      expect(body.combinedFeed).toHaveLength(1);
    });

    it('still returns prices when news fails, without letting it be cached', async () => {
      mockGetLatestNews.mockRejectedValue(new Error('feeds down'));
      handlers.coingecko = () => ({ bitcoin: { usd: 49_908 } });

      const { response, body } = await get('coins=BTC');

      expect(response.status).toBe(200);
      expect(body.newsStatus).toBe('unavailable');
      expect(body.portfolio[0].token.priceUsd).toBe(49_908);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    });
  });

  it('rejects a request without coins', async () => {
    expect((await get('limit=5')).response.status).toBe(400);
  });
});
