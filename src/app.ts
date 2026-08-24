import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import { ZodError } from 'zod';
import { newsRouter } from './routes/news';

export const app = express();

app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

app.use('/api', newsRouter);

app.use(express.static(path.join(__dirname, '..', 'public')));

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: 'Validation error',
      details: err.errors
    });
  }
  if (err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }
  if (err instanceof Error) {
    return res.status(500).json({
      error: err.message || 'Internal server error'
    });
  }
  return res.status(500).json({ error: 'Internal server error' });
});