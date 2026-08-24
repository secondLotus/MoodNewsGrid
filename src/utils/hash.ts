import { createHash } from 'crypto';

export function createContentHash(sourceUrl: string): string {
  return createHash('sha256').update(sourceUrl.trim()).digest('hex');
}