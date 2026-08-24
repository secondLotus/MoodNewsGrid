import 'dotenv/config';
import Parser from 'rss-parser';

async function main() {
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

  // Проверим The Guardian
  const feed = await parser.parseURL('https://www.theguardian.com/world/rss');
  const item = feed.items?.[0];
  
  console.log('Full first item from The Guardian:');
  console.log(JSON.stringify(item, null, 2));
}

main().catch(console.error);
