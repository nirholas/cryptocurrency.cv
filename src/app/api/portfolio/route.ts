/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

import { type NextRequest, NextResponse } from 'next/server';
import { getLatestNews, type NewsArticle } from '@/lib/crypto-news';
import { intParam } from '@/lib/query-params';

export const runtime = 'edge';

// DexScreener: contract addresses and long-tail DEX tokens only
const DEXSCREENER_API = 'https://api.dexscreener.com/latest/dex';

// Spot price providers for canonical coins, in fallback order
const COINGECKO_API = 'https://api.coingecko.com/api/v3';
// Binance's public market-data host. api.binance.com serves the same endpoint but
// answers 451 to US addresses, which is where production runs.
const BINANCE_API = 'https://data-api.binance.vision/api/v3';
const KRAKEN_API = 'https://api.kraken.com/0/public';
const COINPAPRIKA_API = 'https://api.coinpaprika.com/v1';

const PRICE_TIMEOUT_MS = 2_500;
const FETCH_TIMEOUT_MS = 3_000;
// A provider that has not answered by now is overtaken by the next one instead of
// holding the response for its full timeout.
const PROVIDER_HEDGE_MS = 600;
const PRICE_CACHE_TTL_MS = 60_000;
// Halted Binance pairs keep returning their last trade forever; ignore those.
const MAX_TICKER_AGE_MS = 60 * 60 * 1000;

// getLatestNews() rebuilds a 300-feed aggregate whenever its 90 s cache lapses, which
// takes seconds. The budget only has to cover a cache hit: past it, the previous articles
// are served while the rebuild finishes, so waiting longer just delays every request.
const NEWS_BUDGET_MS = 100;
const NEWS_MAX_STALE_MS = 60 * 60 * 1000;

// Anything thinner is trivially spoofed, so a symbol search must not return it.
const MIN_LIQUIDITY_USD = 50_000;
const MIN_VOLUME_24H_USD = 10_000;

interface CanonicalCoin {
  /** CoinGecko ID */
  id: string;
  symbol: string;
  name: string;
  paprikaId: string;
  /** Absent when Binance has no live USDT pair: one unknown symbol fails the whole batch. */
  binanceSymbol?: string;
  /** Absent when Kraken has no USD pair, for the same reason. */
  krakenPair?: string;
  /** Extra lookup keys besides id, symbol and name. */
  aliases?: string[];
}

