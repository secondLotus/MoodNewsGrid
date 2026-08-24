import { prisma } from '../lib/prisma';
import { callLlmApi, parseJsonResponse } from './llm';
import { FactLedgerSchema, FactLedger } from '../schemas/ai';

export function normalizeEntity(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function getOrExtractFacts(newsId: string, title: string, originalText: string): Promise<FactLedger> {
  const existingFacts = await prisma.fact.findMany({ where: { newsId } });

  if (existingFacts.length > 0) {
    const ledger: Record<string, string[]> = {
      people: [],
      organizations: [],
      locations: [],
      dates: [],
      numbers: [],
      percentages: [],
      money: [],
      quotes: [],
      events: []
    };

    for (const fact of existingFacts) {
      if (fact.category in ledger) {
        ledger[fact.category].push(fact.value);
      }
    }

    return FactLedgerSchema.parse(ledger);
  }

  const systemPrompt = `You are a strict, objective fact-extraction engine. Extract all factual entities from the news article. Return ONLY valid JSON adhering strictly to the schema. Do not add narrative or markdown formatting outside JSON.`;
  const userPrompt = `Extract facts from this article:

Title: ${title}
Text: ${originalText}

Return JSON with this exact structure:
{
  "people": [],
  "organizations": [],
  "locations": [],
  "dates": [],
  "numbers": [],
  "percentages": [],
  "money": [],
  "quotes": [],
  "events": []
}`;

  let ledger: FactLedger;
  try {
    const rawResponse = await callLlmApi(systemPrompt, userPrompt, 0.0);
    ledger = parseJsonResponse(rawResponse, (data) => FactLedgerSchema.parse(data));
  } catch (error) {
    // Retry once on validation error
    const retryResponse = await callLlmApi(systemPrompt, userPrompt, 0.0);
    ledger = parseJsonResponse(retryResponse, (data) => FactLedgerSchema.parse(data));
  }

  const factRecords: { newsId: string; category: string; value: string; normalizedValue: string }[] = [];

  for (const [category, values] of Object.entries(ledger)) {
    for (const val of values as string[]) {
      factRecords.push({
        newsId,
        category,
        value: val,
        normalizedValue: normalizeEntity(val)
      });
    }
  }

  if (factRecords.length > 0) {
    await prisma.fact.createMany({ data: factRecords });
  }

  return ledger;
}