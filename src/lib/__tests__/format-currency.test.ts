import { describe, expect, it } from 'vitest';
import { formatCurrency } from '@/lib/format';

describe('formatCurrency', () => {
  it('uses the same number of decimals for losses as for gains', () => {
    expect(formatCurrency(5000.123456)).toBe('$5,000.12');
    expect(formatCurrency(-5000.123456)).toBe('-$5,000.12');
    expect(formatCurrency(-12.3)).toBe('-$12.30');
  });

  it('keeps extra decimals for amounts under a dollar', () => {
    expect(formatCurrency(0.00042)).toBe('$0.00042');
    expect(formatCurrency(-0.00042)).toBe('-$0.00042');
  });
});
