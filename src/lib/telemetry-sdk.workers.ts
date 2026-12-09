/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * OpenTelemetry on Cloudflare Workers.
 *
 * Replaces `telemetry-sdk.ts` in the Workers build. The NodeSDK cannot run in
 * workerd (gRPC, `process` signals, background export timers that outlive the
 * request), and it is not needed: Workers Observability, enabled in
 * `wrangler.jsonc`, records an automatic trace for every invocation (each
 * `fetch` subrequest, KV/R2/Durable Object call and log line) and exports it
 * over OTLP to any collector configured as a destination in the Cloudflare
 * dashboard. `initTelemetry()` therefore leaves the in-process tracer and
 * meters as no-ops here.
 *
 * @module lib/telemetry-sdk.workers
 */

import type { TelemetrySdk, TelemetrySdkConfig } from './telemetry-sdk';

/** No in-process SDK: Workers Observability exports traces for the platform. */
export async function startTelemetrySdk(config: TelemetrySdkConfig): Promise<TelemetrySdk | null> {
  if (config.otlpEndpoint) {
    console.info(
      '[OTel] Workers export traces natively: add %s as an OTLP destination under Workers Observability',
      config.otlpEndpoint,
    );
  }
  return null;
}
