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
  enclosure?: { url?: string; type?: string };
  'media:content'?: {
    $?: { url?: string; width?: string; height?: string };
    url?: string;
    medium?: string;
  } | Array<{
    $?: { url?: string; width?: string; height?: string };
    url?: string;
    medium?: string;
  }>;
  'media:thumbnail'?: {
    $?: { url?: string; width?: string; height?: string };
    url?: string;
  } | Array<{
    $?: { url?: string; width?: string; height?: string };
    url?: string;
  }>;
  'media:group'?: {
    'media:content'?: Array<{ $?: { url?: string }; url?: string }>;
    'media:thumbnail'?: Array<{ $?: { url?: string }; url?: string }>;
  };
  [key: string]: unknown;
};

function extractImageUrl(item: RssItem): string | null {
  // 1. Проверяем enclosure
  if (item.enclosure?.url) {
    const url = item.enclosure.url;
    if (isImageUrl(url)) {
      return url;
    }
  }

  // 2. Проверяем media:content (с учетом $ структуры)
  const mediaContent = item['media:content'];
  if (mediaContent) {
    if (Array.isArray(mediaContent)) {
      for (const media of mediaContent) {
        const url = media?.$?.url || media?.url;
        if (url && isImageUrl(url)) {
          return url;
        }
      }
    } else {
      const url = mediaContent?.$?.url || mediaContent?.url;
      if (url && isImageUrl(url)) {
        return url;
      }
    }
  }

  // 3. Проверяем media:thumbnail (с учетом $ структуры)
  const mediaThumbnail = item['media:thumbnail'];
  if (mediaThumbnail) {
    if (Array.isArray(mediaThumbnail)) {
      for (const media of mediaThumbnail) {
        const url = media?.$?.url || media?.url;
        if (url && isImageUrl(url)) {
          return url;
        }
      }
    } else {
      const url = mediaThumbnail?.$?.url || mediaThumbnail?.url;
      if (url && isImageUrl(url)) {
        return url;
      }
    }
  }

  // 4. Проверяем media:group
  const mediaGroup = item['media:group'];
  if (mediaGroup) {
    const groupContent = mediaGroup['media:content'];
    if (groupContent && Array.isArray(groupContent)) {
      for (const media of groupContent) {
        const url = media?.$?.url || media?.url;
        if (url && isImageUrl(url)) {
          return url;
        }
      }
    }

    const groupThumbnail = mediaGroup['media:thumbnail'];
    if (groupThumbnail && Array.isArray(groupThumbnail)) {
      for (const media of groupThumbnail) {
        const url = media?.$?.url || media?.url;
        if (url && isImageUrl(url)) {
          return url;
        }
      }
    }
  }

  // 5. Извлекаем первую картинку из HTML content/summary
  const htmlContent = item.content || item.summary || '';
  if (htmlContent) {
    const imgMatch = htmlContent.match(/<img[^>]+src=["']([^"']+)["']/i);
    if (imgMatch && imgMatch[1] && isImageUrl(imgMatch[1])) {
      return imgMatch[1];
    }
  }

  return null;
}

function isImageUrl(url: string): boolean {
  if (!url) return false;
  
  const lowerUrl = url.toLowerCase();
  
  // Отсекаем явно не-картинки
  if (lowerUrl.includes('audio') || lowerUrl.includes('video')) {
    return false;
  }
  
  // Проверяем расширения
  const imageExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'];
  if (imageExtensions.some(ext => lowerUrl.includes(ext))) {
    return true;
  }
  
  return false;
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
    },
    customFields: {
      item: [
        ['media:content', 'media:content'],
        ['media:thumbnail', 'media:thumbnail'],
        ['media:group', 'media:group'],
        ['enclosure', 'enclosure']
      ]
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
    const imageUrl = extractImageUrl(item as RssItem);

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