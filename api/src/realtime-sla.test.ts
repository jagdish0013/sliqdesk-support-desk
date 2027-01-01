import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Express } from 'express';
import { io as createClient } from 'socket.io-client';
import type { Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashSessionToken } from './auth/utils.js';
import type { AppConfig } from './config.js';
import { DEFAULT_SESSION_COOKIE_NAME } from './config.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { createRealtimeServer } from './realtime.js';
import type { RealtimeHub } from './realtime.js';
import { createSlaChecker } from './sla/checker.js';
import type { SlaChecker } from './sla/checker.js';
import { resetTestDatabase, setupTestDatabase } from './test/db.js';

const testConfig: AppConfig = {
  port: 0,
  nodeEnv: 'test',
  allowedOrigins: new Set(['http://localhost:5173']),
  cookieSecure: false,
  sessionTtlMs: 60 * 60 * 1000,
  sessionCookieName: DEFAULT_SESSION_COOKIE_NAME,
  bcryptRounds: 4,
  slaMinutes: 2,
  slaCheckSeconds: 60,
};

function getCookie(setCookieHeader: string[] | string | undefined): string {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const match = cookies.find((c) => c.startsWith(`${DEFAULT_SESSION_COOKIE_NAME}=`));
  if (!match) {
    throw new Error('Expected session cookie');
  }
  return match.split(';', 1)[0] ?? '';
}

function rawTokenFromCookie(cookie: string): string {
  return decodeURIComponent(cookie.slice(`${DEFAULT_SESSION_COOKIE_NAME}=`.length));
}

function connectSocket(
  url: string,
  options: { cookie?: string; origin?: string } = {},
): Promise<ClientSocket> {
  const extraHeaders: Record<string, string> = {};
  if (options.cookie) {
    extraHeaders.cookie = options.cookie;
  }
  if (options.origin) {
    extraHeaders.origin = options.origin;
  }

  return new Promise((resolve, reject) => {
    const socket = createClient(url, {
      transports: ['websocket'],
      autoConnect: true,
      reconnection: false,
      extraHeaders,
    });
    const onConnect = () => {
      cleanup();
      resolve(socket);
    };
    const onError = (err: Error) => {
      cleanup();
      socket.close();
      reject(err);
    };
    const cleanup = () => {
      socket.off('connect', onConnect);
      socket.off('connect_error', onError);
    };
    socket.on('connect', onConnect);
    socket.on('connect_error', onError);
  });
}

