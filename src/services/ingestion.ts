import Parser from 'rss-parser';
import { prisma } from '../lib/prisma';
import { NEWS_SOURCES } from '../config/sources';
import { createContentHash } from '../utils/hash';
import { stripHtml } from '../utils/text';

interface SourceIngestionResult {
  source: string;
  fetched: number;
  inserted: number;
  skipped: number;
  error?: string;
}

export interface IngestionResult {
  sources: SourceIngestionResult[];
  totalFetched: number;
  totalInserted: number;
  totalSkipped: number;
  totalErrors: number;
}

type RssItem = {
  title?: string;
  link?: string;
  guid?: string;
  isoDate?: string;
  pubDate?: string;
  content?: string;
  contentSnippet?: string;
  summary?: string;
  enclosure?: { url?: string };
  [key: string]: unknown;
};

function extractImageUrl(item: RssItem): string | null {
  if (item.enclosure && typeof item.enclosure.url === 'string') {
    return item.enclosure.url;
  }

  const mediaContent = item['media:content'];
  if (
    mediaContent &&
    typeof mediaContent === 'object' &&
    typeof (mediaContent as { url?: string }).url === 'string'
  ) {
    return (mediaContent as { url: string }).url;
  }

  const mediaThumbnail = item['media:thumbnail'];
  if (
    mediaThumbnail &&
    typeof mediaThumbnail === 'object' &&
    typeof (mediaThumbnail as { url?: string }).url === 'string'
  ) {
    return (mediaThumbnail as { url: string }).url;
  }

  return null;
}

function extractOriginalText(item: RssItem): string {
  const raw = item.content || item.contentSnippet || item.summary || item.title || '';
  return stripHtml(raw);
}

function parsePublishedAt(item: RssItem): Date {
  const raw = item.isoDate || item.pubDate;
  const parsed = raw ? new Date(raw) : new Date();

  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

async function ingestSource(source: { name: string; url: string }): Promise<SourceIngestionResult> {
  const parser = new Parser({
    timeout: 15000,
    headers: {
      'User-Agent': 'NewsMood/1.0 (news-mood backend)'
    }
  });

  const feed = await parser.parseURL(source.url);
  const items = feed.items ?? [];

  let inserted = 0;
  let skipped = 0;

  for (const item of items) {
    const title = item.title?.trim();
    const sourceUrl = item.link?.trim() || item.guid?.trim();

    if (!title || !sourceUrl) {
      skipped += 1;
      continue;
    }

    const contentHash = createContentHash(sourceUrl);
    const existing = await prisma.news.findUnique({ where: { contentHash } });

    if (existing) {
      skipped += 1;
      continue;
    }

    const originalText = extractOriginalText(item);
    const publishedAt = parsePublishedAt(item);
    const imageUrl = extractImageUrl(item);

    await prisma.news.create({
      data: {
        title,
        originalText,
        sourceName: source.name,
        sourceUrl,
        publishedAt,
        fetchedAt: new Date(),
        imageUrl,
        contentHash
      }
    });

    inserted += 1;
  }

  return {
    source: source.name,
    fetched: items.length,
    inserted,
    skipped
  };
}

export async function ingestNews(): Promise<IngestionResult> {
  const results = await Promise.allSettled(
    NEWS_SOURCES.map((source) => ingestSource(source))
  );

  const sourceResults: SourceIngestionResult[] = results.map((result, index) => {
    const source = NEWS_SOURCES[index];

    if (result.status === 'fulfilled') {
      return result.value;
    }

    return {
      source: source.name,
      fetched: 0,
      inserted: 0,
      skipped: 0,
      error: result.reason instanceof Error ? result.reason.message : String(result.reason)
    };
  });

  return {
    sources: sourceResults,
    totalFetched: sourceResults.reduce((sum, r) => sum + r.fetched, 0),
    totalInserted: sourceResults.reduce((sum, r) => sum + r.inserted, 0),
    totalSkipped: sourceResults.reduce((sum, r) => sum + r.skipped, 0),
    totalErrors: sourceResults.filter((r) => r.error !== undefined).length
  };
}