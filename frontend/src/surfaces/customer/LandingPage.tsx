import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, QrCode, ReceiptText, SlidersHorizontal, Sparkles } from 'lucide-react';
import { formatIdr, type MenuResponse, type ProductDto } from '@starsglu/contracts';
import { apiFetch } from '../../shared/apiClient';
import { ErrorBanner, Skeleton, StatusPill } from '../../shared/components';
import { CustomerShell } from '../../shared/shells';

const ORDER_STEPS = [
  {
    icon: QrCode,
    title: 'Scan & Browse Menu',
    description:
      'Open the StarsGlu menu straight from your table QR. No app download or account signup required.',
  },
  {
    icon: SlidersHorizontal,
    title: 'Customize Your Cup',
    description:
      'Pick Hot or Iced, cup size, sugar, ice, paid add-ons, and a custom barista note saved for 2 hours.',
  },
  {
    icon: ReceiptText,
    title: 'Pay & Track Live',
    description:
      'Settle at the counter via QRIS or Cash, then track preparation anytime with your receipt ID.',
  },
] as const;

export function LandingPage() {
  const [highlights, setHighlights] = useState<ProductDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadHighlights = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<MenuResponse>('/api/v1/menu');
      setHighlights(data.products.slice(0, 4));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load menu highlights.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHighlights();
  }, [loadHighlights]);

  return (
    <CustomerShell variant="landing">
      <div className="space-y-10 sm:space-y-12">
        {/* Hero Banner */}
        <section className="relative overflow-hidden rounded-[20px] bg-gradient-brand-card text-text-inverse p-6 sm:p-10 lg:p-12 border border-storm-green">
          <div className="grid gap-8 lg:grid-cols-[1.25fr_0.75fr] lg:items-center">
            <div className="relative z-10 max-w-xl">
              <h1 className="font-display text-[28px] sm:text-[36px] font-bold leading-[1.15] tracking-[-0.025em] text-text-inverse">
                Crafted Coffee, Ordered Straight From Your Table
              </h1>
              <p className="mt-4 text-sm sm:text-base leading-relaxed text-storm-green-200 max-w-lg">
                Explore the live StarsGlu Cafe menu, tailor every pour to your taste, and pay at
                the counter with QRIS or Cash—no account needed.
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link
                  to="/menu"
                  className="inline-flex items-center justify-center gap-2 min-h-[48px] px-6 rounded-md bg-vivid-cyan text-text-on-cyan border border-storm-green font-semibold text-sm sm:text-base hover:bg-vivid-cyan-400 transition-colors duration-150"
                >
                  <span>Order Menu</span>
                  <ArrowRight className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                </Link>

                <Link
                  to="/check-order"
                  className="inline-flex items-center justify-center gap-2 min-h-[48px] px-6 rounded-md bg-storm-green-800/90 text-text-inverse border border-storm-green-400/50 font-semibold text-sm sm:text-base hover:bg-storm-green-600 transition-colors duration-150"
                >
                  <ReceiptText className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                  <span>Check Order Status</span>
                </Link>
              </div>
            </div>

            {/* Hero Visual Showcase Card */}
            <div className="hidden lg:flex justify-end">
              <div className="w-full max-w-[300px] rounded-[18px] bg-surface p-4 text-text-primary border border-border-subtle shadow-[var(--shadow-modal)]">
                <div className="aspect-square w-full rounded-[14px] bg-surface-subtle overflow-hidden">
                  <img
                    src="/images/signature-latte.svg"
                    alt="StarsGlu Signature Latte"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-display text-[15px] font-semibold text-text-primary">
                      StarsGlu Signature Latte
                    </p>
                    <p className="text-xs text-text-secondary">House palm-caramel espresso</p>
                  </div>
                  <span className="font-sans text-sm font-bold text-text-primary tabular-nums whitespace-nowrap">
                    {formatIdr(30_000)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Live Signature Highlights */}
        <section aria-labelledby="highlights-heading">
          <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
            <div>
              <h2
                id="highlights-heading"
                className="font-display text-xl sm:text-2xl font-bold tracking-[-0.02em] text-text-primary"
              >
                Signature Highlights
              </h2>
              <p className="mt-1 text-sm text-text-secondary">
                Freshly pulled espresso, ceremonial matcha, and morning pastries.
              </p>
            </div>

            <Link
              to="/menu"
              className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-md text-sm font-semibold text-accent-text hover:bg-vivid-cyan-100 transition-colors duration-150"
            >
              <span>Browse Full Menu</span>
              <ArrowRight className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
            </Link>
          </div>

          {error ? (
            <ErrorBanner
              title="Could not load menu highlights"
              message={error}
              onRetry={() => void loadHighlights()}
            />
          ) : null}

          {loading ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5">
              <Skeleton variant="product-card" count={4} />
            </div>
          ) : !error ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5">
              {highlights.map((product) => (
                <Link
                  key={product.id}
                  to={`/menu?q=${encodeURIComponent(product.name)}`}
                  className="group rounded-[16px] bg-surface border border-border-subtle p-3 flex flex-col hover:border-storm-green-400 transition-colors duration-150"
                >
                  <div className="relative aspect-square w-full rounded-[12px] bg-surface-subtle overflow-hidden">
                    <img
                      src={product.image_url ?? '/images/cappuccino-latte.svg'}
                      alt={product.name}
                      className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                    />
                    {!product.is_available ? (
                      <div className="absolute top-2 left-2">
                        <StatusPill status="Sold Out" />
                      </div>
                    ) : null}
                  </div>

                  <div className="mt-3 flex-1 flex flex-col justify-between gap-2">
                    <div>
                      <p className="text-xs font-medium text-text-muted">
                        {product.category_name ?? 'Menu'}
                      </p>
                      <h3 className="mt-0.5 font-display text-[15px] font-semibold leading-[1.35] text-text-primary line-clamp-2">
                        {product.name}
                      </h3>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="font-sans text-sm font-bold text-text-primary tabular-nums">
                        {formatIdr(product.price_idr)}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-accent-text">
                        <span>Customize</span>
                        <ArrowRight className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
                      </span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          ) : null}
        </section>

        {/* 3-Step In-Cafe Ordering Guide */}
        <section aria-labelledby="how-it-works-heading" className="pb-4">
          <div className="mb-5">
            <h2
              id="how-it-works-heading"
              className="font-display text-xl sm:text-2xl font-bold tracking-[-0.02em] text-text-primary"
            >
              In-Cafe Ordering Guide
            </h2>
            <p className="mt-1 text-sm text-text-secondary">
              Designed for dine-in speed from your table to the espresso bar.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
            {ORDER_STEPS.map((step) => {
              const Icon = step.icon;
              return (
                <div
                  key={step.title}
                  className="rounded-[16px] bg-surface border border-border-subtle p-5 flex flex-col gap-3"
                >
                  <div className="w-10 h-10 rounded-full bg-vivid-cyan-100 text-accent-text border border-status-info-border flex items-center justify-center">
                    <Icon className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                  </div>
                  <h3 className="font-display text-base font-semibold text-text-primary">
                    {step.title}
                  </h3>
                  <p className="text-sm leading-relaxed text-text-secondary">{step.description}</p>
                </div>
              );
            })}
          </div>

          <div className="mt-6 rounded-[16px] bg-surface border border-border-subtle p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-storm-green text-vivid-cyan flex items-center justify-center shrink-0">
                <Sparkles className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              </div>
              <div>
                <h3 className="font-display text-[15px] font-semibold text-text-primary">
                  Already paid at the counter?
                </h3>
                <p className="text-sm text-text-secondary">
                  Use the random <span className="font-mono font-semibold">SGC-XXXXXXXX</span> ID
                  on your receipt to watch drink prep live.
                </p>
              </div>
            </div>

            <Link
              to="/check-order"
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-md bg-surface text-text-primary border border-border-strong font-semibold text-sm hover:bg-surface-subtle transition-colors duration-150 shrink-0"
            >
              <span>Go to Check Order</span>
              <ArrowRight className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
            </Link>
          </div>
        </section>
      </div>
    </CustomerShell>
  );
}
