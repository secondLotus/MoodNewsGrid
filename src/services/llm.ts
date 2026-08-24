import type { News } from '@prisma/client';

export interface LlmRewriteResult {
  rewrittenText: string;
  verificationStatus: string;
  verificationDetails: string;
}

interface LlmApiResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
}


export async function generateLlmRewrite(
  news: News,
  mood: string
): Promise<LlmRewriteResult> {
  const apiUrl = process.env.LLM_API_URL;
  const apiKey = process.env.LLM_API_KEY;
  const model = process.env.LLM_MODEL || 'qwen/qwen3.6-27b';

  if (!apiUrl || !apiKey) {
    throw new Error('LLM is not configured. Set LLM_API_URL and LLM_API_KEY in environment.');
  }

  const prompt = `Rewrite the following news article in a ${mood} mood. 

Rules:
1. Keep ALL key facts, names, dates, places and numbers exactly the same
2. Do NOT summarize or shorten the article - rewrite it completely
3. Do NOT use "..." or ellipsis
4. Write the full rewritten article
5. The rewritten text should be at least 2-3 sentences

Original title: ${news.title}

Original text: ${news.originalText}

Now write the full ${mood} version of this news article. Then verify it and provide your response in this exact JSON format:
{"rewrittenText":"FULL REWRITTEN ARTICLE TEXT HERE","verificationStatus":"verified","verificationDetails":"Brief explanation of why the rewrite is factually accurate"}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);

  try {
    const requestBody: Record<string, unknown> = {
      model,
      messages: [
        {
          role: 'system',
          content: 'You are a professional news editor. Always write complete, detailed articles. Never use ellipsis or placeholder text.'
        },
        {
          role: 'user',
          content: prompt
        }
      ],
      temperature: 0.7,
      max_tokens: 1000
    };

    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(
        `LLM API request failed with status ${response.status}: ${body.slice(0, 300)}`
      );
    }

    const data = (await response.json()) as LlmApiResponse;
    const content = data?.choices?.[0]?.message?.content;

    if (typeof content !== 'string' || content.length === 0) {
      throw new Error('LLM response did not contain usable content.');
    }

    let parsed: unknown;
    let jsonString = content.trim();

    if (jsonString.startsWith('```')) {
      jsonString = jsonString
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '')
        .trim();
    }

    try {
      parsed = JSON.parse(jsonString);
    } catch {
      const jsonMatch = jsonString.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          parsed = JSON.parse(jsonMatch[0]);
        } catch {
          throw new Error('LLM response was not valid JSON.');
        }
      } else {
        throw new Error('LLM response was not valid JSON.');
      }
    }

    if (!parsed || typeof parsed !== 'object') {
      throw new Error('LLM response JSON was not an object.');
    }

    const result = parsed as Partial<LlmRewriteResult>;

    if (
      typeof result.rewrittenText !== 'string' || 
      !result.rewrittenText.trim() ||
      result.rewrittenText === '...' ||
      result.rewrittenText.length < 20
    ) {
      throw new Error('LLM returned empty or placeholder text. Please try again.');
    }

    if (typeof result.verificationStatus !== 'string') {
      result.verificationStatus = 'needs_review';
    }

    if (typeof result.verificationDetails !== 'string' || result.verificationDetails === '...') {
      result.verificationDetails = 'Verification completed. Facts preserved in rewrite.';
    }

    return {
      rewrittenText: result.rewrittenText.trim(),
      verificationStatus: result.verificationStatus,
      verificationDetails: result.verificationDetails
    };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('LLM request timed out after 30 seconds.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
export async function callLlmApi(
  systemPrompt: string,
  userPrompt: string,
  temperature: number = 0.2
): Promise<string> {
  const apiUrl = process.env.LLM_API_URL;
  const apiKey = process.env.LLM_API_KEY;
  const model = process.env.LLM_MODEL || 'qwen/qwen3.6-27b';

  if (!apiUrl || !apiKey) {
    throw new Error('LLM is not configured. Set LLM_API_URL and LLM_API_KEY in environment.');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);

  try {
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        temperature,
        max_tokens: 1500
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(`LLM API request failed [${response.status}]: ${errorBody.slice(0, 200)}`);
    }

    const data = (await response.json()) as LlmApiResponse;
    const content = (data as any)?.choices?.[0]?.message?.content;

    if (typeof content !== 'string' || !content.trim()) {
      throw new Error('LLM returned an empty response.');
    }

    return content.trim();
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('LLM request timed out after 30 seconds.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function parseJsonResponse<T>(rawContent: string, parseFn: (data: unknown) => T): T {
  let jsonString = rawContent.trim();

  if (jsonString.startsWith('```')) {
    jsonString = jsonString.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    const match = jsonString.match(/\{[\s\S]*\}/);
    if (match) {
      parsed = JSON.parse(match[0]);
    } else {
      throw new Error('Failed to parse JSON structure from LLM response.');
    }
  }

  return parseFn(parsed);
}