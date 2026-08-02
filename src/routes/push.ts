import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authRequired, type AuthedRequest } from '../middleware/auth';
import { sendDailyDigestToHouse } from '../services/notifications';

const router = Router();

// Public VAPID key so the frontend can subscribe (no auth needed)
router.get('/public-key', (_req, res) => {
  const publicKey = process.env.VAPID_PUBLIC_KEY || '';
  if (!publicKey) return res.status(503).json({ error: 'Push notifications are not configured on the server' });
  res.json({ publicKey });
});

router.use(authRequired);

const subscriptionSchema = z.object({
  endpoint: z.string().min(1),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

// Save a subscription for the current member
router.post('/subscribe', async (req: AuthedRequest, res) => {
  const parsed = subscriptionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { endpoint, keys } = parsed.data;

  const sub = await prisma.pushSubscription.upsert({
    where: { endpoint },
    update: { p256dh: keys.p256dh, auth: keys.auth, memberId: req.member!.id, houseId: req.member!.houseId },
    create: {
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      memberId: req.member!.id,
      houseId: req.member!.houseId,
    },
  });
  res.status(201).json({ subscription: { id: sub.id, endpoint: sub.endpoint } });
});

// Remove a subscription (user turned notifications off)
router.delete('/subscribe', async (req: AuthedRequest, res) => {
  const { endpoint } = req.body as { endpoint?: string };
  if (!endpoint) return res.status(400).json({ error: 'endpoint required' });
  await prisma.pushSubscription.deleteMany({
    where: { endpoint, memberId: req.member!.id },
  });
  res.status(204).end();
});

// Manually trigger today's digest for my house (useful for testing)
router.post('/send-digest', async (req: AuthedRequest, res) => {
  const sent = await sendDailyDigestToHouse(req.member!.houseId);
  res.json({ sent });
});

export default router;
