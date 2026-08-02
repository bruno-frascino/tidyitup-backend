import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { authRequired, type AuthedRequest } from '../middleware/auth';
import { sendTaskAssignedNotification } from '../services/notifications';

const router = Router();
router.use(authRequired);

const dayEnum = ['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY','SUNDAY'] as const;
const priorityEnum = ['LOW','MEDIUM','HIGH'] as const;

const createTaskSchema = z.object({
  title: z.string().min(1).max(120),
  description: z.string().max(2000).optional().default(''),
  duration: z.number().int().min(1).max(600).optional().default(30),
  day: z.enum(dayEnum),
  priority: z.enum(priorityEnum).optional().default('MEDIUM'),
  assigneeId: z.string().nullable().optional(),
  dueDate: z.string().datetime().nullable().optional(),
});

const updateTaskSchema = createTaskSchema.partial().extend({
  status: z.enum(['PENDING','DONE']).optional(),
});

// List tasks for my house, optionally filtered by day or assignee
router.get('/', async (req: AuthedRequest, res) => {
  const { day, assigneeId, status } = req.query as { day?: string; assigneeId?: string; status?: string };
  const where: Record<string, unknown> = { houseId: req.member!.houseId };
  if (day) where.day = day;
  if (assigneeId) where.assigneeId = assigneeId;
  if (status) where.status = status;

  const tasks = await prisma.task.findMany({
    where,
    include: { assignee: { select: { id: true, name: true, color: true } }, createdBy: { select: { id: true, name: true } } },
    orderBy: [{ day: 'asc' }, { sortOrder: 'asc' }, { priority: 'desc' }, { createdAt: 'asc' }],
  });
  res.json({ tasks });
});

// Weekly summary: total estimated minutes per day for the house
router.get('/summary', async (req: AuthedRequest, res) => {
  const tasks = await prisma.task.findMany({
    where: { houseId: req.member!.houseId, status: 'PENDING' },
    select: { day: true, duration: true },
  });
  const summary: Record<string, number> = {};
  for (const d of dayEnum) summary[d] = 0;
  for (const t of tasks) summary[t.day] += t.duration;
  res.json({ summary });
});

// Household stats: completion rates, load by day, and progress over time.
router.get('/stats', async (req: AuthedRequest, res) => {
  const tasks = await prisma.task.findMany({
    where: { houseId: req.member!.houseId },
    select: { day: true, duration: true, status: true, completedAt: true, assigneeId: true, assignee: { select: { id: true, name: true, color: true } } },
  });

  const counts = { total: tasks.length, pending: 0, done: 0 };
  let weekMinutes = 0;
  const byDay: Record<string, { pending: number; done: number; minutes: number }> = {};
  const byMember = new Map<string, { name: string; color?: string; pending: number; done: number; minutes: number }>();
  for (const d of dayEnum) byDay[d] = { pending: 0, done: 0, minutes: 0 };

  for (const t of tasks) {
    if (t.status === 'DONE') counts.done += 1;
    else {
      counts.pending += 1;
      weekMinutes += t.duration;
    }
    byDay[t.day][t.status === 'DONE' ? 'done' : 'pending'] += 1;
    if (t.status !== 'DONE') byDay[t.day].minutes += t.duration;
    if (t.assignee) {
      const entry = byMember.get(t.assignee.id) ?? { name: t.assignee.name, color: t.assignee.color, pending: 0, done: 0, minutes: 0 };
      if (t.status === 'DONE') entry.done += 1;
      else {
        entry.pending += 1;
        entry.minutes += t.duration;
      }
      byMember.set(t.assignee.id, entry);
    }
  }

  // Completed per week (last 8 weeks, Monday-based) using completedAt.
  const weekStart = new Date();
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const completionsLastWeeks = Array.from({ length: 8 }, (_, i) => {
    const start = new Date(weekStart);
    start.setDate(weekStart.getDate() - i * 7);
    const end = new Date(start);
    end.setDate(start.getDate() + 7);
    const count = tasks.filter((t) => t.status === 'DONE' && t.completedAt && t.completedAt >= start && t.completedAt < end).length;
    return { week: start.toISOString().slice(0, 10), label: start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), count };
  }).reverse();

  const completionByDay: Record<string, number> = {};
  for (const d of dayEnum) completionByDay[d] = 0;
  for (const t of tasks) if (t.status === 'DONE') completionByDay[t.day] += 1;

  res.json({
    counts,
    weekMinutes,
    byDay,
    byMember: [...byMember.values()].sort((a, b) => b.minutes - a.minutes),
    completionByDay,
    completionsLastWeeks,
  });
});

