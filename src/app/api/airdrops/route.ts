/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * Airdrops API
 * GET /api/airdrops — returns airdrop tracker data
 *
 * The list is curated. Status is worked out from the claim dates on every
 * request, so an entry expires by itself once its claim window closes.
 *
 * Query params:
 *   ?status=active  — active, upcoming or expired ("ended" means expired)
 *   ?limit=50       — number of results (default 50, max 200)
 */

import { type NextRequest, NextResponse } from 'next/server';
import { intParam } from '@/lib/query-params';

type AirdropStatus = 'active' | 'upcoming' | 'expired';

interface AirdropEntry {
  /** Descriptive ids: the airdrops page has its own notes keyed by the old numeric ones. */
  id: string;
  name: string;
  token: string;
  chain: string;
  /** Status while no claim deadline has passed */
  status: Exclude<AirdropStatus, 'expired'>;
  /** Projects publish allocations, not dollar values per wallet */
  estimatedValue: string;
  allocation?: string;
  difficulty: 'easy' | 'medium' | 'hard';
  /** Terms confirmed by the project itself (its site, docs or official account) */
  verified: boolean;
  /** Last moment to claim: a full day (YYYY-MM-DD) or an exact UTC time */
  claimDeadline?: string;
  /** Last moment to register or sign terms before distribution */
  registrationDeadline?: string;
  description: string;
  link: string;
  /** Page the terms were read from */
  source: string;
  lastVerified: string;
}

const AIRDROPS: AirdropEntry[] = [
  {
    id: 'standx-dusd',
    name: 'StandX DUSD Airdrop',
    token: 'DUSD',
    chain: 'Multi-chain',
    status: 'active',
    estimatedValue: 'Varies',
    difficulty: 'easy',
    verified: true,
    claimDeadline: '2026-12-31T08:00:00.000Z',
    description:
      'StandX is winding down and pays past users in its DUSD stablecoin instead of launching a token.',
    link: 'https://standx.com/airdrop',
    source: 'https://x.com/StandX_Official/status/2110613283967230232',
    lastVerified: '2026-12-27',
  },
  {
    id: 'grass-stage-2',
    name: 'Grass Stage 2 Rewards',
    token: 'USDC',
    chain: 'Solana',
    status: 'active',
    estimatedValue: 'Varies',
    difficulty: 'easy',
    verified: true,
    claimDeadline: '2027-01-22',
    description:
      'Rewards for sharing bandwidth with Grass during Stage 2, paid in USDC. Unclaimed rewards return to Grass.',
    link: 'https://app.grass.io/dashboard',
    source: 'https://x.com/grassfdn/status/2072440279244656685',
    lastVerified: '2026-12-27',
  },
  {
    id: 'extended-xten',
    name: 'Extended',
    token: 'XTEN',
    chain: 'Arc',
    status: 'upcoming',
    estimatedValue: 'Varies',
    allocation: '30% of genesis supply (300M XTEN)',
    difficulty: 'easy',
    verified: true,
    registrationDeadline: '2026-12-31T23:59:00.000Z',
    description:
      'For accounts with points at the 6 November 2026 snapshot. The distribution terms must be signed before the deadline.',
    link: 'https://extended.exchange',
    source: 'https://docs.extended.exchange/xten/airdrop-distribution',
    lastVerified: '2026-12-27',
  },
  {
    id: 'variational-var',
    name: 'Variational',
    token: 'VAR',
    chain: 'Arbitrum',
    status: 'upcoming',
    estimatedValue: 'Varies',
    allocation: '32% of supply',
    difficulty: 'medium',
    verified: false,
    registrationDeadline: '2027-02-27T00:00:00.000Z',
    description:
      'For Omni points holders who register in the app before the deadline. No token launch date has been published.',
    link: 'https://omni.variational.io',
    source: 'https://www.chaincatcher.com/en/article/2309429',
    lastVerified: '2026-12-27',
  },
  {
    id: 'tzero-t0',
    name: 'Tzero Season 0',
    token: 'T0',
    chain: 'Base Sepolia',
    status: 'upcoming',
    estimatedValue: 'Varies',
    allocation: '5% of supply',
    difficulty: 'medium',
    verified: false,
    description:
      'Testnet campaign with a points threshold. The snapshot is to be announced seven days ahead.',
    link: 'https://www.airdroptracker.io/blog/what-to-farm-now-december-2026',
    source: 'https://www.airdroptracker.io/blog/what-to-farm-now-december-2026',
    lastVerified: '2026-12-27',
  },
  {
    id: 'zest-season-1',
    name: 'Zest Protocol Season 1',
    token: 'ZEST',
    chain: 'Stacks',
    status: 'active',
    estimatedValue: 'Varies',
    difficulty: 'easy',
    verified: false,
    claimDeadline: '2026-12-10',
    description: 'Season 1 claim, open from 19 November 2026. Unclaimed tokens went back to the treasury.',
    link: 'https://www.zestprotocol.com',
    source:
      'https://cryptoticker.io/en/crypto-airdrops-week-50-2026-extended-variational-deadlines/',
    lastVerified: '2026-12-27',
  },
];

/** The moment a deadline passes. A date without a time counts through the end of that day. */
function deadlineTime(deadline: string): number {
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(deadline) ? `${deadline}T23:59:59.999Z` : deadline);
}

function withCurrentStatus(airdrop: AirdropEntry, now: number) {
  const expired =
    airdrop.claimDeadline !== undefined && deadlineTime(airdrop.claimDeadline) < now;
  const status: AirdropStatus = expired ? 'expired' : airdrop.status;
  return {
    ...airdrop,
    status,
    ...(airdrop.registrationDeadline
      ? { registrationOpen: deadlineTime(airdrop.registrationDeadline) >= now }
      : {}),
  };
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const requested = searchParams.get('status')?.trim().toLowerCase();
  const status = requested === 'ended' ? 'expired' : requested;
  const limit = intParam(searchParams, 'limit', { fallback: 50, min: 1, max: 200 });

  const now = Date.now();
  const all = AIRDROPS.map((airdrop) => withCurrentStatus(airdrop, now));
  const count = (value: AirdropStatus) => all.filter((a) => a.status === value).length;
  const counts = {
    active: count('active'),
    upcoming: count('upcoming'),
    expired: count('expired'),
    all: all.length,
  };

  const filtered = all
    .filter((a) => !status || status === 'all' || a.status === status)
    .slice(0, limit);

  return NextResponse.json({
    airdrops: filtered,
    // `total` describes this response; `counts` always describes the whole list
    total: filtered.length,
    counts,
    active: counts.active,
    upcoming: counts.upcoming,
    expired: counts.expired,
  }, {
    headers: {
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=7200',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
