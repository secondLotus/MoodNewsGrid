import 'dotenv/config';
import { prisma } from '../lib/prisma';

async function main() {
  // Найти новости без изображений
  const newsWithoutImages = await prisma.news.count({
    where: {
      OR: [
        { imageUrl: null },
        { imageUrl: '' }
      ]
    }
  });

  console.log(`Found ${newsWithoutImages} news without images`);

  // Удалить все новости без изображений
  const result = await prisma.news.deleteMany({
    where: {
      OR: [
        { imageUrl: null },
        { imageUrl: '' }
      ]
    }
  });

  console.log(`Deleted ${result.count} news without images`);
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
