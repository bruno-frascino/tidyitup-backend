import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/lib/prisma', () => ({
  prisma: {
    choreTemplate: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    task: { create: vi.fn() },
  },
}));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import templatesRouter from '../src/routes/choreTemplates';
import { prisma } from '../src/lib/prisma';

const SECRET = 'test-secret';

const app = express();
app.use(express.json());
app.use('/api/chore-templates', templatesRouter);

function auth() {
  return `Bearer ${jwt.sign({ id: 'member-1', houseId: 'house-1', role: 'MEMBER', name: 'Test', email: 't@example.com' }, SECRET)}`;
}

const template = { id: 'tmp-1', title: 'Vacuum', description: '', duration: 30, priority: 'MEDIUM', houseId: 'house-1' };

describe('GET /api/chore-templates', () => {
  it('lists templates for the house', async () => {
    vi.mocked(prisma.choreTemplate.findMany).mockResolvedValue([template] as never);
    const res = await request(app).get('/api/chore-templates').set('Authorization', auth());
    expect(res.status).toBe(200);
    expect(res.body.templates).toEqual([template]);
  });
});

describe('POST /api/chore-templates', () => {
  it('creates a template', async () => {
    vi.mocked(prisma.choreTemplate.create).mockResolvedValue(template as never);
    const res = await request(app)
      .post('/api/chore-templates')
      .set('Authorization', auth())
      .send({ title: 'Vacuum', duration: 30 });
    expect(res.status).toBe(201);
    expect(prisma.choreTemplate.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ title: 'Vacuum', houseId: 'house-1' }) }),
    );
  });

  it('returns 400 for invalid input', async () => {
    const res = await request(app).post('/api/chore-templates').set('Authorization', auth()).send({});
    expect(res.status).toBe(400);
  });
});

describe('PATCH /api/chore-templates/:id', () => {
  it('updates a template in the house', async () => {
    vi.mocked(prisma.choreTemplate.findUnique).mockResolvedValue(template as never);
    vi.mocked(prisma.choreTemplate.update).mockResolvedValue({ ...template, title: 'Deep vacuum' } as never);
    const res = await request(app)
      .patch('/api/chore-templates/tmp-1')
      .set('Authorization', auth())
      .send({ title: 'Deep vacuum' });
    expect(res.status).toBe(200);
    expect(res.body.template.title).toBe('Deep vacuum');
  });

  it('returns 404 for a template outside the house', async () => {
    vi.mocked(prisma.choreTemplate.findUnique).mockResolvedValue({ ...template, houseId: 'other' } as never);
    const res = await request(app).patch('/api/chore-templates/tmp-1').set('Authorization', auth()).send({ title: 'X' });
    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/chore-templates/:id', () => {
  it('deletes a template in the house', async () => {
    vi.mocked(prisma.choreTemplate.findUnique).mockResolvedValue(template as never);
    vi.mocked(prisma.choreTemplate.delete).mockResolvedValue(template as never);
    const res = await request(app).delete('/api/chore-templates/tmp-1').set('Authorization', auth());
    expect(res.status).toBe(204);
  });

  it('returns 404 for a foreign template', async () => {
    vi.mocked(prisma.choreTemplate.findUnique).mockResolvedValue(null);
    const res = await request(app).delete('/api/chore-templates/tmp-1').set('Authorization', auth());
    expect(res.status).toBe(404);
  });
});

describe('POST /api/chore-templates/:id/instantiate', () => {
  it('creates a task from a template', async () => {
    vi.mocked(prisma.choreTemplate.findUnique).mockResolvedValue(template as never);
    vi.mocked(prisma.task.create).mockResolvedValue({ id: 't1', title: 'Vacuum', day: 'MONDAY', assignee: null } as never);
    const res = await request(app)
      .post('/api/chore-templates/tmp-1/instantiate')
      .set('Authorization', auth())
      .send({ day: 'MONDAY', assigneeId: 'member-2' });
    expect(res.status).toBe(201);
    expect(prisma.task.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ title: 'Vacuum', day: 'MONDAY', houseId: 'house-1' }) }),
    );
  });

  it('returns 404 for a foreign template', async () => {
    vi.mocked(prisma.choreTemplate.findUnique).mockResolvedValue(null);
    const res = await request(app)
      .post('/api/chore-templates/tmp-1/instantiate')
      .set('Authorization', auth())
      .send({ day: 'MONDAY' });
    expect(res.status).toBe(404);
  });
});
