import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authRequired, adminRequired, type AuthedRequest } from '../middleware/auth';

const router = Router();
router.use(authRequired);

const createMemberSchema = z.object({
  name: z.string().min(1).max(60),
  email: z.string().email(),
  password: z.string().min(6).max(100),
  color: z.string().optional(),
  role: z.enum(['MEMBER', 'ADMIN']).optional(),
});

// List members of my house
router.get('/', async (req: AuthedRequest, res) => {
  const members = await prisma.member.findMany({
    where: { houseId: req.member!.houseId },
    select: { id: true, name: true, email: true, role: true, color: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
  res.json({ members });
});

// Add a member to my house (admin only)
router.post('/', adminRequired, async (req: AuthedRequest, res) => {
  const parsed = createMemberSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { name, email, password, color, role } = parsed.data;

  const existing = await prisma.member.findUnique({ where: { email } });
  if (existing) return res.status(409).json({ error: 'Email already registered' });

  const hash = await bcrypt.hash(password, 10);
  const member = await prisma.member.create({
    data: { name, email, password: hash, color: color || '#6366f1', role: role || 'MEMBER', houseId: req.member!.houseId },
    select: { id: true, name: true, email: true, role: true, color: true },
  });
  res.status(201).json({ member });
});

// Update a member (color / name)
router.patch('/:id', async (req: AuthedRequest, res) => {
  const { id } = req.params;
  const { name, color } = req.body as { name?: string; color?: string };
  // Only self or admin
  if (id !== req.member!.id && req.member!.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Not allowed' });
  }
  const member = await prisma.member.update({
    where: { id },
    data: { ...(name ? { name } : {}), ...(color ? { color } : {}) },
    select: { id: true, name: true, email: true, role: true, color: true },
  });
  res.json({ member });
});

// Remove a member (admin only)
router.delete('/:id', adminRequired, async (req: AuthedRequest, res) => {
  const { id } = req.params;
  await prisma.member.delete({ where: { id } });
  res.status(204).end();
});

export default router;
