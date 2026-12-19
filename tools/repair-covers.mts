/**
 * Repairs broken series covers.
 *
 *   npx tsx tools/repair-covers.mts            # dry run, writes the plan to tools/data/
 *   npx tsx tools/repair-covers.mts --apply    # writes cover_source_url in the DB
 *
 * A cover counts as broken when it is missing, answers 404/410, or its host no longer resolves.
 * Replacement order: Capibara API (current imageUrl) → the same file name in zonatmo.to's uploads
 * → zonatmo.to search (same slug or title) → AniList (exact title only; looser matches were
 * rolled back before, see rollback-bad-banners.mts).
 * A gone cover with no replacement is set to null so the UI shows the placeholder.
 * series.updated_at is not touched, so "recently updated" ordering stays as it was.
 */
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { CapibaraProvider } from '../apps/ingestor/src/sources/capibara.js';
import { closePgDb, getPgDb, pgSchema } from '../packages/db/src/index.js';

const { series } = pgSchema;
const OUT_DIR = join(process.cwd(), 'tools', 'data');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)';
// Browsers send the site origin as Referer; some image hosts check it.
const SITE = 'https://yomiru-manga.onilabs-dev.workers.dev/';
const ZONATMO_LIST = 'https://zonatmo.to/wp-api/api/listing/manga';
const ZONATMO_UPLOADS = 'https://zonatmo.to/wp-content/uploads';
const ANILIST = 'https://graphql.anilist.co';

type Row = {
  id: string;
  slug: string;
  title: string;
  altTitles: string[];
  sourceName: string;
  sourceId: string | null;
  coverSourceUrl: string | null;
};
type Probe = 'ok' | 'gone' | 'unknown';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const norm = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Spaces calls to one host at least `ms` apart, across concurrent workers. */
function gate(ms: number) {
  let next = 0;
  return async () => {
    const now = Date.now();
    const wait = Math.max(0, next - now);
    next = Math.max(now, next) + ms;
    if (wait) await sleep(wait);
  };
}
const capibaraGate = gate(200);
const zonatmoGate = gate(250);
const anilistGate = gate(800);

async function probe(url: string | null): Promise<Probe> {
  if (!url) return 'gone';
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Referer: SITE },
      signal: AbortSignal.timeout(12_000),
    });
    await res.body?.cancel();
    if (res.ok && (res.headers.get('content-type') ?? '').startsWith('image/')) return 'ok';
    return res.status === 404 || res.status === 410 ? 'gone' : 'unknown';
  } catch (err) {
    const code = (err as { cause?: { code?: string } }).cause?.code;
    return code === 'ENOTFOUND' ? 'gone' : 'unknown';
  }
}

const capibara = new CapibaraProvider();
async function fromCapibara(row: Row): Promise<string | null> {
  if (row.sourceName !== 'capibaratraductor.com' || !row.sourceId?.includes('/')) return null;
  await capibaraGate();
  const { series: found } = await capibara.fetchSeriesDetails(row.sourceId);
  return found.coverUrl ?? null;
}

// zonatmo moved otakuteca.com's covers to wp-content/uploads/YYYY/MM/ keeping each file name
// (479 of the 496 covers matched by title in the first dry run). Most frequent folders first.
const UPLOAD_FOLDERS = ['2025/12', '2025/11', '2026/02', '2026/01', '2026/03'];
const uploadsGate = gate(80);
async function fromZonatmoFile(row: Row): Promise<string | null> {
  if (!row.coverSourceUrl?.includes('otakuteca.com/')) return null;
  const file = row.coverSourceUrl.split('/').pop();
  for (const folder of UPLOAD_FOLDERS) {
    await uploadsGate();
    const url = `${ZONATMO_UPLOADS}/${folder}/${file}`;
    if ((await probe(url)) === 'ok') return url;
  }
  return null;
}

