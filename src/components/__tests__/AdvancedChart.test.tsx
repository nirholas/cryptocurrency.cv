/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const setData = vi.hoisted(() => vi.fn());
vi.mock('lightweight-charts', () => ({
  ColorType: { Solid: 'solid' },
  CandlestickSeries: 'candles',
  LineSeries: 'line',
  createChart: () => ({
    addSeries: () => ({ setData }),
    removeSeries: vi.fn(),
    applyOptions: vi.fn(),
    timeScale: () => ({ fitContent: vi.fn() }),
    remove: vi.fn(),
  }),
}));
vi.mock('@/components/ThemeProvider', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));

import AdvancedChart from '../AdvancedChart';

/** Same ranges as /api/ohlc, which answers 400 to anything else */
const ACCEPTED_DAYS = ['1', '7', '14', '30', '90', '180', '365', 'max'];

describe('AdvancedChart', () => {
  beforeEach(() => {
    setData.mockClear();
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const days = new URL(input, 'http://localhost').searchParams.get('days') ?? '';
      return ACCEPTED_DAYS.includes(days)
        ? Response.json([{ timestamp: 1_700_000_000_000, open: 1, high: 3, low: 0.5, close: 2 }])
        : Response.json({ error: 'Invalid days' }, { status: 400 });
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(['1D', '1W', '3M', '1Y', 'ALL'])('draws candles for the %s range', async (label) => {
    render(<AdvancedChart />);
    await waitFor(() => expect(setData).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: label }));

    await waitFor(() => expect(setData).toHaveBeenCalledTimes(2));
    expect(setData).toHaveBeenLastCalledWith([{ time: 1_700_000_000, open: 1, high: 3, low: 0.5, close: 2 }]);
    expect(screen.queryByText('Failed to load chart data')).toBeNull();
  });
});
