import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/lib/prisma', () => ({
  prisma: {
    task: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      count: vi.fn(),
    },
    $transaction: vi.fn((ops: unknown[]) => Promise.all(ops)),
  },
}));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import tasksRouter from '../src/routes/tasks';
import { prisma } from '../src/lib/prisma';

const SECRET = 'test-secret';

const app = express();
app.use(express.json());
app.use('/api/tasks', tasksRouter);

function auth(overrides: Record<string, unknown> = {}) {
  const payload = { id: 'member-1', houseId: 'house-1', role: 'MEMBER', name: 'Test', email: 't@example.com', ...overrides };
  return `Bearer ${jwt.sign(payload, SECRET)}`;
}

const mockUpdate = () => vi.mocked(prisma.task.update);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/tasks', () => {
  it('rejects unauthenticated requests', async () => {
    const res = await request(app).get('/api/tasks');
    expect(res.status).toBe(401);
  });

  it('lists tasks for the member house', async () => {
    const tasks = [{ id: 't1', title: 'Clean', day: 'MONDAY' }];
    vi.mocked(prisma.task.findMany).mockResolvedValue(tasks as never);
    const res = await request(app).get('/api/tasks').set('Authorization', auth());
    expect(res.status).toBe(200);
    expect(res.body.tasks).toEqual(tasks);
    expect(prisma.task.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { houseId: 'house-1' } }),
    );
  });

  it('applies day/assignee/status filters', async () => {
    vi.mocked(prisma.task.findMany).mockResolvedValue([]);
    await request(app)
      .get('/api/tasks?day=MONDAY&assigneeId=u2&status=DONE')
      .set('Authorization', auth());
    expect(prisma.task.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { houseId: 'house-1', day: 'MONDAY', assigneeId: 'u2', status: 'DONE' } }),
    );
  });

  it('returns a single task', async () => {
    vi.mocked(prisma.task.findUnique).mockResolvedValue({ id: 't1', houseId: 'house-1', title: 'Clean' } as never);
    const res = await request(app).get('/api/tasks/t1').set('Authorization', auth());
    expect(res.status).toBe(200);
    expect(res.body.task.id).toBe('t1');
  });

  it('returns 404 for a task outside the house', async () => {
    vi.mocked(prisma.task.findUnique).mockResolvedValue({ id: 't1', houseId: 'other-house', title: 'Clean' } as never);
    const res = await request(app).get('/api/tasks/t1').set('Authorization', auth());
    expect(res.status).toBe(404);
  });
});

describe('GET /api/tasks/summary', () => {
  it('aggregates pending minutes per day', async () => {
    vi.mocked(prisma.task.findMany).mockResolvedValue([
      { day: 'MONDAY', duration: 30 },
      { day: 'MONDAY', duration: 15 },
      { day: 'FRIDAY', duration: 60 },
    ] as never);
    const res = await request(app).get('/api/tasks/summary').set('Authorization', auth());
    expect(res.status).toBe(200);
    expect(res.body.summary.MONDAY).toBe(45);
    expect(res.body.summary.FRIDAY).toBe(60);
    expect(res.body.summary.TUESDAY).toBe(0);
  });
});

describe('GET /api/tasks/stats', () => {
  it('computes counts, load, and completion stats', async () => {
    const now = new Date();
    vi.mocked(prisma.task.findMany).mockResolvedValue([
      { id: 't1', day: 'MONDAY', duration: 30, status: 'PENDING', completedAt: null, assigneeId: 'm1', assignee: { id: 'm1', name: 'Alex', color: '#111' } },
      { id: 't2', day: 'TUESDAY', duration: 60, status: 'DONE', completedAt: now, assigneeId: 'm1', assignee: { id: 'm1', name: 'Alex', color: '#111' } },
    ] as never);
    const res = await request(app).get('/api/tasks/stats').set('Authorization', auth());
    expect(res.status).toBe(200);
    expect(res.body.counts).toEqual({ total: 2, pending: 1, done: 1 });
    expect(res.body.weekMinutes).toBe(30);
    expect(res.body.byDay.MONDAY).toEqual({ pending: 1, done: 0, minutes: 30 });
    expect(res.body.byDay.TUESDAY).toEqual({ pending: 0, done: 1, minutes: 0 });
    expect(res.body.byMember).toHaveLength(1);
    expect(res.body.byMember[0].minutes).toBe(30);
    expect(res.body.completionByDay.TUESDAY).toBe(1);
    expect(res.body.completionsLastWeeks).toHaveLength(8);
  });
});

