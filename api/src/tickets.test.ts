import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import type { AppConfig } from './config.js';
import { DEFAULT_SESSION_COOKIE_NAME } from './config.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { resetTestDatabase, setupTestDatabase } from './test/db.js';

const SLA_MINUTES = 2;

const testConfig: AppConfig = {
  port: 3000,
  nodeEnv: 'test',
  allowedOrigins: new Set(['http://localhost:5173']),
  cookieSecure: false,
  sessionTtlMs: 60 * 60 * 1000,
  sessionCookieName: DEFAULT_SESSION_COOKIE_NAME,
  bcryptRounds: 4,
  slaMinutes: SLA_MINUTES,
  slaCheckSeconds: 10,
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

async function signup(
  app: Express,
  organizationName: string,
  name: string,
  email: string,
  password = 'ValidPassword123!',
) {
  const res = await request(app)
    .post('/auth/signup')
    .send({ organizationName, name, email, password });
  expect(res.status).toBe(201);
  return {
    cookie: getCookie(res.headers['set-cookie']),
    user: res.body.user as { id: string; name: string; email: string; role: string },
    organization: res.body.organization as { id: string; name: string },
  };
}

async function addAndLoginMember(
  app: Express,
  adminCookie: string,
  name: string,
  email: string,
  role: 'ADMIN' | 'AGENT' | 'VIEWER',
) {
  const password = 'TempPassword123!';
  const added = await request(app)
    .post('/members')
    .set('Cookie', adminCookie)
    .send({ name, email, role, password });
  expect(added.status).toBe(201);

  const loginRes = await request(app).post('/auth/login').send({ email, password });
  expect(loginRes.status).toBe(200);

  return {
    id: added.body.member.id as string,
    cookie: getCookie(loginRes.headers['set-cookie']),
  };
}

describe('Tickets and Comments API', () => {
  let prisma: PrismaClient;
  let app: Express;

  beforeAll(async () => {
    prisma = await setupTestDatabase();
    app = createApp({ prisma, config: testConfig });
  });

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('requires authentication on all ticket and comment routes', async () => {
    const id = '00000000-0000-4000-8000-000000000001';
    expect((await request(app).get('/tickets')).status).toBe(401);
    expect((await request(app).post('/tickets').send({})).status).toBe(401);
    expect((await request(app).get(`/tickets/${id}`)).status).toBe(401);
    expect((await request(app).patch(`/tickets/${id}`).send({})).status).toBe(401);
    expect((await request(app).get(`/tickets/${id}/comments`)).status).toBe(401);
    expect((await request(app).post(`/tickets/${id}/comments`).send({})).status).toBe(401);
  });

  it('enforces role permissions across VIEWER, AGENT, and ADMIN', async () => {
    const org = await signup(app, 'Perm Org', 'Admin', 'admin@perm.test');
    const agent1 = await addAndLoginMember(app, org.cookie, 'Agent 1', 'agent1@perm.test', 'AGENT');
    const agent2 = await addAndLoginMember(app, org.cookie, 'Agent 2', 'agent2@perm.test', 'AGENT');
    const viewer = await addAndLoginMember(app, org.cookie, 'Viewer', 'viewer@perm.test', 'VIEWER');

    // VIEWER cannot create tickets.
    const viewerCreate = await request(app)
      .post('/tickets')
      .set('Cookie', viewer.cookie)
      .send({ title: 'No', description: 'Nope', priority: 'low' });
    expect(viewerCreate.status).toBe(403);

    // AGENT creates an unassigned ticket.
    const createRes = await request(app)
      .post('/tickets')
      .set('Cookie', agent1.cookie)
      .send({ title: 'Help', description: 'Need help', priority: 'medium' });
    expect(createRes.status).toBe(201);
    expect(createRes.body.ticket.status).toBe('open');
    expect(createRes.body.ticket.assigneeId).toBeNull();
    const ticketId = createRes.body.ticket.id as string;

    // VIEWER can view ticket list, detail, and comments, but cannot update or comment.
    expect((await request(app).get('/tickets').set('Cookie', viewer.cookie)).status).toBe(200);
    expect(
      (await request(app).get(`/tickets/${ticketId}`).set('Cookie', viewer.cookie)).status,
    ).toBe(200);
    expect(
      (await request(app).get(`/tickets/${ticketId}/comments`).set('Cookie', viewer.cookie)).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .patch(`/tickets/${ticketId}`)
          .set('Cookie', viewer.cookie)
          .send({ priority: 'high' })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/tickets/${ticketId}/comments`)
          .set('Cookie', viewer.cookie)
          .send({ body: 'Hi' })
      ).status,
    ).toBe(403);

    // AGENT can update unassigned ticket and assign it to agent1.
    const assignRes = await request(app)
      .patch(`/tickets/${ticketId}`)
      .set('Cookie', agent1.cookie)
      .send({ assigneeId: agent1.id, status: 'in_progress' });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.ticket.assigneeId).toBe(agent1.id);

    // AGENT 2 cannot update ticket assigned to AGENT 1.
    const agent2Patch = await request(app)
      .patch(`/tickets/${ticketId}`)
      .set('Cookie', agent2.cookie)
      .send({ priority: 'high' });
    expect(agent2Patch.status).toBe(403);

    // ADMIN can update any ticket (even one assigned to AGENT 1).
    const adminPatch = await request(app)
      .patch(`/tickets/${ticketId}`)
      .set('Cookie', org.cookie)
      .send({ priority: 'high' });
    expect(adminPatch.status).toBe(200);
    expect(adminPatch.body.ticket.priority).toBe('high');

    // Response never exposes passwordHash.
    expect(JSON.stringify(adminPatch.body)).not.toContain('passwordHash');
  });

  it('validates assignee rules (same org active ADMIN/AGENT only)', async () => {
    const orgA = await signup(app, 'Org A', 'Admin A', 'admin@a.test');
    const orgB = await signup(app, 'Org B', 'Admin B', 'admin@b.test');
    const viewer = await addAndLoginMember(app, orgA.cookie, 'Viewer', 'viewer@a.test', 'VIEWER');
    const removed = await addAndLoginMember(app, orgA.cookie, 'Gone', 'gone@a.test', 'AGENT');
    expect(
      (await request(app).delete(`/members/${removed.id}`).set('Cookie', orgA.cookie)).status,
    ).toBe(204);

    for (const badAssignee of [viewer.id, removed.id, orgB.user.id]) {
      const res = await request(app).post('/tickets').set('Cookie', orgA.cookie).send({
        title: 'Bad assignee',
        description: 'Should fail',
        priority: 'medium',
        assigneeId: badAssignee,
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_ASSIGNEE');
    }

    const okRes = await request(app).post('/tickets').set('Cookie', orgA.cookie).send({
      title: 'Good assignee',
      description: 'Should work',
      priority: 'medium',
      assigneeId: orgA.user.id,
    });
    expect(okRes.status).toBe(201);

    const unassignRes = await request(app)
      .patch(`/tickets/${okRes.body.ticket.id}`)
      .set('Cookie', orgA.cookie)
      .send({ assigneeId: null });
    expect(unassignRes.status).toBe(200);
    expect(unassignRes.body.ticket.assigneeId).toBeNull();
  });

  it('returns 404 for another organization ticket and comments', async () => {
    const orgA = await signup(app, 'Org A', 'Admin A', 'a@iso.test');
    const orgB = await signup(app, 'Org B', 'Admin B', 'b@iso.test');

    const created = await request(app).post('/tickets').set('Cookie', orgA.cookie).send({
      title: 'Secret A',
      description: 'Org A only',
      priority: 'high',
    });
    const ticketId = created.body.ticket.id as string;

    const listB = await request(app).get('/tickets').set('Cookie', orgB.cookie);
    expect(listB.status).toBe(200);
    expect(listB.body.tickets).toHaveLength(0);
    expect(listB.body.pagination.total).toBe(0);

    expect((await request(app).get(`/tickets/${ticketId}`).set('Cookie', orgB.cookie)).status).toBe(
      404,
    );
    expect(
      (
        await request(app)
          .patch(`/tickets/${ticketId}`)
          .set('Cookie', orgB.cookie)
          .send({ priority: 'low' })
      ).status,
    ).toBe(404);
    expect(
      (await request(app).get(`/tickets/${ticketId}/comments`).set('Cookie', orgB.cookie)).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .post(`/tickets/${ticketId}/comments`)
          .set('Cookie', orgB.cookie)
          .send({ body: 'Sneaky' })
      ).status,
    ).toBe(404);
  });

  it('enforces all allowed and blocked status transitions and locks closed tickets', async () => {
    const org = await signup(app, 'Flow Org', 'Admin', 'admin@flow.test');
    const createTicket = async () => {
      const res = await request(app)
        .post('/tickets')
        .set('Cookie', org.cookie)
        .send({ title: 'Flow', description: 'Test', priority: 'low' });
      expect(res.status).toBe(201);
      return res.body.ticket.id as string;
    };

    const t1 = await createTicket();
    // Reject extra fields on PATCH (title/description/organizationId/slaDueAt not allowed).
    const extraField = await request(app)
      .patch(`/tickets/${t1}`)
      .set('Cookie', org.cookie)
      .send({ title: 'Hacked' });
    expect(extraField.status).toBe(400);

    // Blocked from open: open -> resolved
    expect(
      (
        await request(app)
          .patch(`/tickets/${t1}`)
          .set('Cookie', org.cookie)
          .send({ status: 'resolved' })
      ).status,
    ).toBe(409);

    // Allowed: open -> in_progress -> open -> in_progress -> resolved -> in_progress -> resolved -> closed
    for (const next of [
      'in_progress',
      'open',
      'in_progress',
      'resolved',
      'in_progress',
      'resolved',
    ]) {
      const res = await request(app)
        .patch(`/tickets/${t1}`)
        .set('Cookie', org.cookie)
        .send({ status: next });
      expect(res.status).toBe(200);
      expect(res.body.ticket.status).toBe(next);
    }

    // Blocked from resolved: resolved -> open
    expect(
      (
        await request(app)
          .patch(`/tickets/${t1}`)
          .set('Cookie', org.cookie)
          .send({ status: 'open' })
      ).status,
    ).toBe(409);

    // Blocked from in_progress: in_progress -> closed
    const t2 = await createTicket();
    expect(
      (
        await request(app)
          .patch(`/tickets/${t2}`)
          .set('Cookie', org.cookie)
          .send({ status: 'in_progress' })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .patch(`/tickets/${t2}`)
          .set('Cookie', org.cookie)
          .send({ status: 'closed' })
      ).status,
    ).toBe(409);

    // Allowed: open -> closed directly on t2? No, close t1 from resolved.
    const closeRes = await request(app)
      .patch(`/tickets/${t1}`)
      .set('Cookie', org.cookie)
      .send({ status: 'closed' });
    expect(closeRes.status).toBe(200);

    // Closed ticket rejects updates and comments with 409 TICKET_CLOSED.
    for (const payload of [{ status: 'open' }, { priority: 'urgent' }, { assigneeId: null }]) {
      const res = await request(app)
        .patch(`/tickets/${t1}`)
        .set('Cookie', org.cookie)
        .send(payload);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('TICKET_CLOSED');
    }
    const commentOnClosed = await request(app)
      .post(`/tickets/${t1}/comments`)
      .set('Cookie', org.cookie)
      .send({ body: 'Too late' });
    expect(commentOnClosed.status).toBe(409);
    expect(commentOnClosed.body.error.code).toBe('TICKET_CLOSED');

    // Allowed: open -> closed directly.
    const t3 = await createTicket();
    expect(
      (
        await request(app)
          .patch(`/tickets/${t3}`)
          .set('Cookie', org.cookie)
          .send({ status: 'closed' })
      ).status,
    ).toBe(200);
  });

  it('supports filters, pagination (max 100), stable sort, and oldest-first comments', async () => {
    const org = await signup(app, 'List Org', 'Admin', 'admin@list.test');
    const agent = await addAndLoginMember(app, org.cookie, 'Agent', 'agent@list.test', 'AGENT');

    const t1 = await request(app).post('/tickets').set('Cookie', org.cookie).send({
      title: 'T1',
      description: 'd1',
      priority: 'low',
      assigneeId: agent.id,
    });
    const t2 = await request(app).post('/tickets').set('Cookie', org.cookie).send({
      title: 'T2',
      description: 'd2',
      priority: 'high',
    });
    await request(app).post('/tickets').set('Cookie', org.cookie).send({
      title: 'T3',
      description: 'd3',
      priority: 'high',
      assigneeId: agent.id,
    });
    await request(app)
      .patch(`/tickets/${t2.body.ticket.id}`)
      .set('Cookie', org.cookie)
      .send({ status: 'in_progress' });

    const limitTooHigh = await request(app).get('/tickets?limit=101').set('Cookie', org.cookie);
    expect(limitTooHigh.status).toBe(400);

    const page1 = await request(app).get('/tickets?page=1&limit=2').set('Cookie', org.cookie);
    expect(page1.status).toBe(200);
    expect(page1.body.tickets).toHaveLength(2);
    expect(page1.body.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });

    const page2 = await request(app).get('/tickets?page=2&limit=2').set('Cookie', org.cookie);
    expect(page2.body.tickets).toHaveLength(1);

    const unassigned = await request(app)
      .get('/tickets?assignee=unassigned')
      .set('Cookie', org.cookie);
    expect(unassigned.body.pagination.total).toBe(1);
    expect(unassigned.body.tickets[0].id).toBe(t2.body.ticket.id);

    const byAgentAndPriority = await request(app)
      .get(`/tickets?priority=high&assignee=${agent.id}&status=open`)
      .set('Cookie', org.cookie);
    expect(byAgentAndPriority.body.pagination.total).toBe(1);

    // Comments oldest-first and paginated.
    const ticketId = t1.body.ticket.id as string;
    for (const body of ['First', 'Second', 'Third']) {
      expect(
        (
          await request(app)
            .post(`/tickets/${ticketId}/comments`)
            .set('Cookie', org.cookie)
            .send({ body })
        ).status,
      ).toBe(201);
    }
    const cPage1 = await request(app)
      .get(`/tickets/${ticketId}/comments?page=1&limit=2`)
      .set('Cookie', org.cookie);
    expect(cPage1.status).toBe(200);
    expect(cPage1.body.comments.map((c: { body: string }) => c.body)).toEqual(['First', 'Second']);
    expect(cPage1.body.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });

    const cPage2 = await request(app)
      .get(`/tickets/${ticketId}/comments?page=2&limit=2`)
      .set('Cookie', org.cookie);
    expect(cPage2.body.comments.map((c: { body: string }) => c.body)).toEqual(['Third']);
  });

  it('computes and maintains SLA fields accurately across priority changes and comments', async () => {
    const org = await signup(app, 'SLA Org', 'Admin', 'admin@sla.test');

    // Low ticket has no SLA deadline.
    const lowRes = await request(app).post('/tickets').set('Cookie', org.cookie).send({
      title: 'Low',
      description: 'desc',
      priority: 'low',
    });
    expect(lowRes.body.ticket.slaDueAt).toBeNull();
    const lowId = lowRes.body.ticket.id as string;

    // Raising low -> high sets slaDueAt from now.
    const beforeRaise = Date.now();
    const raised = await request(app)
      .patch(`/tickets/${lowId}`)
      .set('Cookie', org.cookie)
      .send({ priority: 'high' });
    const afterRaise = Date.now();
    expect(raised.status).toBe(200);
    const dueMs = new Date(raised.body.ticket.slaDueAt as string).getTime();
    expect(dueMs).toBeGreaterThanOrEqual(beforeRaise + SLA_MINUTES * 60_000 - 1000);
    expect(dueMs).toBeLessThanOrEqual(afterRaise + SLA_MINUTES * 60_000 + 1000);

    // Changing high -> urgent keeps the exact same slaDueAt.
    const toUrgent = await request(app)
      .patch(`/tickets/${lowId}`)
      .set('Cookie', org.cookie)
      .send({ priority: 'urgent' });
    expect(toUrgent.body.ticket.slaDueAt).toBe(raised.body.ticket.slaDueAt);

    // Simulate ticket marked overdue, then lowering urgent -> medium clears slaDueAt and overdueAt.
    await prisma.ticket.update({
      where: { id: lowId },
      data: { overdueAt: new Date() },
    });
    const lowered = await request(app)
      .patch(`/tickets/${lowId}`)
      .set('Cookie', org.cookie)
      .send({ priority: 'medium' });
    expect(lowered.body.ticket.slaDueAt).toBeNull();
    expect(lowered.body.ticket.overdueAt).toBeNull();

    // High ticket created directly sets slaDueAt = createdAt + SLA_MINUTES.
    const highRes = await request(app).post('/tickets').set('Cookie', org.cookie).send({
      title: 'High',
      description: 'desc',
      priority: 'high',
    });
    const highTicket = highRes.body.ticket;
    const expectedDue = new Date(highTicket.createdAt as string).getTime() + SLA_MINUTES * 60_000;
    expect(new Date(highTicket.slaDueAt as string).getTime()).toBe(expectedDue);

    // Mark overdue, add first comment -> sets firstResponseAt and clears overdueAt.
    await prisma.ticket.update({
      where: { id: highTicket.id },
      data: { overdueAt: new Date() },
    });
    const firstComment = await request(app)
      .post(`/tickets/${highTicket.id}/comments`)
      .set('Cookie', org.cookie)
      .send({ body: 'First response' });
    expect(firstComment.status).toBe(201);

    const afterFirst = await request(app)
      .get(`/tickets/${highTicket.id}`)
      .set('Cookie', org.cookie);
    expect(afterFirst.body.ticket.firstResponseAt).toBe(firstComment.body.comment.createdAt);
    expect(afterFirst.body.ticket.overdueAt).toBeNull();

    // Second comment must not overwrite firstResponseAt.
    await request(app)
      .post(`/tickets/${highTicket.id}/comments`)
      .set('Cookie', org.cookie)
      .send({ body: 'Follow-up' });
    const afterSecond = await request(app)
      .get(`/tickets/${highTicket.id}`)
      .set('Cookie', org.cookie);
    expect(afterSecond.body.ticket.firstResponseAt).toBe(firstComment.body.comment.createdAt);

    // Lowering then raising after firstResponseAt does NOT set a new slaDueAt.
    await request(app)
      .patch(`/tickets/${highTicket.id}`)
      .set('Cookie', org.cookie)
      .send({ priority: 'low' });
    const reRaised = await request(app)
      .patch(`/tickets/${highTicket.id}`)
      .set('Cookie', org.cookie)
      .send({ priority: 'urgent' });
    expect(reRaised.body.ticket.slaDueAt).toBeNull();
  });

  it('serializes concurrent agent updates safely on an unassigned ticket', async () => {
    const org = await signup(app, 'Race Org', 'Admin', 'admin@race.test');
    const agent1 = await addAndLoginMember(app, org.cookie, 'Agent 1', 'a1@race.test', 'AGENT');
    const agent2 = await addAndLoginMember(app, org.cookie, 'Agent 2', 'a2@race.test', 'AGENT');

    const created = await request(app).post('/tickets').set('Cookie', org.cookie).send({
      title: 'Contested',
      description: 'desc',
      priority: 'urgent',
    });
    const ticketId = created.body.ticket.id as string;

    const [claimRes, closeRes] = await Promise.all([
      request(app)
        .patch(`/tickets/${ticketId}`)
        .set('Cookie', agent1.cookie)
        .send({ assigneeId: agent1.id }),
      request(app)
        .patch(`/tickets/${ticketId}`)
        .set('Cookie', agent2.cookie)
        .send({ status: 'closed' }),
    ]);

    const pair = [claimRes.status, closeRes.status].sort((a, b) => a - b);
    expect(pair[0]).toBe(200);
    // If agent1 claimed first, agent2 gets 403; if agent2 closed first, agent1 gets 409.
    expect([403, 409]).toContain(pair[1]);

    // Concurrent comments keep the first response timestamp.
    const t2 = await request(app).post('/tickets').set('Cookie', org.cookie).send({
      title: 'Comment race',
      description: 'desc',
      priority: 'urgent',
    });
    const [c1, c2] = await Promise.all([
      request(app)
        .post(`/tickets/${t2.body.ticket.id}/comments`)
        .set('Cookie', agent1.cookie)
        .send({ body: 'C1' }),
      request(app)
        .post(`/tickets/${t2.body.ticket.id}/comments`)
        .set('Cookie', agent2.cookie)
        .send({ body: 'C2' }),
    ]);
    expect(c1.status).toBe(201);
    expect(c2.status).toBe(201);
    const reloaded = await request(app)
      .get(`/tickets/${t2.body.ticket.id}`)
      .set('Cookie', org.cookie);
    const validTimestamps = [c1.body.comment.createdAt, c2.body.comment.createdAt];
    expect(validTimestamps).toContain(reloaded.body.ticket.firstResponseAt);
  });
});
