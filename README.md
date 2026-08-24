# News Mood — AI Pipeline Documentation

## Overview
The AI Pipeline safely rewrites real news articles into distinct emotional tones (`neutral`, `happy`, `sad`, `ironic`, `optimistic`) while guaranteeing 100% factual accuracy relative to the original source text.

---

## 1. LLM Model Selection
* **Primary Model:** `qwen/qwen3.6-27b` (configurable via `LLM_MODEL`).
* **Why it was chosen:** High instruction-following performance for strict JSON generation, strong bilingual context retention, minimal hallucination rates, and cost efficiency on standard API endpoints.

---

## 2. Pipeline Architecture & Fact Ledger
1. **Source Ingestion:** Articles ingested via RSS are stored in SQLite (`News` table).
2. **Lazy Fact Extraction:** Upon the first rewrite request for a news article, structured facts are extracted once using `Zod` validation:
   - `people`, `organizations`, `locations`, `dates`, `numbers`, `percentages`, `money`, `quotes`, `events`.
3. **Fact Persistence:** Facts are stored in the database (`Fact` table) to prevent re-extraction overhead.

---

## 3. Verification Architecture
Verification employs a **Hybrid Engine** combining deterministic rules and LLM evaluation:

### Deterministic Checks (Zero False Negatives for Strict Values)
- **Numbers, Percentages, and Money:** Extracted and checked against original values. Any missing number or invented number causes an instant `FAIL`.
- **Quotes:** Verified using normalized phrase comparison.
- **Dates:** Validated against string matches in source.

### LLM Critic (Semantic & Entity Verification)
- Checks whether new named entities (`people`, `organizations`, `locations`) or ungrounded motives/causes were introduced during tone transformation.

---

## 4. Retries & Statuses
* **Statuses:** Every rewrite record maintains a status: `PENDING`, `VERIFIED`, or `REJECTED`.
* **Retry Loop:**
  1. Generate rewrite.
  2. Run Hybrid Verification.
  3. If **FAIL**: Formulate a new prompt containing the failure reason and retry up to 2 additional times (3 attempts max).
  4. If all attempts fail, save record as `REJECTED`. Unverified rewrites are flagged and never presented to end users as valid news content.

---

## 5. Free-Tier Optimizations & Caching
* **On-Demand Generation:** Mood variants are generated lazily when requested by the user rather than pre-generating all moods upon ingestion.
* **Database Caching:** Unique combinations of `(newsId, mood)` are saved to the `Rewrite` table and served directly on subsequent queries.
* **Minimal Context Footprint:** Fact Ledgers act as condensed representations of source articles, minimizing token consumption on validation and retry loops.