describe('POST /api/tasks', () => {
  it('creates a task with the next sortOrder', async () => {
    vi.mocked(prisma.task.count).mockResolvedValue(3);
    vi.mocked(prisma.task.create).mockResolvedValue({ id: 't-new', title: 'Sweep', day: 'MONDAY', assignee: null, createdBy: null } as never);
    const res = await request(app)
      .post('/api/tasks')
      .set('Authorization', auth())
      .send({ title: 'Sweep', day: 'MONDAY', duration: 20 });
    expect(res.status).toBe(201);
    expect(prisma.task.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ title: 'Sweep', day: 'MONDAY', sortOrder: 3, houseId: 'house-1', createdById: 'member-1' }),
      }),
    );
  });

  it('returns 400 for invalid input', async () => {
    const res = await request(app).post('/api/tasks').set('Authorization', auth()).send({ day: 'MONDAY' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBeDefined();
  });
});

describe('PATCH /api/tasks/:id', () => {
  it('sets completedAt when marking a task DONE', async () => {
    vi.mocked(prisma.task.findUnique).mockResolvedValue({ id: 't1', houseId: 'house-1', status: 'PENDING', assigneeId: null } as never);
    vi.mocked(prisma.task.update).mockResolvedValue({ id: 't1', status: 'DONE' } as never);
    const res = await request(app).patch('/api/tasks/t1').set('Authorization', auth()).send({ status: 'DONE' });
    expect(res.status).toBe(200);
    expect(mockUpdate().mock.calls[0][0].data.completedAt).toBeInstanceOf(Date);
  });

  it('clears completedAt when reverting to PENDING', async () => {
    vi.mocked(prisma.task.findUnique).mockResolvedValue({ id: 't1', houseId: 'house-1', status: 'DONE', assigneeId: null } as never);
    vi.mocked(prisma.task.update).mockResolvedValue({ id: 't1', status: 'PENDING' } as never);
    await request(app).patch('/api/tasks/t1').set('Authorization', auth()).send({ status: 'PENDING' });
    expect(mockUpdate().mock.calls[0][0].data.completedAt).toBeNull();
  });

  it('returns 404 when the task is not in the house', async () => {
    vi.mocked(prisma.task.findUnique).mockResolvedValue({ id: 't1', houseId: 'other-house', status: 'PENDING' } as never);
    const res = await request(app).patch('/api/tasks/t1').set('Authorization', auth()).send({ title: 'X' });
    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/tasks/:id', () => {
  it('deletes a task in the house', async () => {
    vi.mocked(prisma.task.findUnique).mockResolvedValue({ id: 't1', houseId: 'house-1' } as never);
    vi.mocked(prisma.task.delete).mockResolvedValue({ id: 't1' } as never);
    const res = await request(app).delete('/api/tasks/t1').set('Authorization', auth());
    expect(res.status).toBe(204);
    expect(prisma.task.delete).toHaveBeenCalledWith({ where: { id: 't1' } });
  });

  it('returns 404 when deleting a foreign task', async () => {
    vi.mocked(prisma.task.findUnique).mockResolvedValue(null);
    const res = await request(app).delete('/api/tasks/t1').set('Authorization', auth());
    expect(res.status).toBe(404);
  });
});

describe('POST /api/tasks/reorder', () => {
  it('updates positions in a transaction', async () => {
    vi.mocked(prisma.task.findMany).mockResolvedValue([{ id: 't1' }, { id: 't2' }] as never);
    const res = await request(app)
      .post('/api/tasks/reorder')
      .set('Authorization', auth())
      .send({ tasks: [
        { id: 't1', day: 'MONDAY', sortOrder: 0 },
        { id: 't2', day: 'MONDAY', sortOrder: 1 },
      ] });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it('returns 404 when a task is not in the house', async () => {
    vi.mocked(prisma.task.findMany).mockResolvedValue([{ id: 't1' }] as never);
    const res = await request(app)
      .post('/api/tasks/reorder')
      .set('Authorization', auth())
      .send({ tasks: [
        { id: 't1', day: 'MONDAY', sortOrder: 0 },
        { id: 't2', day: 'MONDAY', sortOrder: 1 },
      ] });
    expect(res.status).toBe(404);
  });

  it('returns 400 for an empty reorder payload', async () => {
    const res = await request(app).post('/api/tasks/reorder').set('Authorization', auth()).send({ tasks: [] });
    expect(res.status).toBe(400);
  });
});
