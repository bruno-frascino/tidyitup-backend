import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/lib/prisma', () => ({
  prisma: {
    pushSubscription: { upsert: vi.fn(), deleteMany: vi.fn() },
  },
}));

import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import pushRouter from '../src/routes/push';
import { prisma } from '../src/lib/prisma';

const SECRET = 'test-secret';

const app = express();
app.use(express.json());
app.use('/api/push', pushRouter);

function auth() {
  return `Bearer ${jwt.sign({ id: 'member-1', houseId: 'house-1', role: 'MEMBER', name: 'Test', email: 't@example.com' }, SECRET)}`;
}

describe('GET /api/push/public-key', () => {
  it('returns 503 when VAPID keys are not configured', async () => {
    const res = await request(app).get('/api/push/public-key');
    expect(res.status).toBe(503);
    expect(res.body.error).toBeDefined();
  });
});

describe('POST /api/push/subscribe', () => {
  const body = {
    endpoint: 'https://push.example.com/endpoint-1',
    keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
  };

  it('saves a subscription', async () => {
    vi.mocked(prisma.pushSubscription.upsert).mockResolvedValue({ id: 'sub-1', endpoint: body.endpoint } as never);
    const res = await request(app).post('/api/push/subscribe').set('Authorization', auth()).send(body);
    expect(res.status).toBe(201);
    expect(res.body.subscription.id).toBe('sub-1');
  });

  it('returns 400 for an invalid subscription', async () => {
    const res = await request(app).post('/api/push/subscribe').set('Authorization', auth()).send({ endpoint: '' });
    expect(res.status).toBe(400);
  });
});

describe('DELETE /api/push/subscribe', () => {
  it('removes a subscription', async () => {
    vi.mocked(prisma.pushSubscription.deleteMany).mockResolvedValue({ count: 1 });
    const res = await request(app)
      .delete('/api/push/subscribe')
      .set('Authorization', auth())
      .send({ endpoint: 'https://push.example.com/endpoint-1' });
    expect(res.status).toBe(204);
    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({
      where: { endpoint: 'https://push.example.com/endpoint-1', memberId: 'member-1' },
    });
  });

  it('returns 400 when endpoint is missing', async () => {
    const res = await request(app).delete('/api/push/subscribe').set('Authorization', auth()).send({});
    expect(res.status).toBe(400);
  });
});

describe('POST /api/push/send-digest', () => {
  it('returns 0 sent when push is not configured', async () => {
    const res = await request(app).post('/api/push/send-digest').set('Authorization', auth());
    expect(res.status).toBe(200);
    expect(res.body.sent).toBe(0);
  });
});
