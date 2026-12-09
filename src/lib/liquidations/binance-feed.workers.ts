/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * Cloudflare Workers implementation of `./binance-feed`.
 *
 * A Worker isolate cannot keep a socket open between requests, so the collector
 * lives in the `LIQUIDATION_STREAM` Durable Object (`cloudflare/liquidation-stream.ts`)
 * and request handlers read from it over RPC. The object is created in the EU
 * jurisdiction: Binance refuses futures stream connections from US addresses, and
 * a Durable Object's outbound connections leave from where it runs.
 *
 * @module liquidations/binance-feed.workers
 */

import { getCloudflareContext } from '@opennextjs/cloudflare';

import type { BinanceLiquidationStreamStatus } from './binance-stream-core';
import type { LiquidationEvent } from './events';

export interface BinanceLiquidationFeed {
  /** Buffered events, newest first. */
  events: LiquidationEvent[];
  status: BinanceLiquidationStreamStatus;
}

/** The RPC surface of the collector object, as `cloudflare/liquidation-stream.ts` implements it. */
interface LiquidationStreamStub {
  read(): Promise<BinanceLiquidationFeed>;
  waitForConnection(timeoutMs: number): Promise<boolean>;
}

interface LiquidationStreamNamespace {
  jurisdiction(name: 'eu' | 'fedramp'): LiquidationStreamNamespace;
  idFromName(name: string): unknown;
  get(id: unknown): LiquidationStreamStub;
}

/** Every Worker instance talks to this one collector. */
const COLLECTOR_NAME = 'binance-force-orders';

let warnedNoJurisdiction = false;

/**
 * The EU-restricted view of the namespace. Local workerd (`cf:preview`,
 * `wrangler dev`) does not implement jurisdictions and throws, so there the
 * collector uses the plain namespace and connects from the developer's own
 * network instead.
 */
function euNamespace(namespace: LiquidationStreamNamespace): LiquidationStreamNamespace {
  try {
    return namespace.jurisdiction('eu');
  } catch (err) {
    if (!warnedNoJurisdiction) {
      warnedNoJurisdiction = true;
      console.warn('[liquidations] EU jurisdiction unavailable, using the global namespace:', err);
    }
    return namespace;
  }
}

function collector(): LiquidationStreamStub {
  const { env } = getCloudflareContext();
  const namespace = (env as { LIQUIDATION_STREAM?: LiquidationStreamNamespace }).LIQUIDATION_STREAM;
  if (!namespace) {
    throw new Error(
      'The LIQUIDATION_STREAM Durable Object binding is missing: deploy with the wrangler.jsonc in this repository',
    );
  }
  const eu = euNamespace(namespace);
  return eu.get(eu.idFromName(COLLECTOR_NAME));
}

/** The collector's buffered events and connection status, starting it on first use. */
export async function readBinanceLiquidations(): Promise<BinanceLiquidationFeed> {
  return collector().read();
}

/** Resolve true once the collector's socket is open, or false after `timeoutMs`. */
export async function waitForBinanceConnection(timeoutMs: number): Promise<boolean> {
  return collector().waitForConnection(timeoutMs);
}
