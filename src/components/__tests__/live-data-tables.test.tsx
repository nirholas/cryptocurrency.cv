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
 * These pages used to expect a shape their API never sent, so they silently
 * showed invented demo rows (unlocks, events) or an error (arbitrage). Each is
 * rendered here from the real response shape, and must admit it when a request
 * fails.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ArbitrageTable from '../ArbitrageTable';
import EventCalendar, { eventDays, parseDay } from '../EventCalendar';
import FundingRates, { annualizedPercent } from '../FundingRates';
import UnlocksTimeline from '../UnlocksTimeline';

const fetchMock = vi.fn();
const answer = (body: unknown, status = 200) =>
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }));

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

beforeEach(() => vi.stubGlobal('fetch', fetchMock.mockReset()));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('UnlocksTimeline', () => {
  const unlock = (name: string, valueUsd: number | null, percentCirculating: number | null) => ({
    name,
    symbol: name.slice(0, 3).toUpperCase(),
    amount: valueUsd === null ? null : 1_000_000,
    valueUsd,
    percentCirculating,
  });

  it('shows what the API returned, without the unlocks below $1M', async () => {
    answer({
      calendar: [
        {
          date: `${inDays(2)}T00:00:00.000Z`,
          projects: [unlock('Celestia', 48_000_000, 6.1), unlock('Tinycoin', 900, 0.01)],
        },
      ],
      source: 'defillama',
    });
    render(<UnlocksTimeline />);

    expect(await screen.findAllByText('$48.00M')).not.toHaveLength(0);
    expect(screen.getByText('(in 2d)')).toBeInTheDocument();
    expect(screen.queryByText(/Tinycoin/)).toBeNull();
    // Was in the demo list
    expect(screen.queryByText(/Wormhole/)).toBeNull();
    expect(screen.queryByText(/Historical Impact/)).toBeNull();
  });

  it('puts the largest unlocks of the week in the cards, not the first ones', async () => {
    const day = (days: number, ...projects: unknown[]) => ({ date: `${inDays(days)}T00:00:00.000Z`, projects });
    answer({
      calendar: [
        day(1, unlock('Smallest', 2_000_000, 1), unlock('Second', 20_000_000, 1)),
        day(4, unlock('Largest', 90_000_000, 1)),
      ],
    });
    render(<UnlocksTimeline />);

    // Once in the timeline, and once more in a card
    expect(await screen.findAllByText('$90.00M')).toHaveLength(2);
    expect(screen.getAllByText('$20.00M')).toHaveLength(2);
    expect(screen.getAllByText('$2.00M')).toHaveLength(1);
  });

  it('renders fallback schedules that have dates but no figures', async () => {
    answer({
      calendar: [{ date: `${inDays(3)}T00:00:00.000Z`, projects: [unlock('Arbitrum', null, null)] }],
      note: 'Live unlock data is unavailable.',
    });
    render(<UnlocksTimeline />);

    expect(await screen.findByText(/Live unlock data is unavailable/)).toBeInTheDocument();
    expect(screen.getAllByText('Size Unknown')).not.toHaveLength(0);
  });

  it('says so when the request fails', async () => {
    answer({ error: 'down' }, 500);
    render(<UnlocksTimeline />);
    expect(await screen.findByText('Unlock data could not be loaded.')).toBeInTheDocument();
  });
});