function waitForEvent<T>(socket: ClientSocket, event: string, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for event "${event}"`));
    }, timeoutMs);
    const handler = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, handler);
  });
}

function waitForDisconnect(socket: ClientSocket, timeoutMs = 3000): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!socket.connected) {
      resolve('already-disconnected');
      return;
    }
    const timer = setTimeout(() => {
      socket.off('disconnect', handler);
      reject(new Error('Timed out waiting for socket disconnect'));
    }, timeoutMs);
    const handler = (reason: string) => {
      clearTimeout(timer);
      resolve(reason);
    };
    socket.once('disconnect', handler);
  });
}

function expectNoEvent(socket: ClientSocket, event: string, waitMs = 250): Promise<void> {
  return new Promise((resolve, reject) => {
    const handler = (payload: unknown) => {
      clearTimeout(timer);
      reject(new Error(`Unexpected event "${event}": ${JSON.stringify(payload)}`));
    };
    const timer = setTimeout(() => {
      socket.off(event, handler);
      resolve();
    }, waitMs);
    socket.once(event, handler);
  });
}

async function signup(app: Express, orgName: string, name: string, email: string) {
  const res = await request(app).post('/auth/signup').send({
    organizationName: orgName,
    name,
    email,
    password: 'ValidPassword123!',
  });
  expect(res.status).toBe(201);
  return {
    cookie: getCookie(res.headers['set-cookie']),
    user: res.body.user as { id: string; role: string },
    org: res.body.organization as { id: string },
  };
}

describe('Real-Time Socket.IO and SLA Alerts', () => {
  let prisma: PrismaClient;
  let httpServer: http.Server;
  let realtime: RealtimeHub;
  let app: Express;
  let slaChecker: SlaChecker;
  let baseUrl: string;
  const openSockets: ClientSocket[] = [];

  async function track(url: string, opts: { cookie?: string; origin?: string }) {
    const s = await connectSocket(url, opts);
    openSockets.push(s);
    return s;
  }

  beforeAll(async () => {
    prisma = await setupTestDatabase();
    httpServer = http.createServer();
    realtime = createRealtimeServer(httpServer, prisma, testConfig);
    app = createApp({ prisma, config: testConfig, realtime });
    httpServer.on('request', app);
    slaChecker = createSlaChecker(prisma, realtime, 60);

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', resolve);
    });
    const addr = httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterEach(() => {
    for (const s of openSockets.splice(0)) {
      if (s.connected) {
        s.disconnect();
      }
      s.close();
    }
  });

  afterAll(async () => {
    await slaChecker.stop();
    await realtime.close();
    await prisma.$disconnect();
  });

  it('rejects unauthenticated, unknown Origin, expired session, and removed user handshakes', async () => {
    const org = await signup(app, 'Auth Org', 'Admin', 'admin@rt-auth.test');

    await expect(connectSocket(baseUrl)).rejects.toThrow(/UNAUTHENTICATED/);
    await expect(
      connectSocket(baseUrl, { cookie: org.cookie, origin: 'https://evil.example' }),
    ).rejects.toThrow(/INVALID_ORIGIN|websocket error/);

    // Expire session and verify rejection.
    const tokenHash = hashSessionToken(rawTokenFromCookie(org.cookie));
    await prisma.session.update({
      where: { tokenHash },
      data: { expiresAt: new Date(Date.now() - 10_000) },
    });
    await expect(connectSocket(baseUrl, { cookie: org.cookie })).rejects.toThrow(/SESSION_EXPIRED/);

    // Removed user rejected.
    const org2 = await signup(app, 'Auth Org 2', 'Admin 2', 'admin2@rt-auth.test');
    await prisma.user.update({ where: { id: org2.user.id }, data: { removedAt: new Date() } });
    await expect(connectSocket(baseUrl, { cookie: org2.cookie })).rejects.toThrow(
      /UNAUTHENTICATED/,
    );
  });

  it('isolates ticket and comment events by organization and sends IDs only', async () => {
    const orgA = await signup(app, 'Org A', 'Admin A', 'a@iso-rt.test');
    const orgB = await signup(app, 'Org B', 'Admin B', 'b@iso-rt.test');

    const socketA = await track(baseUrl, { cookie: orgA.cookie, origin: 'http://localhost:5173' });
    const socketB = await track(baseUrl, { cookie: orgB.cookie, origin: 'http://localhost:5173' });

    const createdEventA = waitForEvent<{ ticketId: string }>(socketA, 'ticket.created');
    const noEventB = expectNoEvent(socketB, 'ticket.created');

    const createdRes = await request(app).post('/tickets').set('Cookie', orgA.cookie).send({
      title: 'Org A ticket',
      description: 'Private',
      priority: 'high',
    });
    expect(createdRes.status).toBe(201);
    const ticketId = createdRes.body.ticket.id as string;

    const createdPayload = await createdEventA;
    await noEventB;
    expect(createdPayload).toEqual({ ticketId });
    expect(Object.keys(createdPayload)).toEqual(['ticketId']);

    const updatedEventA = waitForEvent<{ ticketId: string }>(socketA, 'ticket.updated');
    const noUpdateB = expectNoEvent(socketB, 'ticket.updated');
    expect(
      (
        await request(app)
          .patch(`/tickets/${ticketId}`)
          .set('Cookie', orgA.cookie)
          .send({ status: 'in_progress' })
      ).status,
    ).toBe(200);
    expect(await updatedEventA).toEqual({ ticketId });
    await noUpdateB;

    const commentEventA = waitForEvent<{ ticketId: string; commentId: string }>(
      socketA,
      'comment.created',
    );
    const noCommentB = expectNoEvent(socketB, 'comment.created');
    const commentRes = await request(app)
      .post(`/tickets/${ticketId}/comments`)
      .set('Cookie', orgA.cookie)
      .send({ body: 'Internal note' });
    expect(commentRes.status).toBe(201);
    expect(await commentEventA).toEqual({
      ticketId,
      commentId: commentRes.body.comment.id as string,
    });
    await noCommentB;
  });

  it('disconnects sockets on logout, role change, and member removal (and emits ticket.updated for unassigned tickets)', async () => {
    const org = await signup(app, 'Disc Org', 'Admin', 'admin@disc.test');
    const addRes = await request(app).post('/members').set('Cookie', org.cookie).send({
      name: 'Agent',
      email: 'agent@disc.test',
      role: 'AGENT',
      password: 'TempPassword123!',
    });
    const agentId = addRes.body.member.id as string;
    const login1 = await request(app)
      .post('/auth/login')
      .send({ email: 'agent@disc.test', password: 'TempPassword123!' });
    const agentCookie1 = getCookie(login1.headers['set-cookie']);

    // Logout disconnects that session's socket.
    const sLogout = await track(baseUrl, { cookie: agentCookie1 });
    const logoutDisc = waitForDisconnect(sLogout);
    expect((await request(app).post('/auth/logout').set('Cookie', agentCookie1)).status).toBe(204);
    await logoutDisc;

    // Assign a ticket, then demote to VIEWER -> disconnects agent AND emits ticket.updated to admin.
    const login2 = await request(app)
      .post('/auth/login')
      .send({ email: 'agent@disc.test', password: 'TempPassword123!' });
    const agentCookie2 = getCookie(login2.headers['set-cookie']);
    const adminSocket = await track(baseUrl, { cookie: org.cookie });
    const agentSocket2 = await track(baseUrl, { cookie: agentCookie2 });

    const ticketRes = await request(app).post('/tickets').set('Cookie', org.cookie).send({
      title: 'Assigned',
      description: 'desc',
      priority: 'medium',
      assigneeId: agentId,
    });
    const ticketId = ticketRes.body.ticket.id as string;

    const demoteDisc = waitForDisconnect(agentSocket2);
    const ticketUpdated = waitForEvent<{ ticketId: string }>(adminSocket, 'ticket.updated');
    expect(
      (
        await request(app)
          .patch(`/members/${agentId}`)
          .set('Cookie', org.cookie)
          .send({ role: 'VIEWER' })
      ).status,
    ).toBe(200);
    await demoteDisc;
    expect(await ticketUpdated).toEqual({ ticketId });

    // Reconnect and remove member -> disconnects socket immediately.
    const agentSocket3 = await track(baseUrl, { cookie: agentCookie2 });
    const removeDisc = waitForDisconnect(agentSocket3);
    expect(
      (await request(app).delete(`/members/${agentId}`).set('Cookie', org.cookie)).status,
    ).toBe(204);
    await removeDisc;
  });

  it('flags overdue tickets once only, notifies only their org, skips commented tickets, and catches due tickets on startup', async () => {
    const orgA = await signup(app, 'SLA Org A', 'Admin A', 'a@sla-rt.test');
    const orgB = await signup(app, 'SLA Org B', 'Admin B', 'b@sla-rt.test');

    const socketA = await track(baseUrl, { cookie: orgA.cookie });
    const socketB = await track(baseUrl, { cookie: orgB.cookie });

    // Ticket 1: urgent, open, past due (simulates becoming due while API was stopped).
    const dueTicket = await prisma.ticket.create({
      data: {
        organizationId: orgA.org.id,
        title: 'Due while offline',
        description: 'desc',
        status: 'open',
        priority: 'urgent',
        createdById: orgA.user.id,
        slaDueAt: new Date(Date.now() - 60_000),
      },
    });

    // Ticket 2: high, open, past due, but already has an Admin/Agent comment (firstResponseAt set).
    const answeredTicket = await prisma.ticket.create({
      data: {
        organizationId: orgA.org.id,
        title: 'Already answered',
        description: 'desc',
        status: 'open',
        priority: 'high',
        createdById: orgA.user.id,
        slaDueAt: new Date(Date.now() - 60_000),
      },
    });
    await request(app)
      .post(`/tickets/${answeredTicket.id}/comments`)
      .set('Cookie', orgA.cookie)
      .send({ body: 'We are looking into this.' });

    // Ticket 3: high, resolved, past due -> should NOT alert.
    const resolvedTicket = await prisma.ticket.create({
      data: {
        organizationId: orgA.org.id,
        title: 'Already resolved',
        description: 'desc',
        status: 'resolved',
        priority: 'high',
        createdById: orgA.user.id,
        slaDueAt: new Date(Date.now() - 60_000),
      },
    });

    const overduePromise = waitForEvent<{ ticketId: string }>(socketA, 'ticket.overdue');
    const noOverdueB = expectNoEvent(socketB, 'ticket.overdue');

    // Run two concurrent checks to prove each ticket is flagged and emitted once only.
    const [r1, r2] = await Promise.all([slaChecker.runOnce(), slaChecker.runOnce()]);
    expect(r1).toHaveLength(1);
    expect(r2).toHaveLength(1);
    expect(await overduePromise).toEqual({ ticketId: dueTicket.id });
    await noOverdueB;

    // A subsequent check does NOT alert again.
    const noRepeatA = expectNoEvent(socketA, 'ticket.overdue');
    const r3 = await slaChecker.runOnce();
    expect(r3).toHaveLength(0);
    await noRepeatA;

    const dbDue = await prisma.ticket.findUnique({ where: { id: dueTicket.id } });
    const dbAnswered = await prisma.ticket.findUnique({ where: { id: answeredTicket.id } });
    const dbResolved = await prisma.ticket.findUnique({ where: { id: resolvedTicket.id } });
    expect(dbDue?.overdueAt).not.toBeNull();
    expect(dbAnswered?.overdueAt).toBeNull();
    expect(dbResolved?.overdueAt).toBeNull();
  });

  it('runs the SLA check immediately on startup to catch tickets that became due while stopped', async () => {
    const org = await signup(app, 'Startup SLA Org', 'Admin', 'admin@startup-sla.test');
    const socket = await track(baseUrl, { cookie: org.cookie });

    const offlineTicket = await prisma.ticket.create({
      data: {
        organizationId: org.org.id,
        title: 'Offline overdue ticket',
        description: 'desc',
        status: 'in_progress',
        priority: 'high',
        createdById: org.user.id,
        slaDueAt: new Date(Date.now() - 5 * 60_000),
      },
    });

    const overduePromise = waitForEvent<{ ticketId: string }>(socket, 'ticket.overdue');
    const startupChecker = createSlaChecker(prisma, realtime, 3600);
    startupChecker.start();
    try {
      expect(await overduePromise).toEqual({ ticketId: offlineTicket.id });
    } finally {
      await startupChecker.stop();
    }

    const updated = await prisma.ticket.findUnique({ where: { id: offlineTicket.id } });
    expect(updated?.overdueAt).not.toBeNull();
  });
});
