import type { APIRoute } from 'astro';
import { eq } from 'drizzle-orm';
import { getPgDb, pgSchema } from '@yomiru/db';
import { isAdmin } from '../../../../lib/admin';
import { findBannerForSeries } from '../../../../lib/anilist';

const { series } = pgSchema;

export const POST: APIRoute = async ({ params, request, cookies, redirect }) => {
  if (!isAdmin(cookies)) return new Response('forbidden', { status: 403 });

  const slug = params.slug;
  if (!slug) return new Response('missing slug', { status: 400 });

  const db = getPgDb();
  const [row] = await db.select().from(series).where(eq(series.slug, slug)).limit(1);
  if (!row) return new Response('not found', { status: 404 });

  const asJson = request.headers.get('accept')?.includes('json');
  const form = await request.formData().catch(() => null);
  const redirectTo = (form?.get('redirect') as string | null) ?? `/manga/${slug}`;

  const alt = Array.isArray(row.altTitles) ? (row.altTitles as string[]) : [];
  const hit = await findBannerForSeries(row.title, alt);

  if (!hit?.bannerImage) {
    if (asJson) return Response.json({ ok: false, reason: 'no_banner' }, { status: 404 });
    return redirect(`${redirectTo}?banner=not_found`, 303);
  }

  await db.update(series).set({
    bannerPath: null,
    bannerSourceUrl: hit.bannerImage,
    updatedAt: new Date(),
  }).where(eq(series.id, row.id));

  if (asJson) return Response.json({ ok: true, bannerUrl: hit.bannerImage, anilistId: hit.anilistId });
  return redirect(`${redirectTo}?banner=ok`, 303);
};
