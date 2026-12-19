import { Worker, type Job } from 'bullmq';
import { ulid } from 'ulid';
import { config } from '../config.js';
import { getRedis } from '../redis.js';
import { QUEUE_CHAPTER, type ChapterJob } from '../queues.js';
import { scrapeChapterContent } from '../scraper.js';
import { ZonatmoProvider } from '../sources/zonatmo.js';
import { CapibaraProvider } from '../sources/capibara.js';
import {
  getChapter,
  findSeriesById,
  setChapterStatus,
  replacePages,
  type NewPage,
} from '../repo.js';

async function getChapterImages(chapter: {
  sourceChapterId: string | null;
  sourceUrl: string;
}, series: {
  sourceName: string;
  sourceId: string | null;
}): Promise<string[]> {
  if (
    series.sourceName.includes('zonatmo') &&
    series.sourceId &&
    chapter.sourceChapterId
  ) {
    return new ZonatmoProvider().fetchChapterImages({
      externalId: chapter.sourceChapterId,
      sourceUrl: chapter.sourceUrl,
      seriesExternalId: series.sourceId,
    });
  }
  if (series.sourceName.includes('capibaratraductor') && series.sourceId) {
    return new CapibaraProvider().fetchChapterImages({
      externalId: chapter.sourceChapterId ?? '',
      sourceUrl: chapter.sourceUrl,
      seriesExternalId: series.sourceId,
    });
  }
  return (await scrapeChapterContent(chapter.sourceUrl)).images;
}

export function startChapterWorker(): Worker<ChapterJob> {
  const worker = new Worker<ChapterJob>(
    QUEUE_CHAPTER,
    async (job: Job<ChapterJob>, token?: string) => {
      const { chapterId } = job.data;
      const ch = await getChapter(chapterId);
      if (!ch) throw new Error(`chapter ${chapterId} not found`);
      const ser = await findSeriesById(ch.seriesId);
      if (!ser) throw new Error(`series ${ch.seriesId} not found`);

      await setChapterStatus(chapterId, 'downloading');
      console.log(
        `[chapter] ${ser.slug} c${ch.number} ← ${ch.sourceUrl}`,
      );

      const images = await getChapterImages(ch, ser);
      if (images.length === 0) {
        await setChapterStatus(chapterId, 'failed', {
          error: 'no images extracted',
        });
        throw new Error(`no images for ${ch.sourceUrl}`);
      }

      const successful: NewPage[] = images.map((sourceUrl, idx) => ({
        id: ulid(),
        chapterId,
        idx,
        storagePath: null,
        sourceUrl,
      }));

      if (token) {
        try {
          await job.extendLock(token, 300_000);
        } catch {
          // Lock loss is handled by BullMQ's stalled-job recovery.
        }
      }

      await replacePages(chapterId, successful);
      await setChapterStatus(chapterId, 'completed', {
        pageCount: successful.length,
      });

      return {
        chapterId,
        pages: successful.length,
        failed: 0,
      };
    },
    {
      connection: getRedis(),
      concurrency: config.concurrency.chapter,
      lockDuration: 300_000,
      stalledInterval: 30_000,
      maxStalledCount: 2,
    },
  );

  worker.on('failed', (job, err) => {
    console.error(`[chapter] failed ${job?.id}: ${err.message}`);
  });
  worker.on('completed', (job, res) => {
    console.log(`[chapter] done ${job.id}`, res);
  });

  return worker;
}
