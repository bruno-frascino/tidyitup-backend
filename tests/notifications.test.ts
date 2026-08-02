import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/lib/env', () => ({
  env: {
    port: 4000,
    jwtSecret: 'test-secret',
    jwtExpiresIn: '7d',
    clientOrigin: 'http://localhost:3000',
    nodeEnv: 'test',
    vapidPublicKey: 'public-key',
    vapidPrivateKey: 'private-key',
    vapidSubject: 'mailto:test@tidyitup.app',
    dailyDigestTime: '07:30',
    enableDailyDigest: true,
  },
}));

vi.mock('../src/lib/prisma', () => ({
  prisma: {
    task: { findMany: vi.fn() },
    pushSubscription: {
      findMany: vi.fn(),
      deleteMany: vi.fn(),
      delete: vi.fn().mockResolvedValue({}),
    },
  },
}));

vi.mock('web-push', () => ({
  default: { setVapidDetails: vi.fn(), sendNotification: vi.fn() },
}));

import webpush from 'web-push';
import { prisma } from '../src/lib/prisma';
import {
  dayOfWeek,
  isPushConfigured,
  configureWebPush,
  buildDailyDigest,
  sendDailyDigestToHouse,
  sendTaskAssignedNotification,
} from '../src/services/notifications';

describe('dayOfWeek', () => {
  // 2026-08-03 is a Monday (UTC)
  const cases: Array<[number, string]> = [
    [3, 'MONDAY'],
    [4, 'TUESDAY'],
    [5, 'WEDNESDAY'],
    [6, 'THURSDAY'],
    [7, 'FRIDAY'],
    [8, 'SATURDAY'],
    [9, 'SUNDAY'],
  ];

  it('maps every weekday correctly', () => {
    for (const [day, expected] of cases) {
      expect(dayOfWeek(new Date(Date.UTC(2026, 7, day)))).toBe(expected);
    }
  });

  it('defaults to the current date', () => {
    expect(dayOfWeek()).toBe(dayOfWeek(new Date()));
  });
});

describe('push configuration', () => {
  it('is configured when VAPID keys are present', () => {
    expect(isPushConfigured()).toBe(true);
  });

  it('registers VAPID details with web-push', () => {
    expect(configureWebPush()).toBe(true);
    expect(webpush.setVapidDetails).toHaveBeenCalledWith('mailto:test@tidyitup.app', 'public-key', 'private-key');
  });
});

describe('buildDailyDigest', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns a calm message when there are no tasks', async () => {
    vi.mocked(prisma.task.findMany).mockResolvedValue([]);
    const digest = await buildDailyDigest('house-1', 'MONDAY');
    expect(digest.title).toBe('Monday chores — 0 tasks');
    expect(digest.body).toContain('No tasks scheduled for today');
    expect(digest.total).toBe(0);
    expect(digest.count).toBe(0);
  });

  it('lists tasks with assignees and totals minutes', async () => {
    vi.mocked(prisma.task.findMany).mockResolvedValue([
      { title: 'Clean kitchen', duration: 30, assignee: { name: 'Alex' } },
      { title: 'Take out trash', duration: 15, assignee: null },
    ]);
    const digest = await buildDailyDigest('house-1', 'FRIDAY');
    expect(digest.title).toBe('Friday chores — 2 tasks');
    expect(digest.body).toContain('Clean kitchen — 30m (Alex)');
    expect(digest.body).toContain('Take out trash — 15m');
    expect(digest.total).toBe(45);
    expect(digest.count).toBe(2);
    expect(prisma.task.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { houseId: 'house-1', day: 'FRIDAY', status: 'PENDING' } }),
    );
  });

  it('pluralizes the task count', async () => {
    vi.mocked(prisma.task.findMany).mockResolvedValue([{ title: 'Only one', duration: 5, assignee: null }]);
    const digest = await buildDailyDigest('house-1', 'TUESDAY');
    expect(digest.title).toBe('Tuesday chores — 1 task');
  });
});

describe('sendDailyDigestToHouse', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends a digest to every subscription and prunes dead ones', async () => {
    vi.mocked(prisma.task.findMany).mockResolvedValue([{ title: 'Task A', duration: 10, assignee: null }]);
    vi.mocked(prisma.pushSubscription.findMany).mockResolvedValue([
      { id: 'sub-1', endpoint: 'https://endpoint/1', p256dh: 'k1', auth: 'a1' },
      { id: 'sub-2', endpoint: 'https://endpoint/2', p256dh: 'k2', auth: 'a2' },
    ]);
    vi.mocked(webpush.sendNotification)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce({ statusCode: 410 });

    const sent = await sendDailyDigestToHouse('house-1');

    expect(sent).toBe(1);
    expect(webpush.sendNotification).toHaveBeenCalledTimes(2);
    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['sub-2'] } } });
  });

  it('prunes subscriptions that return 404', async () => {
    vi.mocked(prisma.pushSubscription.findMany).mockResolvedValue([
      { id: 'sub-1', endpoint: 'https://endpoint/1', p256dh: 'k1', auth: 'a1' },
    ]);
    vi.mocked(webpush.sendNotification).mockRejectedValueOnce({ statusCode: 404 });

    const sent = await sendDailyDigestToHouse('house-1');

    expect(sent).toBe(0);
    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalled();
  });

  it('logs but keeps subscriptions on other errors', async () => {
    vi.mocked(prisma.pushSubscription.findMany).mockResolvedValue([
      { id: 'sub-1', endpoint: 'https://endpoint/1', p256dh: 'k1', auth: 'a1' },
    ]);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(webpush.sendNotification).mockRejectedValueOnce({ statusCode: 500 });

    const sent = await sendDailyDigestToHouse('house-1');

    expect(sent).toBe(0);
    expect(prisma.pushSubscription.deleteMany).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});

describe('sendTaskAssignedNotification', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends to every subscription of the member', async () => {
    vi.mocked(prisma.pushSubscription.findMany).mockResolvedValue([
      { id: 'sub-1', endpoint: 'https://endpoint/1', p256dh: 'k1', auth: 'a1' },
    ]);
    vi.mocked(webpush.sendNotification).mockResolvedValue(undefined);

    await sendTaskAssignedNotification('member-1', 'New chore');

    expect(prisma.pushSubscription.findMany).toHaveBeenCalledWith({ where: { memberId: 'member-1' } });
    expect(webpush.sendNotification).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: 'https://endpoint/1' }),
      expect.stringContaining('New chore'),
    );
  });

  it('deletes a dead subscription on 410', async () => {
    vi.mocked(prisma.pushSubscription.findMany).mockResolvedValue([
      { id: 'sub-1', endpoint: 'https://endpoint/1', p256dh: 'k1', auth: 'a1' },
    ]);
    vi.mocked(webpush.sendNotification).mockRejectedValueOnce({ statusCode: 410 });

    await sendTaskAssignedNotification('member-1', 'New chore');

    expect(prisma.pushSubscription.delete).toHaveBeenCalledWith({ where: { id: 'sub-1' } });
  });
});
