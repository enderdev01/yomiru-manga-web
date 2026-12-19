import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react';
import { formatStatus } from '../lib/labels';

export interface HeroSlide {
  slug: string;
  title: string;
  description: string | null;
  coverUrl: string;
  backgroundUrl?: string | null;
  source: string | null;
  rating: number | null;
  totalChapters: number | null;
  status: string | null;
}

interface Props {
  slides: HeroSlide[];
  intervalMs?: number;
}

export default function Hero({ slides, intervalMs = 7000 }: Props) {
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  // Explicit stop from the pause button or a reduced-motion preference; hover and touch only pause.
  const [stopped, setStopped] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const goBy = useCallback((delta: number) => {
    setIdx((i) => (i + delta + slides.length) % slides.length);
  }, [slides.length]);

  const goTo = useCallback((nextIdx: number) => {
    setIdx((nextIdx + slides.length) % slides.length);
  }, [slides.length]);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) setStopped(true);
  }, []);

  useEffect(() => {
    if (paused || stopped || slides.length <= 1) return;
    timerRef.current = setInterval(() => {
      goBy(1);
    }, intervalMs);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [goBy, paused, stopped, slides.length, intervalMs]);

  const onTouchStart = (event: TouchEvent<HTMLElement>) => {
    const touch = event.touches[0];
    if (!touch) return;
    setPaused(true);
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const onTouchEnd = (event: TouchEvent<HTMLElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    setPaused(false);
    if (!start || slides.length <= 1) return;

    const touch = event.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (absX < 40 || absX < absY * 1.2) return;
    goBy(dx < 0 ? 1 : -1);
  };

  const onTouchCancel = () => {
    touchStartRef.current = null;
    setPaused(false);
  };

  if (slides.length === 0) return null;
  const current = slides[idx];
  const currentStatus = formatStatus(current.status);
  const titleParts = current.title.split(' ');
  const isMultiWord = titleParts.length > 1;
  const titleHead = isMultiWord ? titleParts.slice(0, -1).join(' ') : current.title;
  const titleTail = isMultiWord ? titleParts[titleParts.length - 1] : '';

  return (
    <section
      className="relative h-[480px] sm:h-[600px] md:h-[680px] w-full bg-black overflow-hidden"
      aria-roledescription="carrusel"
      aria-label="Destacados"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPaused(false);
      }}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchCancel}
    >
      <div className="absolute inset-0">
        <img
          key={current.slug}
          src={current.backgroundUrl || current.coverUrl}
          alt=""
          aria-hidden="true"
          decoding="async"
          onError={(e) => {
            // Banner gone: fall back to the cover; cover gone too: drop the backdrop.
            const img = e.currentTarget;
            if (current.backgroundUrl && img.src !== new URL(current.coverUrl, location.href).href) img.src = current.coverUrl;
            else img.style.visibility = 'hidden';
          }}
          className="absolute inset-0 w-full h-full object-cover object-center md:blur-[1px] scale-105 opacity-60 transition-opacity duration-700"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-zinc-950 via-zinc-950/50 to-zinc-950/5" />
        <div className="absolute inset-0 bg-gradient-to-r from-zinc-950 via-zinc-950/45 to-zinc-950/10" />
        <div className="absolute inset-0 bg-black/10" />
      </div>

      <div className="relative z-10 h-full max-w-[1600px] mx-auto px-4 md:px-8 flex items-center">
        <div className="grid lg:grid-cols-12 gap-8 items-center w-full animate-fade-in motion-reduce:animate-none" key={current.slug}>
          <div className="lg:col-span-7 space-y-4 sm:space-y-6">
            <div className="space-y-1">
              <div className="flex items-center gap-2 mb-2">
                <span className="bg-accent text-zinc-950 font-black text-[10px] px-2 py-0.5 rounded uppercase tracking-widest">
                  Destacado
                </span>
                {current.source && (
                  <span className="text-accent font-bold text-[10px] uppercase tracking-[0.3em]">
                    {current.source.replace(/^www\./, '')}
                  </span>
                )}
                {currentStatus && (
                  <span className="text-[10px] uppercase tracking-widest text-zinc-400 font-bold">
                    · {currentStatus}
                  </span>
                )}
              </div>
              <h1 className="text-3xl sm:text-4xl md:text-5xl lg:text-6xl font-black text-white italic leading-tight tracking-tighter uppercase drop-shadow-2xl line-clamp-2">
                {titleHead}
                {titleTail && (
                  <span className="text-accent ml-2">{titleTail}</span>
                )}
              </h1>
            </div>

            <div className="flex items-center gap-4 text-xs">
              {current.rating != null && (
                <span className="text-zinc-100 font-semibold flex items-center gap-1">
                  <span className="text-accent">★</span>
                  {current.rating.toFixed(1)}
                </span>
              )}
              {current.totalChapters != null && current.totalChapters > 0 && (
                <span className="text-zinc-300 font-medium tabular-nums">
                  {current.totalChapters === 1 ? '1 capítulo' : `${current.totalChapters} capítulos`}
                </span>
              )}
            </div>

            {current.description && (
              <p className="text-zinc-300 text-base max-w-xl leading-relaxed line-clamp-2 md:line-clamp-3">
                {current.description}
              </p>
            )}

            <div className="flex items-center gap-3 pt-2">
              <a
                href={`/manga/${current.slug}`}
                className="bg-accent text-zinc-950 font-black uppercase tracking-widest min-h-12 px-8 rounded-xl inline-flex items-center gap-2 hover:bg-white transition-colors active:scale-[0.97] text-sm shadow-lg shadow-accent/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Ver serie
              </a>
            </div>
          </div>

          <div className="hidden lg:block lg:col-span-5 justify-self-end">
            <div className="relative w-[330px] h-[470px] rounded-2xl overflow-hidden shadow-[0_30px_70px_rgba(0,0,0,0.85)] border border-white/10 group transform rotate-2 hover:rotate-0 transition-all duration-500">
              <img
                src={current.coverUrl}
                alt={current.title}
                onError={(e) => {
                  const img = e.currentTarget;
                  if (!img.src.endsWith('/placeholder-cover.svg')) img.src = '/placeholder-cover.svg';
                }}
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent" />
              <div className="absolute bottom-4 left-4 right-4">
                <p className="text-white font-black italic text-lg drop-shadow-lg line-clamp-2">
                  {current.title}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {slides.length > 1 && (
        <div className="absolute bottom-4 right-4 sm:bottom-6 sm:right-8 z-20 flex items-center gap-2 sm:gap-4">
          <div className="flex mr-1 sm:mr-4">
            {slides.map((_, i) => (
              // 24px hit area around the 4px bar (WCAG 2.5.8 target size).
              <button
                key={i}
                type="button"
                onClick={() => goTo(i)}
                className="group/dot flex h-6 min-w-6 items-center justify-center px-1"
                aria-label={`Ir al destacado ${i + 1}`}
                aria-current={i === idx ? 'true' : undefined}
              >
                <span
                  className={`block h-1 rounded-full transition-[width,background-color] duration-500 ${
                    i === idx ? 'w-8 bg-accent' : 'w-2 bg-zinc-800 group-hover/dot:bg-zinc-600'
                  }`}
                />
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setStopped((v) => !v)}
              className="w-11 h-11 rounded-full border border-zinc-800 flex items-center justify-center text-zinc-300 hover:text-white hover:bg-zinc-800 hover:border-accent/40 transition-colors"
              aria-label={stopped ? 'Reanudar carrusel' : 'Pausar carrusel'}
            >
              {stopped ? (
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
              ) : (
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /></svg>
              )}
            </button>
            <button
              type="button"
              onClick={() => goBy(-1)}
              className="w-11 h-11 rounded-full border border-zinc-800 flex items-center justify-center text-zinc-300 hover:text-white hover:bg-zinc-800 hover:border-accent/40 transition-colors"
              aria-label="Destacado anterior"
            >
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
            </button>
            <button
              type="button"
              onClick={() => goBy(1)}
              className="w-11 h-11 rounded-full border border-zinc-800 flex items-center justify-center text-zinc-300 hover:text-white hover:bg-zinc-800 hover:border-accent/40 transition-colors"
              aria-label="Destacado siguiente"
            >
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
