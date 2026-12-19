import { useEffect, useId, useMemo, useState } from 'react';

export interface ChapterItem {
  number: number;
  title: string | null;
  language: string;
  publishedAt?: string | null;
  downloadedAt?: string | null;
}

interface Props {
  /** Oldest first, as the database returns them. */
  chapters: ChapterItem[];
  slug: string;
  /** Server render time, so the server and the browser print the same relative dates. */
  now: number;
  step?: number;
}

const PROGRESS_KEY = 'yomiru:progress:v1';

function relativeDate(value: string | null | undefined, now: number) {
  if (!value) return '';
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return '';
  const diff = Math.max(0, now - time);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < hour) return `hace ${Math.max(1, Math.floor(diff / minute))} min`;
  if (diff < day) return `hace ${Math.floor(diff / hour)} h`;
  if (diff < 7 * day) return `hace ${Math.floor(diff / day)} d`;
  if (diff < 60 * day) return `hace ${Math.floor(diff / (7 * day))} sem`;
  return new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(time);
}

export default function ChapterList({ chapters, slug, now, step = 50 }: Props) {
  const inputId = useId();
  const [newestFirst, setNewestFirst] = useState(true);
  const [query, setQuery] = useState('');
  const [visible, setVisible] = useState(step);
  const [lastRead, setLastRead] = useState<number | null>(null);

  useEffect(() => {
    try {
      const list = JSON.parse(localStorage.getItem(PROGRESS_KEY) || '[]');
      const entry = Array.isArray(list) ? list.find((e) => e?.slug === slug) : null;
      if (entry && typeof entry.ch === 'number') setLastRead(entry.ch);
    } catch {}
  }, [slug]);

  const ordered = useMemo(() => (newestFirst ? [...chapters].reverse() : chapters), [chapters, newestFirst]);
  const q = query.trim().replace(',', '.');
  const filtered = q ? ordered.filter((ch) => String(ch.number).startsWith(q)) : ordered;
  const shown = filtered.slice(0, visible);
  const remaining = filtered.length - shown.length;

  if (chapters.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-white/10 py-12 text-center text-zinc-400">
        <p>Esta serie todavía no tiene capítulos para leer.</p>
      </div>
    );
  }

  const go = (n: number) => {
    window.location.href = `/manga/${slug}/${n}`;
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label htmlFor={inputId} className="sr-only">Ir al capítulo</label>
        <input
          id={inputId}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="go"
          placeholder="Ir al capítulo…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setVisible(step);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            const exact = filtered.find((ch) => String(ch.number) === q) ?? (filtered.length === 1 ? filtered[0] : null);
            if (exact) go(exact.number);
          }}
          className="h-11 min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-4 text-sm text-white placeholder:text-zinc-400 focus:border-accent/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 sm:max-w-xs [@media(pointer:coarse)]:text-base"
        />
        <div role="group" aria-label="Orden" className="inline-flex rounded-xl border border-zinc-800 bg-zinc-900 p-1">
          {[
            { label: 'Recientes', value: true },
            { label: 'Primeros', value: false },
          ].map((opt) => (
            <button
              key={opt.label}
              type="button"
              aria-pressed={newestFirst === opt.value}
              onClick={() => {
                setNewestFirst(opt.value);
                setVisible(step);
              }}
              className={`min-h-9 rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                newestFirst === opt.value ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className="rounded-xl border border-zinc-800 px-4 py-6 text-center text-sm text-zinc-400">
          No hay un capítulo que empiece por “{q}”.
        </p>
      ) : (
        <ul className="divide-y divide-zinc-900 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950/70">
          {shown.map((ch) => {
            const label = `Capítulo ${ch.number}`;
            const title = ch.title && ch.title.trim().toLowerCase() !== label.toLowerCase() ? ch.title.trim() : null;
            const isLastRead = lastRead === ch.number;
            return (
              <li key={`${ch.number}-${ch.language}`}>
                <a
                  href={`/manga/${slug}/${ch.number}`}
                  className="group flex min-h-14 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-white/[0.04] focus-visible:bg-white/[0.06] focus-visible:outline-none"
                >
                  <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:gap-3">
                    <span className="flex-shrink-0 font-bold tabular-nums text-white group-hover:text-accent">{label}</span>
                    {title && <span className="truncate text-sm text-zinc-400">{title}</span>}
                  </span>
                  {isLastRead && (
                    <span className="flex-shrink-0 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent-300">
                      Último leído
                    </span>
                  )}
                  {ch.language && ch.language !== 'es' && (
                    <span className="flex-shrink-0 rounded bg-white/5 px-1.5 py-0.5 text-xs font-semibold uppercase text-zinc-400">
                      {ch.language}
                    </span>
                  )}
                  <span className="flex-shrink-0 text-xs tabular-nums text-zinc-400">
                    {relativeDate(ch.publishedAt || ch.downloadedAt, now)}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}

      {remaining > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => setVisible((v) => v + step)}
            className="min-h-11 rounded-full border border-zinc-700 px-6 text-sm font-semibold text-white transition-colors hover:border-accent/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            Mostrar {Math.min(step, remaining)} más
          </button>
          <button
            type="button"
            onClick={() => setVisible(filtered.length)}
            className="min-h-11 rounded-full px-4 text-sm text-zinc-400 transition-colors hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            Ver los {filtered.length}
          </button>
        </div>
      )}
    </div>
  );
}
