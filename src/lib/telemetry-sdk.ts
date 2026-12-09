/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/cryptocurrency.cv
 */

/**
 * OpenTelemetry SDK bootstrap for Node.js hosts: the NodeSDK with OTLP/HTTP
 * trace and metric exporters. `./telemetry` loads it lazily from
 * `initTelemetry()`, only when an exporter endpoint is configured.
 *
 * The Cloudflare Workers build replaces this module with
 * `telemetry-sdk.workers.ts`: the NodeSDK depends on gRPC and Node internals
 * workerd does not provide, and Workers export traces natively.
 *
 * @module lib/telemetry-sdk
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- the OTel packages are loaded dynamically */

export interface TelemetrySdkConfig {
  /** OTLP collector base URL; the GCP exporter defaults apply when unset. */
  otlpEndpoint?: string;
  headers?: Record<string, string>;
}

export interface TelemetrySdk {
  /** Where spans and metrics go, for the startup log line. */
  destination: string;
  tracer: any;
  meter: any;
  shutdown(): Promise<void>;
}

/** Start the NodeSDK and return the tracer and meter it backs. */
export async function startTelemetrySdk(config: TelemetrySdkConfig): Promise<TelemetrySdk | null> {
  const { otlpEndpoint, headers } = config;
  const { NodeSDK } = await import('@opentelemetry/sdk-node');

  const resourcesModule = (await import('@opentelemetry/resources')) as any;

  const Resource = resourcesModule.Resource ?? resourcesModule.default?.Resource;
  const { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } = await import('@opentelemetry/semantic-conventions');
  const { OTLPTraceExporter } = await import('@opentelemetry/exporter-trace-otlp-http');
  const { OTLPMetricExporter } = await import('@opentelemetry/exporter-metrics-otlp-http');
  const { PeriodicExportingMetricReader } = await import('@opentelemetry/sdk-metrics');
  const otelApi = await import('@opentelemetry/api');

  const resource = new Resource({
    [ATTR_SERVICE_NAME]: process.env.OTEL_SERVICE_NAME || 'free-crypto-news',
    [ATTR_SERVICE_VERSION]: process.env.npm_package_version || '2.0.0',
    'deployment.environment': process.env.NODE_ENV || 'development',
  }) as any;

  const traceExporter = new OTLPTraceExporter({
    url: otlpEndpoint ? `${otlpEndpoint}/v1/traces` : undefined,
    headers,
  });

  const metricExporter = new OTLPMetricExporter({
    url: otlpEndpoint ? `${otlpEndpoint}/v1/metrics` : undefined,
    headers,
  });

  const sdk = new NodeSDK({
    resource,
    traceExporter,
    metricReaders: [
      new PeriodicExportingMetricReader({
        exporter: metricExporter,
        exportIntervalMillis: 30_000,
      }),
    ],
  });

  sdk.start();

  return {
    destination: otlpEndpoint || 'GCP',
    tracer: otelApi.trace.getTracer('free-crypto-news', '2.0.0'),
    meter: otelApi.metrics.getMeter('free-crypto-news', '2.0.0'),
    shutdown: () => sdk.shutdown(),
  };
}
