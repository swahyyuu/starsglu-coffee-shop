import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Sparkles } from 'lucide-react';

export interface HeroAdSlide {
  id: string;
  badge: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  categoryFilter: string;
  accentVariant: 'storm' | 'cyan' | 'emerald' | 'slate';
}

const PROMO_SLIDES: HeroAdSlide[] = [
  {
    id: 'signature-spotlight',
    badge: 'Signature Spotlight',
    title: 'Signature Gula Aren Latte',
    subtitle: 'Single-origin house espresso layered with organic palm sugar and velvety milk.',
    ctaLabel: 'Explore Coffee',
    categoryFilter: 'Coffee',
    accentVariant: 'storm',
  },
  {
    id: 'morning-pairing',
    badge: 'Morning Pairing',
    title: 'Freshly Baked Morning Pastries',
    subtitle: 'Pair flaky butter croissants and almond financiers with your daily brew.',
    ctaLabel: 'Browse Pastries',
    categoryFilter: 'Pastries',
    accentVariant: 'emerald',
  },
  {
    id: 'weekend-promo',
    badge: 'Weekend Promo',
    title: 'Save 20% with Code STARS20',
    subtitle: 'Apply manual promo code STARS20 at checkout on orders from Rp 50.000.',
    ctaLabel: 'Shop All Menu',
    categoryFilter: 'All',
    accentVariant: 'cyan',
  },
  {
    id: 'seasonal-specials',
    badge: 'Seasonal Special',
    title: 'Ceremonial Uji Matcha',
    subtitle: 'Stone-ground Uji matcha whisked to order—balanced, vibrant, and refreshing.',
    ctaLabel: 'Explore Non-Coffee',
    categoryFilter: 'Non-Coffee',
    accentVariant: 'slate',
  },
];

const AUTO_ADVANCE_MS = 4500;
const SWIPE_THRESHOLD_PX = 40;
const DRAG_SUPPRESS_THRESHOLD_PX = 10;

interface HeroAdCarouselProps {
  onSelectCategory: (category: string) => void;
  availableCategories?: string[];
}

