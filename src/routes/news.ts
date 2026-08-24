import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ingestNews } from '../services/ingestion';
import { getOrCreateRewrite } from '../services/rewrite';

const router = Router();

type AsyncHandler = (
  req: Request,
  res: Response,
  next: NextFunction
) => Promise<unknown>;

const asyncHandler =
  (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  sourceName: z.string().trim().min(1).optional()
});

const rewriteBodySchema = z.object({
  mood: z.string().trim().min(1).max(50).default('neutral')
});

router.get(
  '/news',
  asyncHandler(async (req, res) => {
    const query = listQuerySchema.parse(req.query);

    const where: Prisma.NewsWhereInput = query.sourceName
      ? { sourceName: query.sourceName }
      : {};

    const [total, items] = await prisma.$transaction([
      prisma.news.count({ where }),
      prisma.news.findMany({
        where,
        orderBy: { publishedAt: 'desc' },
        skip: query.offset,
        take: query.limit,
        include: {
          _count: {
            select: { rewrites: true }
          }
        }
      })
    ]);

    res.json({
      data: items,
      meta: {
        total,
        limit: query.limit,
        offset: query.offset
      }
    });
  })
);

router.get(
  '/news/:id',
  asyncHandler(async (req, res) => {
    const { id } = req.params;

    const news = await prisma.news.findUnique({
      where: { id },
      include: {
        rewrites: {
          orderBy: { createdAt: 'desc' }
        },
        facts: true
      }
    });

    if (!news) {
      return res.status(404).json({ error: 'News not found' });
    }

    res.json(news);
  })
);

router.get(
  '/news/:id/rewrites',
  asyncHandler(async (req, res) => {
    const { id } = req.params;

    const mood =
      typeof req.query.mood === 'string' && req.query.mood.trim()
        ? req.query.mood.trim()
        : undefined;

    const news = await prisma.news.findUnique({
      where: { id },
      select: { id: true }
    });

    if (!news) {
      return res.status(404).json({ error: 'News not found' });
    }

    const rewrites = await prisma.rewrite.findMany({
      where: {
        newsId: id,
        ...(mood ? { mood } : {})
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json({ data: rewrites });
  })
);

router.post(
  '/ingest',
  asyncHandler(async (_req, res) => {
    const result = await ingestNews();
    res.json(result);
  })
);

router.post(
  '/news/:id/rewrite',
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const body = rewriteBodySchema.parse(req.body);

    const { rewrite, created } = await getOrCreateRewrite(id, body.mood);

    res.status(created ? 201 : 200).json(rewrite);
  })
);

export { router as newsRouter };