// Bulk reorder: set day + position for a set of tasks (drag & drop).
const reorderSchema = z.object({
  tasks: z
    .array(
      z.object({
        id: z.string().min(1),
        day: z.enum(dayEnum),
        sortOrder: z.number().int().min(0),
      }),
    )
    .min(1),
});

router.post('/reorder', async (req: AuthedRequest, res) => {
  const parsed = reorderSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { tasks } = parsed.data;

  const existing = await prisma.task.findMany({
    where: { id: { in: tasks.map((t) => t.id) }, houseId: req.member!.houseId },
    select: { id: true },
  });
  if (existing.length !== tasks.length) {
    return res.status(404).json({ error: 'Some tasks were not found' });
  }

  await prisma.$transaction(
    tasks.map((t) => prisma.task.update({ where: { id: t.id }, data: { day: t.day, sortOrder: t.sortOrder } })),
  );
  res.json({ ok: true });
});

router.get('/:id', async (req: AuthedRequest, res) => {
  const task = await prisma.task.findUnique({
    where: { id: req.params.id },
    include: { assignee: { select: { id: true, name: true, color: true } }, createdBy: { select: { id: true, name: true } } },
  });
  if (!task || task.houseId !== req.member!.houseId) return res.status(404).json({ error: 'Task not found' });
  res.json({ task });
});

router.post('/', async (req: AuthedRequest, res) => {
  const parsed = createTaskSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const data = parsed.data;

  // New tasks are appended to the end of their day.
  const count = await prisma.task.count({ where: { houseId: req.member!.houseId, day: data.day } });

  const task = await prisma.task.create({
    data: {
      title: data.title,
      description: data.description,
      duration: data.duration,
      day: data.day,
      priority: data.priority,
      sortOrder: count,
      assigneeId: data.assigneeId || null,
      dueDate: data.dueDate ? new Date(data.dueDate) : null,
      createdById: req.member!.id,
      houseId: req.member!.houseId,
    },
    include: { assignee: { select: { id: true, name: true, color: true } }, createdBy: { select: { id: true, name: true } } },
  });
  if (data.assigneeId && data.assigneeId !== req.member!.id) {
    sendTaskAssignedNotification(data.assigneeId, data.title).catch(() => undefined);
  }
  res.status(201).json({ task });
});

router.patch('/:id', async (req: AuthedRequest, res) => {
  const parsed = updateTaskSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const existing = await prisma.task.findUnique({ where: { id: req.params.id } });
  if (!existing || existing.houseId !== req.member!.houseId) return res.status(404).json({ error: 'Task not found' });

  const { dueDate, ...rest } = parsed.data;
  const data: Prisma.TaskUncheckedUpdateInput = {
    ...rest,
    dueDate: dueDate === undefined ? undefined : dueDate ? new Date(dueDate) : null,
  };
  // Track when tasks get completed (and cleared) for stats.
  if (rest.status === 'DONE' && existing.status !== 'DONE') {
    data.completedAt = new Date();
  } else if (rest.status === 'PENDING') {
    data.completedAt = null;
  }
  const task = await prisma.task.update({
    where: { id: req.params.id },
    data,
    include: { assignee: { select: { id: true, name: true, color: true } }, createdBy: { select: { id: true, name: true } } },
  });
  if (rest.assigneeId && rest.assigneeId !== req.member!.id && rest.assigneeId !== existing.assigneeId) {
    sendTaskAssignedNotification(rest.assigneeId, task.title).catch(() => undefined);
  }
  res.json({ task });
});

router.delete('/:id', async (req: AuthedRequest, res) => {
  const existing = await prisma.task.findUnique({ where: { id: req.params.id } });
  if (!existing || existing.houseId !== req.member!.houseId) return res.status(404).json({ error: 'Task not found' });
  await prisma.task.delete({ where: { id: req.params.id } });
  res.status(204).end();
});

export default router;
