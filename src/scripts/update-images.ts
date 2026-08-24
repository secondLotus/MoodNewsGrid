import 'dotenv/config';
import Parser from 'rss-parser';
import { prisma } from '../lib/prisma';
import { NEWS_SOURCES } from '../config/sources';

async function main() {
  console.log('Updating image URLs (final version)...');
  let totalUpdated = 0;

  for (const source of NEWS_SOURCES) {
    try {
      console.log(`\nProcessing ${source.name}...`);
      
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
      console.log(`Fetched ${items.length} items`);

      let updatedForSource = 0;

      for (const item of items) {
        const sourceUrl = item.link?.trim() || item.guid?.trim();
        if (!sourceUrl) continue;

        const imageUrl = extractImageUrl(item);
        if (!imageUrl) continue;

        const news = await prisma.news.findFirst({
          where: { sourceUrl }
        });

        if (news && news.imageUrl !== imageUrl) {
          await prisma.news.update({
            where: { id: news.id },
            data: { imageUrl }
          });
          updatedForSource++;
          totalUpdated++;
          console.log(`  ✓ ${news.title.slice(0, 50)}... → ${imageUrl.slice(0, 80)}`);
        }
      }

      console.log(`Updated ${updatedForSource} from ${source.name}`);
    } catch (error) {
      console.error(`✗ ${source.name}:`, error instanceof Error ? error.message : error);
    }
  }

  console.log(`\n✅ Total updated: ${totalUpdated}`);
}

function extractImageUrl(item: any): string | null {
  // 1. enclosure
  if (item.enclosure?.url && isImageUrl(item.enclosure.url)) {
    return item.enclosure.url;
  }

  // 2. media:content (с $ структурой)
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

  // 3. media:thumbnail (с $ структурой)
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

  // 4. Из HTML content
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
  
  if (lowerUrl.includes('audio') || lowerUrl.includes('video')) {
    return false;
  }
  
  const imageExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'];
  return imageExtensions.some(ext => lowerUrl.includes(ext));
}

main()
  .catch(console.error)
  .finally(async () => {
    await prisma.$disconnect();
  });