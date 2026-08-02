import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authRequired, type AuthedRequest } from '../middleware/auth';

const router = Router();
router.use(authRequired);

const priorityEnum = ['LOW','MEDIUM','HIGH'] as const;
const templateSchema = z.object({
  title: z.string().min(1).max(120),
  description: z.string().max(2000).optional().default(''),
  duration: z.number().int().min(1).max(600).optional().default(30),
  priority: z.enum(priorityEnum).optional().default('MEDIUM'),
});

router.get('/', async (req: AuthedRequest, res) => {
  const templates = await prisma.choreTemplate.findMany({
    where: { houseId: req.member!.houseId },
    orderBy: { title: 'asc' },
  });
  res.json({ templates });
});

router.post('/', async (req: AuthedRequest, res) => {
  const parsed = templateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const template = await prisma.choreTemplate.create({
    data: { ...parsed.data, houseId: req.member!.houseId },
  });
  res.status(201).json({ template });
});

router.patch('/:id', async (req: AuthedRequest, res) => {
  const parsed = templateSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const existing = await prisma.choreTemplate.findUnique({ where: { id: req.params.id } });
  if (!existing || existing.houseId !== req.member!.houseId) return res.status(404).json({ error: 'Template not found' });
  const template = await prisma.choreTemplate.update({ where: { id: req.params.id }, data: parsed.data });
  res.json({ template });
});

router.delete('/:id', async (req: AuthedRequest, res) => {
  const existing = await prisma.choreTemplate.findUnique({ where: { id: req.params.id } });
  if (!existing || existing.houseId !== req.member!.houseId) return res.status(404).json({ error: 'Template not found' });
  await prisma.choreTemplate.delete({ where: { id: req.params.id } });
  res.status(204).end();
});

// Instantiate a template into a scheduled task
router.post('/:id/instantiate', async (req: AuthedRequest, res) => {
  const { day, assigneeId } = req.body as { day: string; assigneeId?: string | null };
  const template = await prisma.choreTemplate.findUnique({ where: { id: req.params.id } });
  if (!template || template.houseId !== req.member!.houseId) return res.status(404).json({ error: 'Template not found' });
  const task = await prisma.task.create({
    data: {
      title: template.title,
      description: template.description,
      duration: template.duration,
      priority: template.priority,
      day,
      assigneeId: assigneeId || null,
      createdById: req.member!.id,
      houseId: req.member!.houseId,
    },
    include: { assignee: { select: { id: true, name: true, color: true } } },
  });
  res.status(201).json({ task });
});

export default router;
