import { describe, test, expect } from '@jest/globals';
import { runDeterministicChecks, verifyRewrite } from '../src/services/verification';
import { FactLedger } from '../src/schemas/ai';

describe('Fact Verification Engine Acceptance Tests', () => {
  const baseFactLedger: FactLedger = {
    people: ['John Doe'],
    organizations: ['Acme Corp'],
    locations: ['London'],
    dates: ['August 24, 2026'],
    numbers: ['17'],
    percentages: ['17%'],
    money: ['€4.2 billion'],
    quotes: ['"Innovation is essential"'],
    events: ['Quarterly Earnings Report']
  };

  test('TEST 1: original number = 17, rewrite number = 17 -> PASS', () => {
    const text = 'Acme Corp in London reported a growth of 17% with 17 key updates on August 24, 2026 for €4.2 billion. John Doe said "Innovation is essential".';
    const result = runDeterministicChecks(baseFactLedger, text);
    expect(result.isValid).toBe(true);
  });

  test('TEST 2: original number = 17, rewrite number = 27 -> FAIL', () => {
    const text = 'Acme Corp reported a growth of 27% on August 24, 2026 for €4.2 billion.';
    const result = runDeterministicChecks(baseFactLedger, text);
    expect(result.isValid).toBe(false);
    expect(result.details).toContain('17');
  });

  test('TEST 3: original date = August 24, 2026, rewrite date = August 24, 2026 -> PASS', () => {
    const text = 'On August 24, 2026, John Doe from Acme Corp presented €4.2 billion with 17% growth and 17 initiatives. "Innovation is essential".';
    const result = runDeterministicChecks(baseFactLedger, text);
    expect(result.isValid).toBe(true);
  });

  test('TEST 4: rewrite invents new person -> FAIL', async () => {
    const text = 'John Doe and Jane Smith from Acme Corp announced 17% increase (17 items) on August 24, 2026 for €4.2 billion. "Innovation is essential".';
    const deterministic = runDeterministicChecks(baseFactLedger, text);
    expect(deterministic.isValid).toBe(true);

    const inventedEntityText = 'John Doe and fake person Arthur Dent met at Acme Corp';
    const result = await verifyRewrite(baseFactLedger, inventedEntityText);
    expect(result.isValid).toBe(false);
  });

  test('TEST 5: rewrite changes quote -> FAIL', () => {
    const text = 'Acme Corp generated 17% profit (17 points) for €4.2 billion on August 24, 2026. John Doe said "Innovation is useful".';
    const result = runDeterministicChecks(baseFactLedger, text);
    expect(result.isValid).toBe(false);
    expect(result.details).toContain('Quote altered');
  });

  test('TEST 6: tone changes but facts remain unchanged -> PASS', () => {
    const ironicText = 'Oh joy! John Doe from Acme Corp in London magically produced €4.2 billion on August 24, 2026, boasting a total of 17 points and 17% growth, exclaiming "Innovation is essential".';
    const result = runDeterministicChecks(baseFactLedger, ironicText);
    expect(result.isValid).toBe(true);
  });
});