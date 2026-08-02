import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/lib/prisma', () => ({
  prisma: {
    member: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  },
}));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import membersRouter from '../src/routes/members';
import { prisma } from '../src/lib/prisma';

const SECRET = 'test-secret';

const app = express();
app.use(express.json());
app.use('/api/members', membersRouter);

function auth(role: 'MEMBER' | 'ADMIN' = 'MEMBER', id = 'member-1') {
  const payload = { id, houseId: 'house-1', role, name: 'Test', email: 't@example.com' };
  return `Bearer ${jwt.sign(payload, SECRET)}`;
}

describe('GET /api/members', () => {
  it('lists members of the house', async () => {
    const members = [{ id: 'm1', name: 'Alex', email: 'a@example.com', role: 'ADMIN', color: '#111' }];
    vi.mocked(prisma.member.findMany).mockResolvedValue(members as never);
    const res = await request(app).get('/api/members').set('Authorization', auth());
    expect(res.status).toBe(200);
    expect(res.body.members).toEqual(members);
    expect(prisma.member.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { houseId: 'house-1' } }));
  });

  it('rejects unauthenticated requests', async () => {
    const res = await request(app).get('/api/members');
    expect(res.status).toBe(401);
  });
});

describe('POST /api/members', () => {
  it('allows only admins to create members', async () => {
    const res = await request(app)
      .post('/api/members')
      .set('Authorization', auth('MEMBER'))
      .send({ name: 'Sam', email: 's@example.com', password: 'secret1' });
    expect(res.status).toBe(403);
  });

  it('creates a member as admin', async () => {
    vi.mocked(prisma.member.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.member.create).mockResolvedValue({ id: 'm2', name: 'Sam', email: 's@example.com', role: 'MEMBER', color: '#111' } as never);
    const res = await request(app)
      .post('/api/members')
      .set('Authorization', auth('ADMIN'))
      .send({ name: 'Sam', email: 's@example.com', password: 'secret1' });
    expect(res.status).toBe(201);
    expect(res.body.member.id).toBe('m2');
  });

  it('rejects a duplicate email', async () => {
    vi.mocked(prisma.member.findUnique).mockResolvedValue({ id: 'm', email: 's@example.com' } as never);
    const res = await request(app)
      .post('/api/members')
      .set('Authorization', auth('ADMIN'))
      .send({ name: 'Sam', email: 's@example.com', password: 'secret1' });
    expect(res.status).toBe(409);
  });
});

describe('PATCH /api/members/:id', () => {
  it('allows a member to update themselves', async () => {
    vi.mocked(prisma.member.update).mockResolvedValue({ id: 'member-1', name: 'New', email: 't@example.com', role: 'MEMBER', color: '#222' } as never);
    const res = await request(app)
      .patch('/api/members/member-1')
      .set('Authorization', auth('MEMBER'))
      .send({ name: 'New' });
    expect(res.status).toBe(200);
    expect(res.body.member.name).toBe('New');
  });

  it('forbids updating another member without admin', async () => {
    const res = await request(app)
      .patch('/api/members/member-2')
      .set('Authorization', auth('MEMBER'))
      .send({ name: 'New' });
    expect(res.status).toBe(403);
  });
});

describe('DELETE /api/members/:id', () => {
  it('allows only admins to remove members', async () => {
    const res = await request(app).delete('/api/members/member-2').set('Authorization', auth('MEMBER'));
    expect(res.status).toBe(403);
  });

  it('removes a member as admin', async () => {
    vi.mocked(prisma.member.delete).mockResolvedValue({ id: 'member-2' } as never);
    const res = await request(app).delete('/api/members/member-2').set('Authorization', auth('ADMIN'));
    expect(res.status).toBe(204);
    expect(prisma.member.delete).toHaveBeenCalledWith({ where: { id: 'member-2' } });
  });
});
