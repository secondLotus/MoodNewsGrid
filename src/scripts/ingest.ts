import 'dotenv/config';
import { ingestNews } from '../services/ingestion';
import { prisma } from '../lib/prisma';

async function main() {
  console.log('Starting ingestion...');
  const result = await ingestNews();
  console.log(JSON.stringify(result, null, 2));
}

main()
  .catch(async (error) => {
    console.error('Ingestion failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });