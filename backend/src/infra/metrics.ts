import { Counter, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

export const metricsRegistry = new Registry();

collectDefaultMetrics({ register: metricsRegistry });

export const httpRequestDurationHistogram = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'Duration of HTTP requests in seconds',
  labelNames: ['method', 'route', 'status_code'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [metricsRegistry],
});

export const ordersAutoCancelledCounter = new Counter({
  name: 'orders_auto_cancelled_total',
  help: 'Total number of unpaid orders auto-cancelled after 30 minutes',
  registers: [metricsRegistry],
});

export const orderLookupFailuresCounter = new Counter({
  name: 'order_lookup_failures_total',
  help: 'Total number of failed 404 public receipt code lookups',
  registers: [metricsRegistry],
});

export function normalizeMetricRoute(routeUrl: string | undefined): string {
  return routeUrl && routeUrl.length > 0 ? routeUrl : 'unmatched';
}
