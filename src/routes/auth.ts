import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { env } from '../lib/env';
import { authRequired, type AuthedRequest } from '../middleware/auth';

const router = Router();

const registerSchema = z.object({
  houseName: z.string().min(1).max(80),
  name: z.string().min(1).max(60),
  email: z.string().email(),
  password: z.string().min(6).max(100),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

function signToken(member: { id: string; houseId: string; role: string; name: string; email: string }) {
  return jwt.sign(member, env.jwtSecret, { expiresIn: env.jwtExpiresIn as unknown as number });
}

// Register a new house + first member (admin)
router.post('/register', async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { houseName, name, email, password } = parsed.data;

  const existing = await prisma.member.findUnique({ where: { email } });
  if (existing) return res.status(409).json({ error: 'Email already registered' });

  const hash = await bcrypt.hash(password, 10);
  const house = await prisma.house.create({
    data: {
      name: houseName,
      members: { create: { name, email, password: hash, role: 'ADMIN', color: '#6366f1' } },
    },
    include: { members: true },
  });
  const member = house.members[0];
  const token = signToken({ id: member.id, houseId: house.id, role: member.role, name: member.name, email: member.email });
  res.status(201).json({ token, member: { id: member.id, name: member.name, email: member.email, role: member.role }, house: { id: house.id, name: house.name } });
});

// Login existing member
router.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { email, password } = parsed.data;

  const member = await prisma.member.findUnique({ where: { email }, include: { house: true } });
  if (!member) return res.status(401).json({ error: 'Invalid credentials' });
  const ok = await bcrypt.compare(password, member.password);
  if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

  const token = signToken({ id: member.id, houseId: member.houseId, role: member.role, name: member.name, email: member.email });
  res.json({
    token,
    member: { id: member.id, name: member.name, email: member.email, role: member.role, color: member.color },
    house: { id: member.house.id, name: member.house.name },
  });
});

// Current member profile
router.get('/me', authRequired, async (req: AuthedRequest, res) => {
  const member = await prisma.member.findUnique({
    where: { id: req.member!.id },
    select: { id: true, name: true, email: true, role: true, color: true, house: { select: { id: true, name: true } } },
  });
  if (!member) return res.status(404).json({ error: 'Member not found' });
  res.json({ member });
});

export default router;
