import { Rewrite } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { getOrExtractFacts } from './facts';
import { callLlmApi, parseJsonResponse } from './llm';
import { verifyRewrite } from './verification';
import { RewriteOutputSchema } from '../schemas/ai';

const ALLOWED_MOODS = ['neutral', 'happy', 'sad', 'ironic', 'optimistic'];

export async function getOrCreateRewrite(
  newsId: string,
  mood: string = 'neutral'
): Promise<{ rewrite: Rewrite; created: boolean }> {
  const targetMood = ALLOWED_MOODS.includes(mood.toLowerCase()) ? mood.toLowerCase() : 'neutral';

  const existing = await prisma.rewrite.findUnique({
    where: { newsId_mood: { newsId, mood: targetMood } }
  });

  if (existing) {
    return { rewrite: existing, created: false };
  }

  const news = await prisma.news.findUnique({ where: { id: newsId } });
  if (!news) {
    throw new Error('News not found');
  }

  const factLedger = await getOrExtractFacts(news.id, news.title, news.originalText);

  let attempts = 0;
  const maxRetries = 2; // Total 3 attempts (1 initial + 2 retries)
  let lastVerificationDetails = '';
  let finalStatus = 'REJECTED';
  let finalRewrittenText = '';

  const systemPrompt = `You are an expert news rewriter. Transform news articles into specified emotional tones without altering, removing, or fabricating any facts. Return ONLY valid JSON: {"rewrittenText": "..."}`;

  while (attempts <= maxRetries) {
    attempts++;

    const userPrompt = `Rewrite the article in a "${targetMood}" mood.

Fact Ledger (MUST PRESERVE VERBATIM OR EQUIVALENT):
${JSON.stringify(factLedger, null, 2)}

Source Article Title: ${news.title}
Source Article Text: ${news.originalText}

Strict Constraints:
- Do not add facts that are absent from the source.
- Do not remove factual information.
- Do not alter names, numbers, dates, locations, organizations or quotes.
- Do not invent causes, motives or consequences.
- Only transform tone and wording.
${lastVerificationDetails ? `\nPREVIOUS ATTEMPT FAILED VERIFICATION REGARDING: ${lastVerificationDetails}. FIX THIS ISSUE.` : ''}

Respond with JSON: {"rewrittenText": "..."}`;

    try {
      const rawLlmOutput = await callLlmApi(systemPrompt, userPrompt, 0.4);
      const parsedOutput = parseJsonResponse(rawLlmOutput, (data) => RewriteOutputSchema.parse(data));
      finalRewrittenText = parsedOutput.rewrittenText;

      const verification = await verifyRewrite(factLedger, finalRewrittenText);
      lastVerificationDetails = verification.details;

      if (verification.isValid) {
        finalStatus = 'VERIFIED';
        break;
      }
    } catch (err) {
      lastVerificationDetails = `Generation error: ${(err as Error).message}`;
    }
  }

  const rewrite = await prisma.rewrite.create({
    data: {
      newsId,
      mood: targetMood,
      rewrittenText: finalRewrittenText || 'Failed to generate verified rewrite.',
      verificationStatus: finalStatus,
      verificationDetails: lastVerificationDetails
    }
  });

  return { rewrite, created: true };
}