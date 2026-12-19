import type { APIRoute } from 'astro';
import { searchSeries, getCoverUrl, toSearchSlug } from '../../lib/db';
import { readShowAdult } from '../../lib/nsfw';

const SUGGESTION_LIMIT = 8;

export const GET: APIRoute = async ({ url, cookies }) => {
  const q = url.searchParams.get('q')?.trim().slice(0, 100) ?? '';

  if (!q || q.length < 2) {
    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const showAdult = readShowAdult(cookies);
  const results = await searchSeries(q, SUGGESTION_LIMIT, { showAdult });
  const wanted = toSearchSlug(q);
  const payload = results.map((s) => ({
    slug: s.slug,
    title: s.title,
    coverUrl: getCoverUrl(s),
    chapters: s.totalChapters,
    year: s.year,
    // When the hit came from an alternative title, show it so the result makes sense.
    alias: toSearchSlug(s.title).includes(wanted)
      ? null
      : (s.altTitles ?? []).find((t) => toSearchSlug(t).includes(wanted)) ?? null,
  }));

  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
};
