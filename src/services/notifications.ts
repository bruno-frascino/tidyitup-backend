import webpush from 'web-push';
import { prisma } from '../lib/prisma';
import { env } from '../lib/env';

const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
export type DayOfWeek = (typeof DAYS)[number];

export function dayOfWeek(date: Date = new Date()): DayOfWeek {
  const utcDay = date.getUTCDay();
  // JS getDay(): 0 = Sunday ... 6 = Saturday -> map to MONDAY..SUNDAY
  const iso = utcDay === 0 ? 6 : utcDay - 1;
  return DAYS[iso];
}

export function isPushConfigured() {
  return Boolean(env.vapidPublicKey && env.vapidPrivateKey);
}

export function configureWebPush() {
  if (!isPushConfigured()) return false;
  webpush.setVapidDetails(env.vapidSubject, env.vapidPublicKey, env.vapidPrivateKey);
  return true;
}

export interface TaskDigestItem {
  title: string;
  duration: number;
  assignee?: string | null;
}

// Builds the text for today's task digest in a given house.
export async function buildDailyDigest(houseId: string, day: DayOfWeek) {
  const tasks = await prisma.task.findMany({
    where: { houseId, day, status: 'PENDING' },
    select: { title: true, duration: true, assignee: { select: { name: true } } },
    orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
  });

  const total = tasks.reduce((sum, t) => sum + t.duration, 0);

  let body: string;
  if (tasks.length === 0) {
    body = 'No tasks scheduled for today. Enjoy the calm!';
  } else {
    const lines = tasks.map((t) => {
      const who = t.assignee ? ` (${t.assignee.name})` : '';
      return `• ${t.title} — ${t.duration}m${who}`;
    });
    body = `${lines.join('\n')}\nTotal: ${total}m`;
  }

  return {
    title: `${day.charAt(0) + day.slice(1).toLowerCase()} chores — ${tasks.length} task${tasks.length === 1 ? '' : 's'}`,
    body,
    total,
    count: tasks.length,
  };
}

// Sends a digest push to every subscribed device in a house.
// Returns the number of notifications sent. Prunes dead subscriptions (410).
export async function sendDailyDigestToHouse(houseId: string) {
  if (!configureWebPush()) return 0;

  const day = dayOfWeek();
  const digest = await buildDailyDigest(houseId, day);

  const subs = await prisma.pushSubscription.findMany({ where: { houseId } });
  let sent = 0;
  const dead: string[] = [];

  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        JSON.stringify({
          title: digest.title,
          body: digest.body,
          tag: `daily-digest-${day}`,
          data: { url: '/dashboard' },
        }),
      );
      sent += 1;
    } catch (err) {
      const statusCode = (err as { statusCode?: number }).statusCode;
      if (statusCode === 404 || statusCode === 410) {
        dead.push(sub.id); // subscription no longer valid
      } else {
        console.error('push send failed', statusCode, err);
      }
    }
  }

  if (dead.length > 0) {
    await prisma.pushSubscription.deleteMany({ where: { id: { in: dead } } });
  }

  return sent;
}

// Sends a "new task assigned to you" notification to one member.
export async function sendTaskAssignedNotification(memberId: string, taskTitle: string) {
  if (!configureWebPush()) return;

  const subs = await prisma.pushSubscription.findMany({ where: { memberId } });
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        JSON.stringify({
          title: 'New chore assigned to you',
          body: taskTitle,
          tag: `task-assigned-${taskTitle}`,
          data: { url: '/calendar' },
        }),
      );
    } catch (err) {
      const statusCode = (err as { statusCode?: number }).statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => undefined);
      }
    }
  }
}
