import { describe, it, expect, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { authRequired, adminRequired } from '../src/middleware/auth';

const SECRET = 'test-secret';

function makeRes() {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  } as unknown as { status: ReturnType<typeof vi.fn>; json: ReturnType<typeof vi.fn> };
}

describe('authRequired', () => {
  it('attaches the member payload for a valid token', () => {
    const token = jwt.sign({ id: 'm1', houseId: 'h1', role: 'MEMBER', name: 'T', email: 't@example.com' }, SECRET);
    const req = { headers: { authorization: `Bearer ${token}` } } as never;
    const res = makeRes();
    const next = vi.fn();
    authRequired(req, res as never, next);
    expect(next).toHaveBeenCalled();
    expect((req as { member?: { id: string } }).member?.id).toBe('m1');
  });

  it('returns 401 when the authorization header is missing', () => {
    const req = { headers: {} } as never;
    const res = makeRes();
    const next = vi.fn();
    authRequired(req, res as never, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: expect.any(String) });
  });

  it('returns 401 for an invalid token', () => {
    const req = { headers: { authorization: 'Bearer not-a-token' } } as never;
    const res = makeRes();
    const next = vi.fn();
    authRequired(req, res as never, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });
});

describe('adminRequired', () => {
  it('passes for admin members', () => {
    const req = { member: { role: 'ADMIN' } } as never;
    const res = makeRes();
    const next = vi.fn();
    adminRequired(req, res as never, next);
    expect(next).toHaveBeenCalled();
  });

  it('returns 403 for non-admin members', () => {
    const req = { member: { role: 'MEMBER' } } as never;
    const res = makeRes();
    const next = vi.fn();
    adminRequired(req, res as never, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });
});
