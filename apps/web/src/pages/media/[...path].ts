import type { APIRoute } from 'astro';
import { normalize } from 'node:path';
import { getLegacyMediaSourceUrl } from '../../lib/db';

export const GET: APIRoute = async ({ params, redirect }) => {
  const rawPath = (params.path as string | undefined) ?? '';
  const key = normalize(rawPath).replace(/^(\.\.(\/|\\|$))+/, '');
  if (!key || key === '.') return new Response('Not Found', { status: 404 });

  const sourceUrl = await getLegacyMediaSourceUrl(key);
  return sourceUrl
    ? redirect(sourceUrl, 302)
    : new Response('Not Found', { status: 404 });
};
