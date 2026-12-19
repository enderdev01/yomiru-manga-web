import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import LightningLoader from './LightningLoader';

interface Suggestion {
  slug: string;
  title: string;
  coverUrl: string;
  chapters: number;
  year: number | null;
  alias: string | null;
}

interface Props {
  /** Pressing "/" anywhere on the page focuses this field. Only header instances set it. */
  shortcut?: boolean;
  className?: string;
}

const MIN_CHARS = 2;
const PLACEHOLDER = '/placeholder-cover.svg';

const chaptersLabel = (n: number) => (n === 1 ? '1 capítulo' : `${n.toLocaleString('es')} capítulos`);

export default function SearchBar({ shortcut = false, className = '' }: Props) {
  const id = useId();
  const inputId = `${id}-input`;
  const listId = `${id}-list`;
  const optionId = (i: number) => `${id}-opt-${i}`;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Suggestion[]>([]);
  const [settled, setSettled] = useState(''); // the query the shown results belong to
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const trimmed = query.trim();
  const hasQuery = trimmed.length >= MIN_CHARS;
  const showList = open && hasQuery && results.length > 0;
  const showEmpty = open && hasQuery && !loading && settled === trimmed && results.length === 0;
  const seeAllIndex = results.length; // the last option opens the full results page
  const seeAllHref = `/mangas?q=${encodeURIComponent(trimmed)}`;

  useEffect(() => {
    // Text typed before hydration is in the DOM but not in state: pick it up and search.
    const typed = inputRef.current?.value;
    if (typed) {
      setQuery(typed);
      if (document.activeElement === inputRef.current) setOpen(true);
      return;
    }
    // On the catalog page, show what was searched, without opening suggestions.
    if (location.pathname !== '/mangas') return;
    const q = new URLSearchParams(location.search).get('q');
    if (q) setQuery(q);
  }, []);

  useEffect(() => {
    if (!hasQuery) {
      setResults([]);
      setSettled('');
      setLoading(false);
      return;
    }
    // Abort the previous request so a slow answer never replaces a newer one.
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search.json?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        setResults(res.ok ? await res.json() : []);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setResults([]);
      }
      setSettled(trimmed);
      setActive(-1);
      setLoading(false);
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, hasQuery]);

  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  useEffect(() => {
    if (!shortcut) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement;
      if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      const input = inputRef.current;
      // The header renders one field per breakpoint; only the visible one answers.
      if (!input || input.offsetParent === null) return;
      e.preventDefault();
      input.focus();
      input.select();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [shortcut]);

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    const count = results.length + 1;
    if (e.key === 'ArrowDown' && hasQuery && results.length) {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % count);
    } else if (e.key === 'ArrowUp' && hasQuery && results.length) {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i <= 0 ? count - 1 : i - 1));
    } else if (e.key === 'Enter' && showList && active >= 0) {
      // Click the option itself so the page loader and normal link handling still run.
      e.preventDefault();
      document.getElementById(optionId(active))?.click();
    } else if (e.key === 'Escape' && (showList || showEmpty)) {
      e.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  }

  const announcement = !open || !hasQuery || loading || settled !== trimmed
    ? ''
    : results.length
      ? `${results.length === 1 ? '1 sugerencia' : `${results.length} sugerencias`}. Usa las flechas para elegir.`
      : `Sin resultados para ${trimmed}.`;

  return (
    <div ref={rootRef} className={`relative w-full ${className}`}>
      <form role="search" action="/mangas" method="GET" onSubmit={() => setOpen(false)}>
        <label htmlFor={inputId} className="sr-only">Buscar manga</label>
        <svg
          className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
        </svg>
        <input
          ref={inputRef}
          id={inputId}
          type="search"
          name="q"
          value={query}
          maxLength={100}
          placeholder="Busca por título o alias…"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={showList ? listId : undefined}
          aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="search"
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className="h-10 w-full rounded-full border border-zinc-800 bg-zinc-900 pl-11 pr-12 text-sm font-medium text-white placeholder:text-zinc-400 transition-colors focus:border-accent/60 focus:outline-none focus:ring-2 focus:ring-accent/25 [@media(pointer:coarse)]:text-base"
        />
        <span className="pointer-events-none absolute right-4 top-1/2 flex -translate-y-1/2 items-center">
          {loading ? (
            <LightningLoader size={18} />
          ) : (
            shortcut && !query && (
              <kbd
                aria-hidden="true"
                className="hidden h-5 min-w-5 items-center justify-center rounded border border-zinc-700 px-1 font-sans text-[11px] font-semibold text-zinc-400 [@media(pointer:fine)]:flex"
              >
                /
              </kbd>
            )
          )}
        </span>
      </form>

      <p className="sr-only" aria-live="polite">{announcement}</p>

      {(showList || showEmpty) && (
        <div className="absolute left-0 right-0 top-full z-50 mt-2 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl shadow-black/60">
          {showList ? (
            <ul
              id={listId}
              role="listbox"
              aria-label="Sugerencias"
              className="max-h-[min(30rem,70dvh)] overflow-y-auto overscroll-contain py-1.5"
            >
              {results.map((r, i) => (
                <li key={r.slug} role="presentation">
                  <a
                    id={optionId(i)}
                    href={`/manga/${r.slug}`}
                    role="option"
                    aria-selected={i === active}
                    tabIndex={-1}
                    onPointerMove={() => active !== i && setActive(i)}
                    className={`mx-1.5 flex min-h-[60px] touch-manipulation items-start gap-3 rounded-xl px-2.5 py-2 ${i === active ? 'bg-accent/15 ring-1 ring-inset ring-accent/60' : ''}`}
                  >
                    <img
                      src={r.coverUrl}
                      alt=""
                      width={36}
                      height={54}
                      decoding="async"
                      className="h-[54px] w-9 flex-shrink-0 rounded-md bg-zinc-800 object-cover outline outline-1 -outline-offset-1 outline-white/10"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (!img.src.endsWith(PLACEHOLDER)) img.src = PLACEHOLDER;
                      }}
                    />
                    <span className="min-w-0 flex-1 pt-0.5">
                      <span className="line-clamp-2 break-words text-sm font-semibold leading-snug text-zinc-100">
                        {r.title}
                      </span>
                      {r.alias && (
                        <span className="mt-0.5 block truncate text-xs text-zinc-400" title={r.alias}>
                          También: {r.alias}
                        </span>
                      )}
                      <span className="mt-0.5 block text-xs tabular-nums text-zinc-400">
                        {chaptersLabel(r.chapters)}
                        {r.year ? ` · ${r.year}` : ''}
                      </span>
                    </span>
                  </a>
                </li>
              ))}
              <li role="presentation" className="mt-1 border-t border-zinc-800 pt-1">
                <a
                  id={optionId(seeAllIndex)}
                  href={seeAllHref}
                  role="option"
                  aria-selected={active === seeAllIndex}
                  tabIndex={-1}
                  onPointerMove={() => active !== seeAllIndex && setActive(seeAllIndex)}
                  className={`mx-1.5 flex min-h-11 touch-manipulation items-center gap-2 rounded-xl px-2.5 text-sm font-semibold text-accent ${active === seeAllIndex ? 'bg-accent/15 ring-1 ring-inset ring-accent/60' : ''}`}
                >
                  <span className="min-w-0 truncate">Ver todos los resultados para “{trimmed}”</span>
                  <svg className="h-4 w-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 12h14m-6-6 6 6-6 6" />
                  </svg>
                </a>
              </li>
            </ul>
          ) : (
            <div className="px-4 py-3.5">
              <p className="break-words text-sm font-semibold text-zinc-100">Sin resultados para “{trimmed}”</p>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                Revisa la ortografía o prueba con el título original o en inglés.
              </p>
              <a
                href="/mangas"
                className="mt-2.5 inline-flex min-h-9 items-center text-sm font-semibold text-accent underline-offset-4 hover:underline focus-visible:rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Explorar el catálogo
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
