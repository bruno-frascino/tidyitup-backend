import express from 'express';
import cors from 'cors';
import cron from 'node-cron';
import { env } from './lib/env';
import { prisma } from './lib/prisma';
import authRoutes from './routes/auth';
import memberRoutes from './routes/members';
import taskRoutes from './routes/tasks';
import choreTemplateRoutes from './routes/choreTemplates';
import pushRoutes from './routes/push';
import { sendDailyDigestToHouse } from './services/notifications';

const app = express();

app.use(cors({ origin: env.clientOrigin, credentials: true }));
app.use(express.json());

app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'tidyitup-backend' }));

app.use('/api/auth', authRoutes);
app.use('/api/members', memberRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/chore-templates', choreTemplateRoutes);
app.use('/api/push', pushRoutes);

// 404
app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

// Error handler
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

// Scheduled daily digest: reminds each house of today's chores.
// Enabled via ENABLE_DAILY_DIGEST=true and requires VAPID keys.
if (env.enableDailyDigest) {
  const [hour, minute] = env.dailyDigestTime.split(':').map(Number);
  cron.schedule(`${minute} ${hour} * * *`, async () => {
    console.log(`[cron] sending daily digest (${env.dailyDigestTime})`);
    const houses = await prisma.house.findMany({ select: { id: true } });
    for (const house of houses) {
      try {
        await sendDailyDigestToHouse(house.id);
      } catch (err) {
        console.error(`[cron] digest failed for house ${house.id}`, err);
      }
    }
  });
  console.log(`[cron] daily digest scheduled for ${env.dailyDigestTime}`);
} else {
  console.log('[cron] daily digest disabled (set ENABLE_DAILY_DIGEST=true to enable)');
}

app.listen(env.port, () => {
  console.log(`TidyItUp backend running on http://localhost:${env.port} (${env.nodeEnv})`);
});