async function fromZonatmo(row: Row): Promise<string | null> {
  await zonatmoGate();
  const res = await fetch(`${ZONATMO_LIST}?search=${encodeURIComponent(row.title)}`, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as {
    data?: { items?: Array<{ slug: string; title: string; cover: string | null }> };
  };
  const want = norm(row.title);
  const hit = (body.data?.items ?? []).find(
    (i) => i.cover && (i.slug === row.slug || norm(i.title) === want),
  );
  if (!hit?.cover) return null;
  if (hit.cover.startsWith('http')) return hit.cover;
  return `${ZONATMO_UPLOADS}${hit.cover.startsWith('/') ? '' : '/'}${hit.cover}`;
}

const ANILIST_QUERY = `query ($s: String) { Page(perPage: 5) { media(search: $s, type: MANGA) {
  title { romaji english native } synonyms coverImage { extraLarge large } } } }`;

async function fromAnilist(row: Row): Promise<string | null> {
  const wanted = new Set([row.title, ...row.altTitles].map(norm).filter((t) => t.length >= 4));
  if (wanted.size === 0) return null;
  for (let attempt = 0; attempt < 3; attempt++) {
    await anilistGate();
    const res = await fetch(ANILIST, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query: ANILIST_QUERY, variables: { s: row.title } }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 429) {
      await sleep(Number(res.headers.get('retry-after') ?? 60) * 1000);
      continue;
    }
    if (!res.ok) return null;
    const media = ((await res.json()) as {
      data?: { Page?: { media?: Array<{
        title: Record<string, string | null>;
        synonyms: string[] | null;
        coverImage: { extraLarge: string | null; large: string | null };
      }> } };
    }).data?.Page?.media ?? [];
    const hit = media.find((m) =>
      [...Object.values(m.title), ...(m.synonyms ?? [])].some((t) => t && wanted.has(norm(t))),
    );
    return hit ? hit.coverImage.extraLarge ?? hit.coverImage.large : null;
  }
  return null;
}

const ALL_SOURCES: Array<[string, (row: Row) => Promise<string | null>]> = [
  ['capibara', fromCapibara],
  ['zonatmo-file', fromZonatmoFile],
  ['zonatmo', fromZonatmo],
  ['anilist', fromAnilist],
];
// AniList allows ~30 requests a minute, so a full run with it takes hours:
// `--sources capibara,zonatmo` first, then `--sources anilist` for what is left.
const wantedSources = process.argv.includes('--sources')
  ? process.argv[process.argv.indexOf('--sources') + 1]?.split(',') ?? []
  : ALL_SOURCES.map(([name]) => name);
const SOURCES = ALL_SOURCES.filter(([name]) => wantedSources.includes(name));

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

const apply = process.argv.includes('--apply');
const db = getPgDb();
const rows: Row[] = await db
  .select({
    id: series.id,
    slug: series.slug,
    title: series.title,
    altTitles: series.altTitles,
    sourceName: series.sourceName,
    sourceId: series.sourceId,
    coverSourceUrl: series.coverSourceUrl,
  })
  .from(series);

const state = new Map<string, Probe>();
await pool(rows, 16, async (row) => {
  state.set(row.id, await probe(row.coverSourceUrl));
});
const broken = rows.filter((r) => state.get(r.id) !== 'ok');
console.log(`[covers] ${rows.length} series, ${broken.length} not loading`);

const log: Array<{ id: string; slug: string; before: string | null; after: string | null; via: string }> = [];
let done = 0;
await pool(broken, 6, async (row) => {
  let after: string | null = null;
  let via = 'none';
  for (const [name, find] of SOURCES) {
    try {
      const candidate = await find(row);
      if (candidate && candidate !== row.coverSourceUrl && (await probe(candidate)) === 'ok') {
        after = candidate;
        via = name;
        break;
      }
    } catch {
      // try the next source
    }
  }
  // Keep a URL we could not prove dead; only clear covers that are gone.
  if (!after && state.get(row.id) !== 'gone') via = 'kept';
  else if (after !== row.coverSourceUrl && apply) {
    await db.update(series).set({ coverSourceUrl: after }).where(eq(series.id, row.id));
  }
  log.push({ id: row.id, slug: row.slug, before: row.coverSourceUrl, after: via === 'kept' ? row.coverSourceUrl : after, via });
  if (++done % 100 === 0) console.log(`[covers] ${done}/${broken.length}`);
});

mkdirSync(OUT_DIR, { recursive: true });
const file = join(OUT_DIR, `repair-covers-${apply ? 'applied' : 'plan'}-${Date.now()}.json`);
writeFileSync(file, JSON.stringify(log, null, 2));
const summary = log.reduce<Record<string, number>>((acc, r) => ((acc[r.via] = (acc[r.via] ?? 0) + 1), acc), {});
console.log(`[covers] ${apply ? 'applied' : 'dry run'}:`, summary, `→ ${file}`);
await closePgDb();
