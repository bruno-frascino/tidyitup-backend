import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/lib/prisma', () => ({
  prisma: {
    member: { findUnique: vi.fn() },
    house: { create: vi.fn() },
  },
}));

vi.mock('bcryptjs', () => ({
  __esModule: true,
  default: { hash: vi.fn(), compare: vi.fn() },
}));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import authRouter from '../src/routes/auth';
import { prisma } from '../src/lib/prisma';

const SECRET = 'test-secret';

const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);

function token(role = 'MEMBER') {
  return jwt.sign({ id: 'member-1', houseId: 'house-1', role, name: 'Alex', email: 'a@example.com' }, SECRET);
}

describe('POST /api/auth/register', () => {
  it('creates a house with an admin member and returns a token', async () => {
    vi.mocked(prisma.member.findUnique).mockResolvedValue(null);
    vi.mocked(bcrypt.hash).mockResolvedValue('hashed');
    vi.mocked(prisma.house.create).mockResolvedValue({
      id: 'house-1',
      name: 'My Home',
      members: [{ id: 'member-1', name: 'Alex', email: 'a@example.com', role: 'ADMIN', password: 'hashed' }],
    } as never);

    const res = await request(app).post('/api/auth/register').send({
      houseName: 'My Home',
      name: 'Alex',
      email: 'a@example.com',
      password: 'secret1',
    });

    expect(res.status).toBe(201);
    expect(res.body.token).toBeDefined();
    expect(res.body.member.email).toBe('a@example.com');
    expect(res.body.member.role).toBe('ADMIN');
    expect(res.body.house.name).toBe('My Home');
  });

  it('rejects a duplicate email', async () => {
    vi.mocked(prisma.member.findUnique).mockResolvedValue({ id: 'm', email: 'a@example.com' } as never);
    const res = await request(app)
      .post('/api/auth/register')
      .send({ houseName: 'H', name: 'A', email: 'a@example.com', password: 'secret1' });
    expect(res.status).toBe(409);
  });

  it('returns 400 for invalid input', async () => {
    const res = await request(app).post('/api/auth/register').send({ name: 'A' });
    expect(res.status).toBe(400);
  });
});

describe('POST /api/auth/login', () => {
  it('logs in with valid credentials', async () => {
    vi.mocked(prisma.member.findUnique).mockResolvedValue({
      id: 'member-1',
      email: 'a@example.com',
      password: 'hashed',
      name: 'Alex',
      role: 'ADMIN',
      color: '#6366f1',
      houseId: 'house-1',
      house: { id: 'house-1', name: 'My Home' },
    } as never);
    vi.mocked(bcrypt.compare).mockResolvedValue(true);

    const res = await request(app).post('/api/auth/login').send({ email: 'a@example.com', password: 'secret1' });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
    expect(res.body.member.name).toBe('Alex');
    expect(res.body.house.name).toBe('My Home');
  });

  it('rejects a wrong password', async () => {
    vi.mocked(prisma.member.findUnique).mockResolvedValue({
      id: 'm',
      email: 'a@example.com',
      password: 'hashed',
      house: { id: 'house-1', name: 'H' },
    } as never);
    vi.mocked(bcrypt.compare).mockResolvedValue(false);
    const res = await request(app).post('/api/auth/login').send({ email: 'a@example.com', password: 'wrong' });
    expect(res.status).toBe(401);
  });

  it('rejects an unknown email', async () => {
    vi.mocked(prisma.member.findUnique).mockResolvedValue(null);
    const res = await request(app).post('/api/auth/login').send({ email: 'nope@example.com', password: 'x' });
    expect(res.status).toBe(401);
  });
});

describe('GET /api/auth/me', () => {
  it('returns the current member', async () => {
    vi.mocked(prisma.member.findUnique).mockResolvedValue({
      id: 'member-1',
      name: 'Alex',
      email: 'a@example.com',
      role: 'ADMIN',
      color: '#6366f1',
      house: { id: 'house-1', name: 'My Home' },
    } as never);
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token('ADMIN')}`);
    expect(res.status).toBe(200);
    expect(res.body.member.id).toBe('member-1');
  });

  it('returns 401 without a token', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });
});
