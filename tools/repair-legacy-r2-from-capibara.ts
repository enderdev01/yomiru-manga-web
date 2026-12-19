import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { CapibaraProvider } from '../apps/ingestor/src/sources/capibara.js';
import {
  setChapterStatus,
  upsertChapter,
} from '../apps/ingestor/src/repo.js';
import { closePgDb, getPgDb, pgSchema } from '../packages/db/src/index.js';

const OUT_DIR = join(process.cwd(), 'tools', 'data');
const PAGE_FETCH_CONCURRENCY = 4;
const PACE_MS = 150;

interface MatchedEntry {
  seriesId: string;
  title: string;
  externalId: string;
}

interface LegacyChapter {
  id: string;
  number: number;
  language: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function readArg(name: string): string | null {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] ?? null : null;
}

async function getRepairableEntries(entries: MatchedEntry[]): Promise<MatchedEntry[]> {
  const result = await getPgDb().execute<{ series_id: string }>(sql`
    SELECT DISTINCT ${pgSchema.chapters.seriesId} AS series_id
    FROM ${pgSchema.chapters}
    INNER JOIN ${pgSchema.pages}
      ON ${pgSchema.pages.chapterId} = ${pgSchema.chapters.id}
    WHERE ${pgSchema.pages.storagePath} IS NOT NULL
  `);
  const rows = (result as unknown as { rows?: Array<{ series_id: string }> }).rows
    ?? (result as unknown as Array<{ series_id: string }>);
  const ids = new Set((Array.isArray(rows) ? rows : []).map((row) => row.series_id));
  return entries.filter((entry) => ids.has(entry.seriesId));
}

async function getLegacyChapters(seriesId: string): Promise<LegacyChapter[]> {
  const result = await getPgDb().execute<LegacyChapter>(sql`
    SELECT DISTINCT
      ${pgSchema.chapters.id} AS id,
      ${pgSchema.chapters.number} AS number,
      ${pgSchema.chapters.language} AS language
    FROM ${pgSchema.chapters}
    INNER JOIN ${pgSchema.pages}
      ON ${pgSchema.pages.chapterId} = ${pgSchema.chapters.id}
    WHERE ${pgSchema.chapters.seriesId} = ${seriesId}
      AND ${pgSchema.pages.storagePath} IS NOT NULL
    ORDER BY ${pgSchema.chapters.number}
  `);
  return ((result as unknown as { rows?: LegacyChapter[] }).rows
    ?? (result as unknown as LegacyChapter[]));
}

async function updatePageSourcesIfCountMatches(
  chapterId: string,
  imageUrls: string[],
): Promise<boolean> {
  const payload = JSON.stringify(imageUrls.map((sourceUrl, idx) => ({ idx, source_url: sourceUrl })));
  const result = await getPgDb().execute<{ idx: number }>(sql`
    WITH incoming AS (
      SELECT idx, source_url
      FROM jsonb_to_recordset(${payload}::jsonb)
        AS source_rows(idx integer, source_url text)
    ),
    existing AS (
      SELECT COUNT(*)::integer AS count
      FROM ${pgSchema.pages}
      WHERE ${pgSchema.pages.chapterId} = ${chapterId}
    )
    UPDATE ${pgSchema.pages} AS page
    SET source_url = incoming.source_url,
        storage_path = NULL
    FROM incoming, existing
    WHERE page.chapter_id = ${chapterId}
      AND page.idx = incoming.idx
      AND existing.count = ${imageUrls.length}
    RETURNING page.idx
  `);
  const rows = (result as unknown as { rows?: Array<{ idx: number }> }).rows
    ?? (result as unknown as Array<{ idx: number }>);
  return Array.isArray(rows) && rows.length === imageUrls.length;
}

async function repairSeries(
  provider: CapibaraProvider,
  entry: MatchedEntry,
  apply: boolean,
): Promise<{ repaired: number; missing: number; pages: number }> {
  const [legacy, details] = await Promise.all([
    getLegacyChapters(entry.seriesId),
    provider.fetchSeriesDetails(entry.externalId),
  ]);
  const remoteByNumber = new Map(details.chapters.map((chapter) => [Number(chapter.number), chapter]));
  const targets = legacy.flatMap((chapter) => {
    const remote = remoteByNumber.get(Number(chapter.number));
    return remote ? [{ chapter, remote }] : [];
  });

  if (!apply) {
    return { repaired: targets.length, missing: legacy.length - targets.length, pages: 0 };
  }

  let repaired = 0;
  let pages = 0;
  for (let index = 0; index < targets.length; index += PAGE_FETCH_CONCURRENCY) {
    const batch = targets.slice(index, index + PAGE_FETCH_CONCURRENCY);
    const results = await Promise.allSettled(batch.map(async ({ chapter, remote }) => {
      const imageUrls = await provider.fetchChapterImages({
        externalId: remote.externalId,
        sourceUrl: remote.sourceUrl,
        seriesExternalId: entry.externalId,
      });
      if (imageUrls.length === 0) throw new Error('no images');

      const updated = await updatePageSourcesIfCountMatches(chapter.id, imageUrls);
      if (!updated) throw new Error('page count changed; skipped without modifying data');

      const saved = await upsertChapter({
        id: chapter.id,
        seriesId: entry.seriesId,
        number: remote.number,
        title: remote.title,
        language: chapter.language,
        sourceUrl: remote.sourceUrl,
        sourceChapterId: remote.externalId,
        publishedAt: remote.publishedAt ?? undefined,
      });
      await setChapterStatus(saved.id, 'completed', { pageCount: imageUrls.length });
      return imageUrls.length;
    }));

    for (const result of results) {
      if (result.status === 'fulfilled') {
        repaired += 1;
        pages += result.value;
      } else {
        console.warn(`[repair] ${entry.title}: ${String(result.reason)}`);
      }
    }
    await sleep(PACE_MS);
  }

  if (repaired > 0) {
    await getPgDb().update(pgSchema.series)
      .set({
        coverPath: null,
        coverSourceUrl: details.series.coverUrl,
        updatedAt: new Date(),
      })
      .where(eq(pgSchema.series.id, entry.seriesId));
  }

  return { repaired, missing: legacy.length - targets.length, pages };
}

async function main() {
  const apply = process.argv.includes('--apply');
  const only = readArg('--only')?.toLowerCase();
  const explicitSeriesId = readArg('--series-id');
  const explicitExternalId = readArg('--external-id');
  const explicitTitle = readArg('--title');
  const limit = Number.parseInt(readArg('--limit') ?? '', 10);
  if ((explicitSeriesId && !explicitExternalId) || (!explicitSeriesId && explicitExternalId)) {
    throw new Error('--series-id and --external-id must be provided together');
  }

  let entries: MatchedEntry[];
  if (explicitSeriesId && explicitExternalId) {
    entries = [{
      seriesId: explicitSeriesId,
      externalId: explicitExternalId,
      title: explicitTitle ?? explicitExternalId,
    }];
  } else {
    const matched = JSON.parse(
      await readFile(join(OUT_DIR, 'capibara-matched.json'), 'utf8'),
    ) as MatchedEntry[];
    entries = await getRepairableEntries(matched);
  }
  if (only) {
    entries = entries.filter((entry) =>
      entry.title.toLowerCase().includes(only)
      || entry.externalId.toLowerCase().includes(only));
  }
  if (Number.isFinite(limit)) entries = entries.slice(0, limit);

  console.log(`[repair] mode=${apply ? 'apply' : 'dry-run'} series=${entries.length}`);
  const provider = new CapibaraProvider();
  let repaired = 0;
  let missing = 0;
  let pages = 0;

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    try {
      const result = await repairSeries(provider, entry, apply);
      repaired += result.repaired;
      missing += result.missing;
      pages += result.pages;
      console.log(
        `[repair] ${index + 1}/${entries.length} ${entry.title}: chapters=${result.repaired} missing=${result.missing} pages=${result.pages}`,
      );
    } catch (error) {
      console.warn(`[repair] ${entry.title} failed: ${(error as Error).message}`);
    }
    await sleep(PACE_MS);
  }

  console.log(`[repair] complete chapters=${repaired} missing=${missing} pages=${pages}`);
  if (!apply) console.log('[repair] no data changed; rerun with --apply to persist repairs');
}

main()
  .then(async () => {
    await closePgDb();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error('[repair] fatal:', error);
    try { await closePgDb(); } catch {}
    process.exit(1);
  });