function SlideArtwork({ variant }: { variant: HeroAdSlide['accentVariant'] }) {
  if (variant === 'storm') {
    return (
      <svg
        viewBox="0 0 180 120"
        className="w-28 h-20 sm:w-40 sm:h-28 shrink-0"
        aria-hidden="true"
      >
        <rect x="8" y="8" width="164" height="104" rx="18" fill="#173842" />
        <circle cx="132" cy="36" r="24" fill="#02EFF0" fillOpacity="0.18" />
        <rect x="52" y="34" width="56" height="58" rx="12" fill="#FFFFFF" />
        <path d="M108 46h10a10 10 0 0 1 0 20h-10" fill="none" stroke="#FFFFFF" strokeWidth="6" />
        <rect x="60" y="54" width="40" height="28" rx="6" fill="#0F282F" fillOpacity="0.18" />
        <path d="M68 24c0-5 6-5 6-10M82 24c0-5 6-5 6-10M96 24c0-5 6-5 6-10" stroke="#02EFF0" strokeWidth="3.5" strokeLinecap="round" fill="none" />
      </svg>
    );
  }
  if (variant === 'emerald') {
    return (
      <svg
        viewBox="0 0 180 120"
        className="w-28 h-20 sm:w-40 sm:h-28 shrink-0"
        aria-hidden="true"
      >
        <rect x="8" y="8" width="164" height="104" rx="18" fill="#173842" />
        <circle cx="48" cy="40" r="22" fill="#02EFF0" fillOpacity="0.16" />
        <ellipse cx="90" cy="72" rx="46" ry="22" fill="#FFFFFF" />
        <path d="M52 70c12-22 64-22 76 0" fill="#D9F99D" stroke="#0F282F" strokeWidth="3" />
        <path d="M72 56l6 20M90 52v24M108 56l-6 20" stroke="#0F282F" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (variant === 'cyan') {
    return (
      <svg
        viewBox="0 0 180 120"
        className="w-28 h-20 sm:w-40 sm:h-28 shrink-0"
        aria-hidden="true"
      >
        <rect x="8" y="8" width="164" height="104" rx="18" fill="#173842" />
        <rect x="34" y="30" width="112" height="60" rx="12" fill="#02EFF0" />
        <circle cx="34" cy="60" r="9" fill="#173842" />
        <circle cx="146" cy="60" r="9" fill="#173842" />
        <text
          x="90"
          y="67"
          textAnchor="middle"
          fill="#0F282F"
          fontSize="24"
          fontWeight="800"
          fontFamily="sans-serif"
        >
          20% OFF
        </text>
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 180 120"
      className="w-28 h-20 sm:w-40 sm:h-28 shrink-0"
      aria-hidden="true"
    >
      <rect x="8" y="8" width="164" height="104" rx="18" fill="#173842" />
      <circle cx="90" cy="60" r="34" fill="#02EFF0" fillOpacity="0.2" />
      <path d="M62 40h56l-7 48a10 10 0 0 1-10 8H79a10 10 0 0 1-10-8L62 40Z" fill="#FFFFFF" />
      <path d="M67 54h46l-4 28a6 6 0 0 1-6 5H77a6 6 0 0 1-6-5l-4-28Z" fill="#10B981" fillOpacity="0.45" />
      <rect x="87" y="20" width="6" height="24" rx="3" fill="#02EFF0" />
    </svg>
  );
}

export function HeroAdCarousel({
  onSelectCategory,
  availableCategories,
}: HeroAdCarouselProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocusedWithin, setIsFocusedWithin] = useState(false);
  const [isInteracting, setIsInteracting] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );

  const dragStartXRef = useRef<number | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const didDragRef = useRef(false);

  const slideCount = PROMO_SLIDES.length;

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => setPrefersReducedMotion(event.matches);
    mediaQuery.addEventListener('change', onChange);
    return () => mediaQuery.removeEventListener('change', onChange);
  }, []);

  const goToNext = useCallback(() => {
    setActiveIndex((prev) => (prev + 1) % slideCount);
  }, [slideCount]);

  const goToPrev = useCallback(() => {
    setActiveIndex((prev) => (prev - 1 + slideCount) % slideCount);
  }, [slideCount]);

  const isPaused = isHovered || isFocusedWithin || isInteracting || prefersReducedMotion;

  useEffect(() => {
    if (isPaused) return;
    const timer = window.setInterval(goToNext, AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [isPaused, goToNext]);

  const handleSwipeStart = (clientX: number) => {
    dragStartXRef.current = clientX;
    didDragRef.current = false;
    setIsInteracting(true);
  };

  const handleSwipeMove = (clientX: number) => {
    if (dragStartXRef.current === null) return;
    if (Math.abs(clientX - dragStartXRef.current) >= DRAG_SUPPRESS_THRESHOLD_PX) {
      didDragRef.current = true;
    }
  };

  const handleSwipeEnd = (clientX: number) => {
    if (dragStartXRef.current === null) {
      setIsInteracting(false);
      return;
    }
    const deltaX = clientX - dragStartXRef.current;
    dragStartXRef.current = null;
    pointerIdRef.current = null;
    setIsInteracting(false);

    if (Math.abs(deltaX) >= SWIPE_THRESHOLD_PX) {
      didDragRef.current = true;
      if (deltaX < 0) {
        goToNext();
      } else {
        goToPrev();
      }
    }
  };

  const handleCtaClick = (categoryFilter: string) => {
    if (
      categoryFilter !== 'All' &&
      availableCategories &&
      availableCategories.length > 0 &&
      !availableCategories.includes(categoryFilter)
    ) {
      onSelectCategory('All');
      return;
    }
    onSelectCategory(categoryFilter);
  };

  const activeSlide = PROMO_SLIDES[activeIndex] ?? PROMO_SLIDES[0]!;

  return (
    <section
      data-testid="hero-ad-carousel"
      aria-roledescription="carousel"
      aria-label="StarsGlu Cafe Featured Promotions"
      tabIndex={0}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsFocusedWithin(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsFocusedWithin(false);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          goToPrev();
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          goToNext();
        }
      }}
      onTouchStart={(e) => {
        const touch = e.touches[0];
        if (e.touches.length === 1 && touch) {
          handleSwipeStart(touch.clientX);
        }
      }}
      onTouchMove={(e) => {
        const touch = e.touches[0];
        if (e.touches.length === 1 && touch) {
          handleSwipeMove(touch.clientX);
        }
      }}
      onTouchEnd={(e) => {
        const touch = e.changedTouches[0];
        if (e.changedTouches.length > 0 && touch) {
          handleSwipeEnd(touch.clientX);
        } else {
          setIsInteracting(false);
        }
      }}
      onPointerDown={(e) => {
        if (e.pointerType === 'touch') return;
        if (e.button !== 0) return;
        pointerIdRef.current = e.pointerId;
        handleSwipeStart(e.clientX);
      }}
      onPointerMove={(e) => {
        if (e.pointerType === 'touch' || pointerIdRef.current !== e.pointerId) return;
        handleSwipeMove(e.clientX);
      }}
      onPointerUp={(e) => {
        if (e.pointerType === 'touch' || pointerIdRef.current !== e.pointerId) return;
        handleSwipeEnd(e.clientX);
      }}
      onPointerCancel={() => {
        dragStartXRef.current = null;
        pointerIdRef.current = null;
        setIsInteracting(false);
      }}
      onClickCapture={(e) => {
        if (didDragRef.current) {
          e.preventDefault();
          e.stopPropagation();
          didDragRef.current = false;
        }
      }}
      className="relative overflow-hidden rounded-2xl bg-storm-green text-text-inverse border border-storm-green shadow-sm select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-vivid-cyan"
    >
      <div className="px-4 py-4 sm:px-6 sm:py-5 min-h-[156px] sm:min-h-[164px] flex items-center justify-between gap-4">
        <div
          key={activeSlide.id}
          data-testid={`hero-slide-${activeIndex}`}
          className="min-w-0 flex-1 space-y-2 pr-2"
        >
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-vivid-cyan text-text-on-cyan text-[11px] font-bold tracking-wide uppercase">
            <Sparkles className="w-3 h-3 shrink-0" strokeWidth={2} aria-hidden="true" />
            <span>{activeSlide.badge}</span>
          </div>

          <h2 className="font-display text-lg sm:text-2xl font-bold text-text-inverse leading-tight">
            {activeSlide.title}
          </h2>

          <p className="text-xs sm:text-sm text-text-inverse/85 max-w-xl leading-relaxed line-clamp-2">
            {activeSlide.subtitle}
          </p>

          <div className="pt-0.5 flex items-center gap-2">
            <button
              type="button"
              data-testid="hero-slide-cta"
              onClick={() => handleCtaClick(activeSlide.categoryFilter)}
              className="inline-flex items-center justify-center min-h-[36px] px-4 rounded-full bg-vivid-cyan text-text-on-cyan text-xs font-bold hover:brightness-95 transition cursor-pointer"
            >
              {activeSlide.ctaLabel}
            </button>
          </div>
        </div>

        <div className="hidden xs:flex sm:flex items-center">
          <SlideArtwork variant={activeSlide.accentVariant} />
        </div>
      </div>

      {/* Bottom controls: Prev/Next + Dots */}
      <div className="px-4 pb-3 sm:px-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5" role="group" aria-label="Slide indicators">
          {PROMO_SLIDES.map((slide, idx) => {
            const isCurrent = idx === activeIndex;
            return (
              <button
                key={slide.id}
                type="button"
                data-testid={`hero-dot-${idx}`}
                aria-label={`Go to slide ${idx + 1}: ${slide.title}`}
                aria-current={isCurrent ? 'true' : undefined}
                onClick={() => setActiveIndex(idx)}
                className={`h-2.5 rounded-full transition-all duration-200 cursor-pointer ${
                  isCurrent
                    ? 'w-7 bg-vivid-cyan'
                    : 'w-2.5 bg-surface/40 hover:bg-surface/70'
                }`}
              />
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="hero-prev-button"
            aria-label="Previous promotion slide"
            onClick={goToPrev}
            className="w-8 h-8 rounded-full bg-surface/15 hover:bg-surface/25 text-text-inverse inline-flex items-center justify-center transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
          </button>
          <button
            type="button"
            data-testid="hero-next-button"
            aria-label="Next promotion slide"
            onClick={goToNext}
            className="w-8 h-8 rounded-full bg-surface/15 hover:bg-surface/25 text-text-inverse inline-flex items-center justify-center transition-colors cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
