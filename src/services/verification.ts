import { FactLedger, VerificationResult } from '../schemas/ai';
import { callLlmApi, parseJsonResponse } from './llm';
import { normalizeEntity } from './facts';

export function runDeterministicChecks(originalFacts: FactLedger, rewrittenText: string): VerificationResult {
  const normalizedText = normalizeEntity(rewrittenText);

  // 1. Strict Number & Percentage Checks
  const rewriteNumbers = (rewrittenText.match(/\b\d+(?:[\.,]\d+)?\b/g) || []);
  const sourceNumbers = [
    ...originalFacts.numbers,
    ...originalFacts.percentages,
    ...originalFacts.money,
    ...originalFacts.dates
  ].flatMap((item) => item.match(/\b\d+(?:[\.,]\d+)?\b/g) || []);

  for (const num of sourceNumbers) {
    if (!rewrittenText.includes(num)) {
      return {
        isValid: false,
        details: `Missing original numerical fact: "${num}"`,
        failedCategory: 'numbers'
      };
    }
  }

  for (const rNum of rewriteNumbers) {
    if (!sourceNumbers.includes(rNum)) {
      return {
        isValid: false,
        details: `Invented numerical fact detected: "${rNum}"`,
        failedCategory: 'numbers'
      };
    }
  }

  // 2. Exact Quotes Check
  for (const quote of originalFacts.quotes) {
    const normalizedQuote = normalizeEntity(quote);
    if (normalizedQuote && !normalizedText.includes(normalizedQuote)) {
      return {
        isValid: false,
        details: `Quote altered or missing: "${quote}"`,
        failedCategory: 'quotes'
      };
    }
  }

  // 3. Strict Money & Percentages string representation check
  for (const pct of originalFacts.percentages) {
    if (!rewrittenText.includes(pct.trim())) {
      return {
        isValid: false,
        details: `Percentage altered or missing: "${pct}"`,
        failedCategory: 'percentages'
      };
    }
  }

  for (const money of originalFacts.money) {
    if (!rewrittenText.includes(money.trim())) {
      return {
        isValid: false,
        details: `Money value altered or missing: "${money}"`,
        failedCategory: 'money'
      };
    }
  }

  // 4. Exact/Normalized Dates Check
  for (const date of originalFacts.dates) {
    if (!normalizedText.includes(normalizeEntity(date))) {
      return {
        isValid: false,
        details: `Date entity missing or modified: "${date}"`,
        failedCategory: 'dates'
      };
    }
  }

  return { isValid: true, details: 'Deterministic verification passed.' };
}

export async function verifyWithLlmCritic(
  originalFacts: FactLedger,
  rewrittenText: string
): Promise<VerificationResult> {
  const systemPrompt = `You are a strict factual consistency critic. Your job is to verify if a rewritten news article preserved ALL original entities (people, orgs, locations) and added ZERO new ones. Reply ONLY in JSON.`;
  const userPrompt = `Source Fact Ledger:
${JSON.stringify(originalFacts, null, 2)}

Rewritten Text:
"${rewrittenText}"

Check strictly:
1. Did the rewrite invent any new people, organizations, locations, or facts absent from the ledger?
2. Did the rewrite alter the identity or core actions of existing entities?

Return JSON:
{
  "isValid": true | false,
  "details": "Explanation of validation decision",
  "failedCategory": "people" | "organizations" | "locations" | "facts" | null
}`;

  try {
    const rawResponse = await callLlmApi(systemPrompt, userPrompt, 0.0);
    return parseJsonResponse(rawResponse, (data) => {
      const res = data as VerificationResult;
      return {
        isValid: Boolean(res.isValid),
        details: String(res.details || 'LLM Critic evaluation complete.'),
        failedCategory: res.failedCategory ? String(res.failedCategory) : undefined
      };
    });
  } catch (err) {
    return {
      isValid: false,
      details: `LLM Critic failed to execute: ${(err as Error).message}`
    };
  }
}

export async function verifyRewrite(
  originalFacts: FactLedger,
  rewrittenText: string
): Promise<VerificationResult> {
  const deterministicResult = runDeterministicChecks(originalFacts, rewrittenText);
  if (!deterministicResult.isValid) {
    return deterministicResult;
  }

  return await verifyWithLlmCritic(originalFacts, rewrittenText);
}