import { prisma } from '../lib/prisma';
import { generateLlmRewrite } from './llm';
import type { Rewrite } from '@prisma/client';

export async function getOrCreateRewrite(
  newsId: string,
  mood: string = 'neutral'
): Promise<{ rewrite: Rewrite; created: boolean }> {
  const existing = await prisma.rewrite.findUnique({
    where: {
      newsId_mood: {
        newsId,
        mood
      }
    }
  });

  if (existing) {
    return { rewrite: existing, created: false };
  }

  const news = await prisma.news.findUnique({ where: { id: newsId } });

  if (!news) {
    throw new Error('News not found');
  }

  const llmResult = await generateLlmRewrite(news, mood);

  const rewrite = await prisma.rewrite.create({
    data: {
      newsId,
      mood,
      rewrittenText: llmResult.rewrittenText,
      verificationStatus: llmResult.verificationStatus,
      verificationDetails: llmResult.verificationDetails
    }
  });

  return { rewrite, created: true };
}