// Coins whose ticker always means this asset. These never resolve through DexScreener,
// where anyone can deploy a token called BTC.
const CANONICAL_COINS: CanonicalCoin[] = [
  { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', paprikaId: 'btc-bitcoin', binanceSymbol: 'BTCUSDT', krakenPair: 'XBTUSD', aliases: ['xbt'] },
  { id: 'ethereum', symbol: 'ETH', name: 'Ethereum', paprikaId: 'eth-ethereum', binanceSymbol: 'ETHUSDT', krakenPair: 'ETHUSD', aliases: ['ether'] },
  { id: 'tether', symbol: 'USDT', name: 'Tether', paprikaId: 'usdt-tether', krakenPair: 'USDTUSD' },
  { id: 'usd-coin', symbol: 'USDC', name: 'USDC', paprikaId: 'usdc-usd-coin', binanceSymbol: 'USDCUSDT', krakenPair: 'USDCUSD' },
  { id: 'binancecoin', symbol: 'BNB', name: 'BNB', paprikaId: 'bnb-binance-coin', binanceSymbol: 'BNBUSDT', krakenPair: 'BNBUSD', aliases: ['binance-coin'] },
  { id: 'ripple', symbol: 'XRP', name: 'XRP', paprikaId: 'xrp-xrp', binanceSymbol: 'XRPUSDT', krakenPair: 'XRPUSD' },
  { id: 'solana', symbol: 'SOL', name: 'Solana', paprikaId: 'sol-solana', binanceSymbol: 'SOLUSDT', krakenPair: 'SOLUSD' },
  { id: 'tron', symbol: 'TRX', name: 'TRON', paprikaId: 'trx-tron', binanceSymbol: 'TRXUSDT', krakenPair: 'TRXUSD' },
  { id: 'dogecoin', symbol: 'DOGE', name: 'Dogecoin', paprikaId: 'doge-dogecoin', binanceSymbol: 'DOGEUSDT', krakenPair: 'XDGUSD', aliases: ['xdg'] },
  { id: 'cardano', symbol: 'ADA', name: 'Cardano', paprikaId: 'ada-cardano', binanceSymbol: 'ADAUSDT', krakenPair: 'ADAUSD' },
  { id: 'hyperliquid', symbol: 'HYPE', name: 'Hyperliquid', paprikaId: 'hype-hyperliquid', binanceSymbol: 'HYPEUSDT', krakenPair: 'HYPEUSD' },
  { id: 'avalanche-2', symbol: 'AVAX', name: 'Avalanche', paprikaId: 'avax-avalanche', binanceSymbol: 'AVAXUSDT', krakenPair: 'AVAXUSD' },
  { id: 'chainlink', symbol: 'LINK', name: 'Chainlink', paprikaId: 'link-chainlink', binanceSymbol: 'LINKUSDT', krakenPair: 'LINKUSD' },
  { id: 'polkadot', symbol: 'DOT', name: 'Polkadot', paprikaId: 'dot-polkadot', binanceSymbol: 'DOTUSDT', krakenPair: 'DOTUSD' },
  { id: 'the-open-network', symbol: 'TON', name: 'Toncoin', paprikaId: 'toncoin-the-open-network', binanceSymbol: 'GRAMUSDT', krakenPair: 'TONUSD', aliases: ['gram'] },
  { id: 'shiba-inu', symbol: 'SHIB', name: 'Shiba Inu', paprikaId: 'shib-shiba-inu', binanceSymbol: 'SHIBUSDT', krakenPair: 'SHIBUSD' },
  { id: 'litecoin', symbol: 'LTC', name: 'Litecoin', paprikaId: 'ltc-litecoin', binanceSymbol: 'LTCUSDT', krakenPair: 'LTCUSD' },
  { id: 'bitcoin-cash', symbol: 'BCH', name: 'Bitcoin Cash', paprikaId: 'bch-bitcoin-cash', binanceSymbol: 'BCHUSDT', krakenPair: 'BCHUSD' },
  { id: 'stellar', symbol: 'XLM', name: 'Stellar', paprikaId: 'xlm-stellar', binanceSymbol: 'XLMUSDT', krakenPair: 'XLMUSD' },
  { id: 'hedera-hashgraph', symbol: 'HBAR', name: 'Hedera', paprikaId: 'hbar-hedera-hashgraph', binanceSymbol: 'HBARUSDT', krakenPair: 'HBARUSD' },
  { id: 'sui', symbol: 'SUI', name: 'Sui', paprikaId: 'sui-sui', binanceSymbol: 'SUIUSDT', krakenPair: 'SUIUSD' },
  { id: 'near', symbol: 'NEAR', name: 'NEAR Protocol', paprikaId: 'near-near-protocol', binanceSymbol: 'NEARUSDT', krakenPair: 'NEARUSD' },
  { id: 'uniswap', symbol: 'UNI', name: 'Uniswap', paprikaId: 'uni-uniswap', binanceSymbol: 'UNIUSDT', krakenPair: 'UNIUSD' },
  { id: 'aptos', symbol: 'APT', name: 'Aptos', paprikaId: 'apt-aptos', binanceSymbol: 'APTUSDT', krakenPair: 'APTUSD' },
  { id: 'arbitrum', symbol: 'ARB', name: 'Arbitrum', paprikaId: 'arb-arbitrum', binanceSymbol: 'ARBUSDT', krakenPair: 'ARBUSD' },
  { id: 'optimism', symbol: 'OP', name: 'Optimism', paprikaId: 'op-optimism', binanceSymbol: 'OPUSDT', krakenPair: 'OPUSD' },
  { id: 'internet-computer', symbol: 'ICP', name: 'Internet Computer', paprikaId: 'icp-internet-computer', binanceSymbol: 'ICPUSDT', krakenPair: 'ICPUSD' },
  { id: 'filecoin', symbol: 'FIL', name: 'Filecoin', paprikaId: 'fil-filecoin', binanceSymbol: 'FILUSDT', krakenPair: 'FILUSD' },
  { id: 'cosmos', symbol: 'ATOM', name: 'Cosmos Hub', paprikaId: 'atom-cosmos', binanceSymbol: 'ATOMUSDT', krakenPair: 'ATOMUSD' },
  { id: 'vechain', symbol: 'VET', name: 'VeChain', paprikaId: 'vet-vechain', binanceSymbol: 'VETUSDT', krakenPair: 'VETUSD' },
  { id: 'injective-protocol', symbol: 'INJ', name: 'Injective', paprikaId: 'inj-injective-protocol', binanceSymbol: 'INJUSDT', krakenPair: 'INJUSD' },
  { id: 'sei-network', symbol: 'SEI', name: 'Sei', paprikaId: 'sei-sei', binanceSymbol: 'SEIUSDT', krakenPair: 'SEIUSD' },
  { id: 'celestia', symbol: 'TIA', name: 'Celestia', paprikaId: 'tia-celestia', binanceSymbol: 'TIAUSDT', krakenPair: 'TIAUSD' },
  { id: 'aave', symbol: 'AAVE', name: 'Aave', paprikaId: 'aave-new', binanceSymbol: 'AAVEUSDT', krakenPair: 'AAVEUSD' },
  { id: 'maker', symbol: 'MKR', name: 'Maker', paprikaId: 'mkr-maker' },
  { id: 'sky', symbol: 'SKY', name: 'Sky', paprikaId: 'sky-sky', binanceSymbol: 'SKYUSDT', krakenPair: 'SKYUSD' },
  { id: 'lido-dao', symbol: 'LDO', name: 'Lido DAO', paprikaId: 'ldo-lido-dao', binanceSymbol: 'LDOUSDT', krakenPair: 'LDOUSD', aliases: ['lido'] },
  { id: 'pepe', symbol: 'PEPE', name: 'Pepe', paprikaId: 'pepe-pepe', binanceSymbol: 'PEPEUSDT', krakenPair: 'PEPEUSD' },
  { id: 'dogwifcoin', symbol: 'WIF', name: 'dogwifhat', paprikaId: 'wif-dogwifcoin', binanceSymbol: 'WIFUSDT', krakenPair: 'WIFUSD' },
  { id: 'bonk', symbol: 'BONK', name: 'Bonk', paprikaId: 'bonk-bonk', binanceSymbol: 'BONKUSDT', krakenPair: 'BONKUSD' },
  { id: 'render-token', symbol: 'RENDER', name: 'Render', paprikaId: 'rndr-render-token', binanceSymbol: 'RENDERUSDT', krakenPair: 'RENDERUSD', aliases: ['rndr'] },
  { id: 'fetch-ai', symbol: 'FET', name: 'Artificial Superintelligence Alliance', paprikaId: 'fetch-ai', binanceSymbol: 'FETUSDT', krakenPair: 'FETUSD', aliases: ['asi'] },
  { id: 'bittensor', symbol: 'TAO', name: 'Bittensor', paprikaId: 'tao-bittensor', binanceSymbol: 'TAOUSDT', krakenPair: 'TAOUSD' },
  { id: 'ethena', symbol: 'ENA', name: 'Ethena', paprikaId: 'ena-ethena', binanceSymbol: 'ENAUSDT', krakenPair: 'ENAUSD' },
  { id: 'ondo-finance', symbol: 'ONDO', name: 'Ondo', paprikaId: 'ondo-ondo', binanceSymbol: 'ONDOUSDT', krakenPair: 'ONDOUSD' },
  { id: 'pendle', symbol: 'PENDLE', name: 'Pendle', paprikaId: 'pendle-pendle', binanceSymbol: 'PENDLEUSDT', krakenPair: 'PENDLEUSD' },
  { id: 'blockstack', symbol: 'STX', name: 'Stacks', paprikaId: 'stx-stacks', binanceSymbol: 'STXUSDT', krakenPair: 'STXUSD' },
  { id: 'kaspa', symbol: 'KAS', name: 'Kaspa', paprikaId: 'kas-kaspa', krakenPair: 'KASUSD' },
  { id: 'okb', symbol: 'OKB', name: 'OKB', paprikaId: 'okb-okb', krakenPair: 'OKBUSD' },
  { id: 'crypto-com-chain', symbol: 'CRO', name: 'Cronos', paprikaId: 'cro-cryptocom-chain', krakenPair: 'CROUSD' },
  { id: 'mantle', symbol: 'MNT', name: 'Mantle', paprikaId: 'mnt-mantle', krakenPair: 'MNTUSD' },
  { id: 'polygon-ecosystem-token', symbol: 'POL', name: 'POL (ex-MATIC)', paprikaId: 'pol-polygon-ecosystem-token', binanceSymbol: 'POLUSDT', krakenPair: 'POLUSD', aliases: ['matic', 'polygon', 'matic-network'] },
  { id: 'ethereum-classic', symbol: 'ETC', name: 'Ethereum Classic', paprikaId: 'etc-ethereum-classic', binanceSymbol: 'ETCUSDT', krakenPair: 'ETCUSD' },
  { id: 'monero', symbol: 'XMR', name: 'Monero', paprikaId: 'xmr-monero', krakenPair: 'XMRUSD' },
  { id: 'zcash', symbol: 'ZEC', name: 'Zcash', paprikaId: 'zec-zcash', binanceSymbol: 'ZECUSDT', krakenPair: 'ZECUSD' },
  { id: 'dai', symbol: 'DAI', name: 'Dai', paprikaId: 'dai-dai', krakenPair: 'DAIUSD' },
  { id: 'usds', symbol: 'USDS', name: 'USDS', paprikaId: 'usds-usds', binanceSymbol: 'USDSUSDT', krakenPair: 'USDSUSD' },
  { id: 'ethena-usde', symbol: 'USDE', name: 'Ethena USDe', paprikaId: 'usde-ethena-usde', binanceSymbol: 'USDEUSDT', krakenPair: 'USDEUSD' },
  { id: 'paypal-usd', symbol: 'PYUSD', name: 'PayPal USD', paprikaId: 'pyusd-paypal-usd', krakenPair: 'PYUSDUSD' },
  { id: 'usd1-wlfi', symbol: 'USD1', name: 'USD1', paprikaId: 'usd1-usd1', binanceSymbol: 'USD1USDT', krakenPair: 'USD1USD' },
  { id: 'ripple-usd', symbol: 'RLUSD', name: 'Ripple USD', paprikaId: 'rlusd-ripple-usd', binanceSymbol: 'RLUSDUSDT', krakenPair: 'RLUSDUSD' },
  { id: 'tether-gold', symbol: 'XAUT', name: 'Tether Gold', paprikaId: 'xaut-tether-gold', binanceSymbol: 'XAUTUSDT', krakenPair: 'XAUTUSD' },
  { id: 'pax-gold', symbol: 'PAXG', name: 'PAX Gold', paprikaId: 'paxg-pax-gold', binanceSymbol: 'PAXGUSDT', krakenPair: 'PAXGUSD' },
  { id: 'leo-token', symbol: 'LEO', name: 'LEO Token', paprikaId: 'leo-leo-token' },
  { id: 'bitget-token', symbol: 'BGB', name: 'Bitget Token', paprikaId: 'bgb-bitget-token', krakenPair: 'BGBUSD' },
  { id: 'quant-network', symbol: 'QNT', name: 'Quant', paprikaId: 'qnt-quant', binanceSymbol: 'QNTUSDT', krakenPair: 'QNTUSD' },
  { id: 'algorand', symbol: 'ALGO', name: 'Algorand', paprikaId: 'algo-algorand', binanceSymbol: 'ALGOUSDT', krakenPair: 'ALGOUSD' },
  { id: 'worldcoin-wld', symbol: 'WLD', name: 'Worldcoin', paprikaId: 'wld-worldcoin', binanceSymbol: 'WLDUSDT', krakenPair: 'WLDUSD' },
  { id: 'jupiter-exchange-solana', symbol: 'JUP', name: 'Jupiter', paprikaId: 'jup-jupiter-exchange-token', binanceSymbol: 'JUPUSDT', krakenPair: 'JUPUSD' },
  { id: 'morpho', symbol: 'MORPHO', name: 'Morpho', paprikaId: 'morpho-morpho', binanceSymbol: 'MORPHOUSDT', krakenPair: 'MORPHOUSD' },
  { id: 'aster-2', symbol: 'ASTER', name: 'Aster', paprikaId: 'aster-aster', binanceSymbol: 'ASTERUSDT', krakenPair: 'ASTERUSD' },
  { id: 'pump-fun', symbol: 'PUMP', name: 'Pump.fun', paprikaId: 'pump-pumpfun', binanceSymbol: 'PUMPUSDT', krakenPair: 'PUMPUSD', aliases: ['pumpfun'] },
  { id: 'pancakeswap-token', symbol: 'CAKE', name: 'PancakeSwap', paprikaId: 'cake-pancakeswap', binanceSymbol: 'CAKEUSDT', krakenPair: 'CAKEUSD' },
  { id: 'starknet', symbol: 'STRK', name: 'Starknet', paprikaId: 'strk-starknet', binanceSymbol: 'STRKUSDT', krakenPair: 'STRKUSD' },
  { id: 'official-trump', symbol: 'TRUMP', name: 'Official Trump', paprikaId: 'trump-official-trump', binanceSymbol: 'TRUMPUSDT', krakenPair: 'TRUMPUSD' },
  { id: 'wrapped-bitcoin', symbol: 'WBTC', name: 'Wrapped Bitcoin', paprikaId: 'wbtc-wrapped-bitcoin', binanceSymbol: 'WBTCUSDT', krakenPair: 'WBTCUSD' },
  { id: 'weth', symbol: 'WETH', name: 'WETH', paprikaId: 'weth-weth' },
  { id: 'staked-ether', symbol: 'STETH', name: 'Lido Staked Ether', paprikaId: 'steth-lido-staked-ether' },
];

const normalizeCoinKey = (value: string): string =>
  value.trim().toLowerCase().replace(/^\$/, '').replace(/[\s_]+/g, '-');

const CANONICAL_INDEX = new Map<string, CanonicalCoin>(
  CANONICAL_COINS.flatMap((coin) =>
    [coin.id, coin.symbol, coin.name, ...(coin.aliases ?? [])].map(
      (key): [string, CanonicalCoin] => [normalizeCoinKey(key), coin],
    ),
  ),
);

// Common aliases for news matching (expand search terms)
const COIN_ALIASES: Record<string, string[]> = {
  bitcoin: ['btc', 'bitcoin', 'xbt', 'sats'],
  ethereum: ['eth', 'ethereum', 'ether'],
  solana: ['sol', 'solana'],
  bnb: ['bnb', 'binance'],
  xrp: ['xrp', 'ripple'],
  dogecoin: ['doge', 'dogecoin'],
  cardano: ['ada', 'cardano'],
};

interface TokenInfo {
  /** CoinGecko ID, set for canonical coins */
  id?: string;
  symbol: string;
  name: string;
  address?: string;
  chain?: string;
  /** null when every price provider failed; see priceUnavailable */
  priceUsd?: number | null;
  priceUnavailable?: true;
  priceChange24h?: number;
  volume24h?: number;
  liquidity?: number;
  marketCap?: number;
  fdv?: number;
  pairAddress?: string;
  dexId?: string;
  url?: string;
  source: 'dexscreener' | 'coingecko' | 'binance' | 'kraken' | 'coinpaprika' | 'canonical';
}

interface PortfolioCoin {
  query: string;
  token: TokenInfo | null;
  newsCount: number;
  articles: NewsArticle[];
}

// Sanitize user-provided token query before using it in external requests
function sanitizeSearchQuery(rawQuery: string): { value: string; isAddress: boolean } | null {
  const query = rawQuery.trim().replace(/^\$/, '');

  // Reject empty or unreasonably long queries early to limit impact of tainted input
  if (!query || query.length > 100) {
    return null;
  }

  // Detect contract addresses: EVM (0x + 40 hex chars) or base58 (Solana mint)
  if (/^0x[0-9a-fA-F]{40}$/.test(query) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(query)) {
    return { value: query, isAddress: true };
  }

  // For non-address searches, only allow expected token name/symbol characters.
  // This prevents unexpected path/query manipulation in downstream requests.
  const safePattern = /^[a-zA-Z0-9 _-]+$/;
  if (!safePattern.test(query)) {
    return null;
  }

  const normalized = query.toLowerCase().trim();

  // Require at least 2 characters after normalization to avoid meaningless lookups.
  if (normalized.length < 2) {
    return null;
  }

  return { value: normalized, isAddress: false };
}

function findCanonicalCoin(query: string): CanonicalCoin | null {
  return CANONICAL_INDEX.get(normalizeCoinKey(query)) ?? null;
}

async function fetchJson<T>(
  url: string,
  timeout: number | AbortSignal,
  headers: Record<string, string> = {},
): Promise<T> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', ...headers },
    signal: typeof timeout === 'number' ? AbortSignal.timeout(timeout) : timeout,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as T;
}

/** Finite positive number from a provider field, or undefined. */
function positive(value: unknown): number | undefined {
  const parsed = typeof value === 'string' ? Number.parseFloat(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/** Finite number from a provider field, or undefined. Zero and negatives are valid. */
function finite(value: unknown): number | undefined {
  const parsed = typeof value === 'string' ? Number.parseFloat(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : undefined;
}

// ── Canonical coins: spot price providers ──────────────────────────────────

type SpotPrice = Pick<TokenInfo, 'priceChange24h' | 'volume24h' | 'marketCap' | 'source'> & {
  priceUsd: number;
};
type SpotPrices = Map<string, SpotPrice>;

async function fetchCoinGeckoPrices(coins: CanonicalCoin[]): Promise<SpotPrices> {
  const ids = coins.map((coin) => coin.id).join(',');
  const apiKey = process.env.COINGECKO_API_KEY;
  const data = await fetchJson<Record<string, Record<string, number | null> | undefined>>(
    `${COINGECKO_API}/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true&include_market_cap=true`,
    PRICE_TIMEOUT_MS,
    apiKey ? { 'x-cg-demo-api-key': apiKey } : {},
  );

  const prices: SpotPrices = new Map();
  for (const coin of coins) {
    const quote = data[coin.id];
    const priceUsd = positive(quote?.usd);
    if (!priceUsd) continue;
    prices.set(coin.id, {
      priceUsd,
      priceChange24h: finite(quote?.usd_24h_change),
      volume24h: positive(quote?.usd_24h_vol),
      marketCap: positive(quote?.usd_market_cap),
      source: 'coingecko',
    });
  }
  return prices;
}

interface BinanceTicker {
  symbol: string;
  lastPrice?: string;
  priceChangePercent?: string;
  quoteVolume?: string;
  closeTime?: number;
}

/** volume24h here is Binance's own turnover, not the whole market's. */
async function fetchBinancePrices(coins: CanonicalCoin[]): Promise<SpotPrices> {
  const prices: SpotPrices = new Map();
  const listed = coins.filter((coin) => coin.binanceSymbol);
  if (listed.length === 0) return prices;

  const symbols = JSON.stringify(listed.map((coin) => coin.binanceSymbol));
  const tickers = await fetchJson<BinanceTicker[]>(
    `${BINANCE_API}/ticker/24hr?symbols=${encodeURIComponent(symbols)}`,
    PRICE_TIMEOUT_MS,
  );

  const bySymbol = new Map(tickers.map((ticker) => [ticker.symbol, ticker]));
  for (const coin of listed) {
    const ticker = bySymbol.get(coin.binanceSymbol as string);
    const priceUsd = positive(ticker?.lastPrice);
    if (!ticker || !priceUsd) continue;
    if (ticker.closeTime && Date.now() - ticker.closeTime > MAX_TICKER_AGE_MS) continue;
    prices.set(coin.id, {
      priceUsd,
      priceChange24h: finite(ticker.priceChangePercent),
      volume24h: positive(ticker.quoteVolume),
      source: 'binance',
    });
  }
  return prices;
}

interface KrakenTicker {
  /** Last trade: [price, lot volume] */
  c?: string[];
}

/** Kraken only reports the change since 00:00 UTC, so there is no 24h change here. */
async function fetchKrakenPrices(coins: CanonicalCoin[]): Promise<SpotPrices> {
  const prices: SpotPrices = new Map();
  const listed = coins.filter((coin) => coin.krakenPair);
  if (listed.length === 0) return prices;

  const pairs = listed.map((coin) => coin.krakenPair).join(',');
  const data = await fetchJson<{ result?: Record<string, KrakenTicker | undefined> }>(
    `${KRAKEN_API}/Ticker?pair=${encodeURIComponent(pairs)}`,
    PRICE_TIMEOUT_MS,
  );

  for (const coin of listed) {
    // Older listings answer under a prefixed key: XBTUSD -> XXBTZUSD, USDTUSD -> USDTZUSD
    const pair = coin.krakenPair as string;
    const base = pair.slice(0, -'USD'.length);
    const ticker =
      data.result?.[pair] ?? data.result?.[`X${base}ZUSD`] ?? data.result?.[`${base}ZUSD`];
    const priceUsd = positive(ticker?.c?.[0]);
    if (priceUsd) prices.set(coin.id, { priceUsd, source: 'kraken' });
  }
  return prices;
}

interface PaprikaTicker {
  quotes?: {
    USD?: {
      price?: number;
      volume_24h?: number;
      market_cap?: number;
      percent_change_24h?: number;
    };
  };
}

/** One request per coin, hence last: it covers coins no exchange batch could price. */
async function fetchCoinPaprikaPrices(coins: CanonicalCoin[]): Promise<SpotPrices> {
  const prices: SpotPrices = new Map();
  await Promise.allSettled(
    coins.map(async (coin) => {
      const ticker = await fetchJson<PaprikaTicker>(
        `${COINPAPRIKA_API}/tickers/${coin.paprikaId}`,
        PRICE_TIMEOUT_MS,
      );
      const usd = ticker.quotes?.USD;
      const priceUsd = positive(usd?.price);
      if (!priceUsd) return;
      prices.set(coin.id, {
        priceUsd,
        priceChange24h: finite(usd?.percent_change_24h),
        volume24h: positive(usd?.volume_24h),
        marketCap: positive(usd?.market_cap),
        source: 'coinpaprika',
      });
    }),
  );
  return prices;
}

const PRICE_PROVIDERS = [
  { name: 'CoinGecko', load: fetchCoinGeckoPrices },
  { name: 'Binance', load: fetchBinancePrices },
  { name: 'Kraken', load: fetchKrakenPrices },
  { name: 'CoinPaprika', load: fetchCoinPaprikaPrices },
];

/**
 * Price `coins` from the first provider that can, asking each later provider only for
 * what is still missing. A provider starts once the one before it has settled or has
 * been silent for PROVIDER_HEDGE_MS, and this resolves as soon as every coin is priced.
 */
async function fetchSpotPrices(coins: CanonicalCoin[]): Promise<SpotPrices> {
  const found: SpotPrices = new Map();
  if (coins.length === 0) return found;

  let markComplete = () => {};
  const complete = new Promise<void>((resolve) => {
    markComplete = resolve;
  });

  const runChain = async (): Promise<void> => {
    const running: Promise<void>[] = [];
    for (const provider of PRICE_PROVIDERS) {
      const missing = coins.filter((coin) => !found.has(coin.id));
      if (missing.length === 0) return;

      const attempt = provider.load(missing).then(
        (prices) => {
          for (const [id, price] of prices) {
            if (!found.has(id)) found.set(id, price);
          }
          if (coins.every((coin) => found.has(coin.id))) markComplete();
        },
        (error: unknown) => {
          console.warn(
            `[portfolio] ${provider.name} prices failed:`,
            error instanceof Error ? error.message : error,
          );
        },
      );
      running.push(attempt);
      await settleWithin(attempt, PROVIDER_HEDGE_MS);
    }
    await Promise.all(running);
  };

  await Promise.race([complete, runChain()]);
  return found;
}

/** The value of `promise`, or undefined if it takes longer than `ms`. */
async function settleWithin<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  const result = await Promise.race([promise, timeout]);
  clearTimeout(timer);
  return result;
}

const priceCache = new Map<string, { price: SpotPrice; expiresAt: number }>();

/** Token info for canonical coins, by coin ID. Always has an entry for every coin. */
async function resolveCanonicalTokens(coins: CanonicalCoin[]): Promise<Map<string, TokenInfo>> {
  const unique = [...new Map(coins.map((coin) => [coin.id, coin])).values()];
  const now = Date.now();
  const cached = (coin: CanonicalCoin): SpotPrice | undefined => {
    const entry = priceCache.get(coin.id);
    return entry && entry.expiresAt > now ? entry.price : undefined;
  };

  const fetched = await fetchSpotPrices(unique.filter((coin) => !cached(coin)));
  for (const [id, price] of fetched) {
    priceCache.set(id, { price, expiresAt: Date.now() + PRICE_CACHE_TTL_MS });
  }

  return new Map(
    unique.map((coin): [string, TokenInfo] => {
      const identity = { id: coin.id, symbol: coin.symbol, name: coin.name };
      const price = fetched.get(coin.id) ?? cached(coin);
      return [
        coin.id,
        price
          ? { ...identity, ...price }
          : { ...identity, priceUsd: null, priceUnavailable: true, source: 'canonical' },
      ];
    }),
  );
}

// ── Contract addresses and long-tail tokens ────────────────────────────────

interface DexPair {
  chainId?: string;
  dexId?: string;
  url?: string;
  pairAddress?: string;
  baseToken?: { address?: string; name?: string; symbol?: string };
  priceUsd?: string;
  priceChange?: { h24?: number };
  volume?: { h24?: number };
  liquidity?: { usd?: number };
  marketCap?: number;
  fdv?: number;
}

const pairLiquidity = (pair: DexPair): number => pair.liquidity?.usd ?? 0;
const pairVolume = (pair: DexPair): number => pair.volume?.h24 ?? 0;

const meetsMarketFloor = (pair: DexPair): boolean =>
  pairLiquidity(pair) >= MIN_LIQUIDITY_USD && pairVolume(pair) >= MIN_VOLUME_24H_USD;

/** Deepest pair, 24h volume breaking ties. */
function deepestPair(pairs: DexPair[]): DexPair | undefined {
  return [...pairs].sort(
    (a, b) => pairLiquidity(b) - pairLiquidity(a) || pairVolume(b) - pairVolume(a),
  )[0];
}

/**
 * Look a token up on DexScreener. An address is unambiguous, so any pair will do,
 * though a healthy market is preferred. A symbol is not: it must match exactly and
 * the pair must clear the liquidity and volume floor, otherwise there is no result.
 */
async function searchDexScreener(sanitized: {
  value: string;
  isAddress: boolean;
}): Promise<TokenInfo | null> {
  const { value, isAddress } = sanitized;
  try {
    const data = await fetchJson<{ pairs?: DexPair[] | null }>(
      isAddress
        ? `${DEXSCREENER_API}/tokens/${value}`
        : `${DEXSCREENER_API}/search?q=${encodeURIComponent(value)}`,
      FETCH_TIMEOUT_MS,
    );
    const pairs = data.pairs ?? [];

    let bestPair: DexPair | undefined;
    if (isAddress) {
      // The token can also be the quote side of a pair, whose priceUsd is the other
      // token's price. Base58 is case-sensitive, hex is not.
      const normalize = (address = '') =>
        address.startsWith('0x') ? address.toLowerCase() : address;
      const own = pairs.filter(
        (pair) => normalize(pair.baseToken?.address) === normalize(value),
      );
      bestPair = deepestPair(own.filter(meetsMarketFloor)) ?? deepestPair(own);
    } else {
      bestPair = deepestPair(
        pairs.filter(
          (pair) =>
            pair.baseToken?.symbol?.toLowerCase() === value.toLowerCase() &&
            meetsMarketFloor(pair),
        ),
      );
    }
    if (!bestPair) return null;

    return {
      symbol: bestPair.baseToken?.symbol || value.toUpperCase(),
      name: bestPair.baseToken?.name || value,
      address: bestPair.baseToken?.address,
      chain: bestPair.chainId,
      priceUsd: positive(bestPair.priceUsd),
      priceChange24h: finite(bestPair.priceChange?.h24),
      volume24h: positive(bestPair.volume?.h24),
      liquidity: positive(bestPair.liquidity?.usd),
      marketCap: positive(bestPair.marketCap),
      fdv: positive(bestPair.fdv),
      pairAddress: bestPair.pairAddress,
      dexId: bestPair.dexId,
      url: bestPair.url,
      source: 'dexscreener',
    };
  } catch (error) {
    console.error('DexScreener error:', error);
    return null;
  }
}

interface CoinGeckoSearchCoin {
  id: string;
  name?: string;
  symbol?: string;
}

/** CoinGecko lookup for listed coins outside CANONICAL_COINS. Exact matches only. */
async function searchCoinGecko(query: string): Promise<TokenInfo | null> {
  try {
    // One deadline for both requests
    const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
    const apiKey = process.env.COINGECKO_API_KEY;
    const headers: Record<string, string> = apiKey ? { 'x-cg-demo-api-key': apiKey } : {};

    const { coins = [] } = await fetchJson<{ coins?: CoinGeckoSearchCoin[] }>(
      `${COINGECKO_API}/search?query=${encodeURIComponent(query)}`,
      signal,
      headers,
    );
    const key = normalizeCoinKey(query);
    const coin = coins.find((candidate) =>
      [candidate.id, candidate.symbol, candidate.name].some(
        (field) => field !== undefined && normalizeCoinKey(field) === key,
      ),
    );
    if (!coin) return null;

    const data = await fetchJson<Record<string, Record<string, number | null> | undefined>>(
      `${COINGECKO_API}/simple/price?ids=${encodeURIComponent(coin.id)}&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true&include_market_cap=true`,
      signal,
      headers,
    ).catch(() => undefined);
    const quote = data?.[coin.id];

    return {
      symbol: coin.symbol?.toUpperCase() || query.toUpperCase(),
      name: coin.name || query,
      priceUsd: positive(quote?.usd),
      priceChange24h: finite(quote?.usd_24h_change),
      volume24h: positive(quote?.usd_24h_vol),
      marketCap: positive(quote?.usd_market_cap),
      source: 'coingecko',
    };
  } catch (error) {
    console.error('CoinGecko error:', error);
    return null;
  }
}

async function findLongTailToken(query: string): Promise<TokenInfo | null> {
  const sanitized = sanitizeSearchQuery(query);
  if (!sanitized) return null;
  const dexResult = await searchDexScreener(sanitized);
  if (dexResult || sanitized.isAddress) return dexResult;
  return searchCoinGecko(sanitized.value);
}

/** Resolve every query, in order. Canonical coins share one batched price lookup. */
async function resolveTokens(queries: string[]): Promise<Array<TokenInfo | null>> {
  const canonical = queries.map(findCanonicalCoin);
  const [canonicalTokens, longTailTokens] = await Promise.all([
    resolveCanonicalTokens(canonical.filter((coin) => coin !== null)),
    Promise.all(
      queries.map((query, i) => (canonical[i] ? Promise.resolve(null) : findLongTailToken(query))),
    ),
  ]);
  return queries.map((_, i) => {
    const coin = canonical[i];
    return coin ? (canonicalTokens.get(coin.id) ?? null) : longTailTokens[i];
  });
}

// ── News ───────────────────────────────────────────────────────────────────

interface NewsResult {
  articles: NewsArticle[];
  /**
   * partial: curated sources only, right after a cold start.
   * stale: earlier articles, refresh in progress.
   * unavailable: no source answered.
   */
  status: 'fresh' | 'partial' | 'stale' | 'unavailable';
}

let lastNews: { articles: NewsArticle[]; at: number } | null = null;

/** Load and remember news. Null when nothing came back: every feed failed. */
async function fetchNews(options?: { homepageOnly: boolean }): Promise<NewsArticle[] | null> {
  try {
    const { articles } = await getLatestNews(100, undefined, options);
    if (!articles?.length) return null;
    lastNews = { articles, at: Date.now() };
    return articles;
  } catch (error) {
    console.error('[portfolio] news failed:', error);
    return null;
  }
}

/** Latest news without waiting for the full aggregate when there is anything else to serve. */
async function loadNews(): Promise<NewsResult> {
  const previous = lastNews;

  if (previous && Date.now() - previous.at <= NEWS_MAX_STALE_MS) {
    const refresh = fetchNews();
    const fresh = await settleWithin(refresh, NEWS_BUDGET_MS);
    return fresh
      ? { articles: fresh, status: 'fresh' }
      : { articles: previous.articles, status: 'stale' };
  }

  // The curated feeds load in a fraction of the time. Only then start the full
  // aggregate, which would otherwise compete with them for connections.
  const curated = await fetchNews({ homepageOnly: true });
  if (curated) {
    void fetchNews();
    return { articles: curated, status: 'partial' };
  }
  const full = await fetchNews();
  return full ? { articles: full, status: 'fresh' } : { articles: [], status: 'unavailable' };
}

// Get search terms for news matching
function getSearchTerms(query: string, token: TokenInfo | null): string[] {
  const terms: string[] = [query.toLowerCase().replace(/^\$/, '')];

  const canonical = findCanonicalCoin(query);
  if (canonical) {
    terms.push(
      canonical.symbol.toLowerCase(),
      canonical.name.toLowerCase(),
      ...(canonical.aliases ?? []).map((alias) => alias.replace(/-/g, ' ')),
    );
  }
  
  if (token) {
    terms.push(token.symbol.toLowerCase());
    terms.push(token.name.toLowerCase());
  }
  
  // Add known aliases
  for (const aliases of Object.values(COIN_ALIASES)) {
    if (aliases.some(a => terms.includes(a))) {
      terms.push(...aliases);
    }
  }
  
  return [...new Set(terms)];
}

// Check if article mentions any of the search terms
function articleMatchesCoin(article: NewsArticle, searchTerms: string[]): boolean {
  const text = `${article.title} ${article.description || ''}`.toLowerCase();
  
  return searchTerms.some(term => {
    // Use word boundary matching to avoid false positives
    const regex = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    return regex.test(text);
  });
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  
  // Get parameters
  const coinsParam = searchParams.get('coins');
  const limit = intParam(searchParams, 'limit', { fallback: 10, min: 1, max: 50 });
  const includePrices = searchParams.get('prices') !== 'false';
  
  if (!coinsParam) {
    return NextResponse.json({
      error: 'Missing required parameter: coins',
      usage: '/api/portfolio?coins=btc,eth,sol',
      examples: [
        '/api/portfolio?coins=bitcoin,ethereum&limit=10',
        '/api/portfolio?coins=pepe,wojak,brett',
        '/api/portfolio?coins=0x6982508145454Ce325dDbE47a25d4ec3d2311933', // PEPE by address
      ],
      note: 'Major coins use spot market prices. Other tokens are found by symbol (minimum $50k liquidity and $10k 24h volume) or by contract address.',
      dataSources: ['CoinGecko, Binance, Kraken, CoinPaprika (major coins)', 'DexScreener (DEX tokens)'],
    }, { status: 400 });
  }
  
  // Parse coins
  const inputCoins = coinsParam.split(',').map(c => c.trim()).filter(Boolean);
  
  if (inputCoins.length === 0) {
    return NextResponse.json({ error: 'No valid coins provided' }, { status: 400 });
  }
  
  // Limit to 10 coins to avoid rate limits
  const coinsToSearch = inputCoins.slice(0, 10);
  
  const [news, tokens] = await Promise.all([
    loadNews(),
    includePrices
      ? resolveTokens(coinsToSearch)
      : Promise.resolve(coinsToSearch.map((): TokenInfo | null => null)),
  ]);
  const allNews = news.articles;

  // Process each coin
  const portfolio: PortfolioCoin[] = [];
  const allMatchedArticles: Array<NewsArticle & { matchedCoin: string }> = [];
  
  for (let i = 0; i < coinsToSearch.length; i++) {
    const query = coinsToSearch[i];
    const token = tokens[i];
    
    const searchTerms = getSearchTerms(query, token);
    const matchedArticles = allNews.filter(article => 
      articleMatchesCoin(article, searchTerms)
    );
    
    // Track matched articles
    matchedArticles.forEach(article => {
      allMatchedArticles.push({ ...article, matchedCoin: query });
    });
    
    portfolio.push({
      query,
      token,
      newsCount: matchedArticles.length,
      articles: matchedArticles.slice(0, limit),
    });
  }
  
  // Sort all matched articles by date and dedupe
  const seenLinks = new Set<string>();
  const combinedFeed = allMatchedArticles
    .sort((a, b) => new Date(b.pubDate).getTime() - new Date(a.pubDate).getTime())
    .filter(article => {
      if (seenLinks.has(article.link)) return false;
      seenLinks.add(article.link);
      return true;
    })
    .slice(0, limit);
  
  // Calculate summary
  const totalNewsCount = portfolio.reduce((sum, c) => sum + c.newsCount, 0);
  const tokensFound = portfolio.filter(c => c.token !== null).length;
  const tokensWithNews = portfolio.filter(c => c.newsCount > 0).length;
  
  // Market summary
  const tokensWithPrices = portfolio.filter(c => c.token?.priceChange24h !== undefined);
  const avgChange = tokensWithPrices.length > 0
    ? tokensWithPrices.reduce((sum, c) => sum + (c.token?.priceChange24h || 0), 0) / tokensWithPrices.length
    : undefined;
  
  // An answer missing its news or a price must not be pinned in a shared cache
  const degraded =
    news.status === 'unavailable' || tokens.some((token) => token?.priceUnavailable);

  return NextResponse.json({
    portfolio,
    combinedFeed,
    summary: {
      coinsRequested: inputCoins,
      coinsSearched: coinsToSearch,
      tokensFound,
      tokensWithNews,
      totalNewsCount,
      articlesReturned: combinedFeed.length,
      ...(avgChange !== undefined && {
        market: {
          average24hChange: Math.round(avgChange * 100) / 100,
          tokensTracked: tokensWithPrices.length,
        },
      }),
    },
    dataSources: {
      prices: 'CoinGecko, Binance, Kraken, CoinPaprika (major coins) + DexScreener (DEX tokens)',
      news: 'Aggregated from 300+ sources',
    },
    newsStatus: news.status,
    fetchedAt: new Date().toISOString(),
  }, {
    headers: {
      'Cache-Control': degraded
        ? 'no-store'
        : 'public, s-maxage=60, stale-while-revalidate=120',
    },
  });
}
