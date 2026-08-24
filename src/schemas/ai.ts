import { z } from 'zod';

export const FactLedgerSchema = z.object({
  people: z.array(z.string()).default([]),
  organizations: z.array(z.string()).default([]),
  locations: z.array(z.string()).default([]),
  dates: z.array(z.string()).default([]),
  numbers: z.array(z.string()).default([]),
  percentages: z.array(z.string()).default([]),
  money: z.array(z.string()).default([]),
  quotes: z.array(z.string()).default([]),
  events: z.array(z.string()).default([])
});

export type FactLedger = z.infer<typeof FactLedgerSchema>;

export const RewriteOutputSchema = z.object({
  rewrittenText: z.string().min(1)
});

export type RewriteOutput = z.infer<typeof RewriteOutputSchema>;

export interface VerificationResult {
  isValid: boolean;
  details: string;
  failedCategory?: string;
}