describe('EventCalendar', () => {
  it('lists the events the API returned', async () => {
    answer({
      events: [
        { id: 'cpi', title: 'US CPI Release', date: inDays(4), category: 'macro', importance: 'medium', tags: [] },
        {
          id: 'conf',
          title: 'TOKEN2049',
          date: inDays(40),
          endDate: inDays(41),
          category: 'conference',
          location: 'Dubai, UAE',
          importance: 'high',
          tags: [],
          link: 'https://example.org',
        },
      ],
    });
    render(<EventCalendar />);

    expect(await screen.findByText('US CPI Release')).toBeInTheDocument();
    expect(screen.getByText('TOKEN2049')).toBeInTheDocument();
    expect(screen.getByText('Dubai, UAE')).toBeInTheDocument();
    // Was in the demo list
    expect(screen.queryByText(/Uniswap v5/)).toBeNull();
  });

  it('says so when the request fails', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'));
    render(<EventCalendar />);
    expect(await screen.findByText('Events could not be loaded.')).toBeInTheDocument();
  });

  it('keeps small unlocks and past events out of the upcoming list', async () => {
    const item = (title: string, days: number, category: string, importance: string) => ({
      id: title, title, date: inDays(days), category, importance, tags: [],
    });
    answer({
      events: [
        item('Past Summit', -40, 'conference', 'high'),
        item('Small Unlock', 40, 'unlock', 'low'),
        item('Big Unlock', 40, 'unlock', 'high'),
        item('FOMC Meeting', 41, 'macro', 'low'),
      ],
    });
    render(<EventCalendar />);

    expect(await screen.findByText('Big Unlock')).toBeInTheDocument();
    expect(screen.getByText('FOMC Meeting')).toBeInTheDocument();
    expect(screen.queryByText('Small Unlock')).toBeNull();
    expect(screen.queryByText('Past Summit')).toBeNull();
    expect(String(fetchMock.mock.calls[0][0])).toContain('includePast=true');
  });

  it('keeps a calendar day on that day in every time zone', () => {
    const day = parseDay('2027-01-26');
    expect([day.getFullYear(), day.getMonth(), day.getDate()]).toEqual([2027, 0, 26]);
  });

  it('covers every day of a longer event, across a month end', () => {
    expect(eventDays({ date: '2027-01-30', endDate: '2027-02-01' })).toEqual([
      '2027-01-30',
      '2027-01-31',
      '2027-02-01',
    ]);
    expect(eventDays({ date: '2027-01-30' })).toEqual(['2027-01-30']);
  });
});

describe('ArbitrageTable', () => {
  it('reads the { data: { opportunities } } response', async () => {
    answer({
      success: true,
      data: {
        opportunities: [
          {
            id: 'a1',
            symbol: 'SOLUSDT',
            baseAsset: 'SOL',
            quoteAsset: 'USDT',
            buyExchange: 'kraken',
            sellExchange: 'okx',
            buyPrice: 100,
            sellPrice: 101,
            spreadPercent: 1,
            netProfitPercent: -1.23456,
          },
        ],
        triangular: [],
      },
    });
    render(<ArbitrageTable />);

    expect(await screen.findByText('SOL/USDT')).toBeInTheDocument();
    expect(screen.getAllByText('+1.00%')).not.toHaveLength(0);
    // 1.23456% of $1,000 lost to fees, shown to the cent
    expect(screen.getAllByText(/-\$12\.35$/)).not.toHaveLength(0);
  });

  it('marks implausible spreads and keeps them out of the top cards', async () => {
    const row = (baseAsset: string, spreadPercent: number) => ({
      id: baseAsset, symbol: `${baseAsset}USDT`, baseAsset, quoteAsset: 'USDT', buyExchange: 'kucoin',
      sellExchange: 'binance', buyPrice: 1, sellPrice: 1, spreadPercent, netProfitPercent: spreadPercent,
    });
    answer({ data: { opportunities: [row('INIT', 46.37), row('SUI', 0.6)] } });
    render(<ArbitrageTable />);

    expect(await screen.findByText('Likely not tradable')).toBeInTheDocument();
    expect(screen.getAllByText('+46.37%')).toHaveLength(1);
    expect(screen.getAllByText('+0.60%')).toHaveLength(2);
  });

  it('shows an empty table, not an error, when there is no opportunity', async () => {
    answer({ success: true, data: { opportunities: [] } });
    render(<ArbitrageTable />);
    expect(await screen.findByText(/No arbitrage opportunities/)).toBeInTheDocument();
  });
});

describe('FundingRates', () => {
  it('annualizes by the interval of each venue', () => {
    const hourly = { symbol: 'BTC', fundingRate: 0.0000125, fundingIntervalHours: 1 };
    const eightHourly = { symbol: 'BTC', fundingRate: 0.0001, fundingIntervalHours: 8 };
    expect(annualizedPercent(hourly)).toBeCloseTo(10.95);
    expect(annualizedPercent(eightHourly)).toBeCloseTo(10.95);
    expect(annualizedPercent({ symbol: 'BTC', fundingRate: 0.0001 })).toBeCloseTo(10.95);
    expect(annualizedPercent({ ...hourly, annualizedRate: 0.12 })).toBeCloseTo(12);
  });

  it('shows the yearly rate the API sent', async () => {
    answer([
      { symbol: 'BTC', exchange: 'hyperliquid', fundingRate: 0.0000125, annualizedRate: 0.1095, fundingIntervalHours: 1 },
    ]);
    render(<FundingRates />);
    expect(await screen.findByText(/10\.95/)).toBeInTheDocument();
    expect(screen.getByText('/1h')).toBeInTheDocument();
  });
});
