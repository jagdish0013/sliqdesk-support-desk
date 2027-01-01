import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import type { AppConfig } from './config.js';
import { DEFAULT_SESSION_COOKIE_NAME } from './config.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { resetTestDatabase, setupTestDatabase } from './test/db.js';

const testConfig: AppConfig = {
  port: 3000,
  nodeEnv: 'test',
  allowedOrigins: new Set(['http://localhost:5173']),
  cookieSecure: false,
  sessionTtlMs: 60 * 60 * 1000,
  sessionCookieName: DEFAULT_SESSION_COOKIE_NAME,
  bcryptRounds: 4,
  slaMinutes: 2,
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

async function login(app: Express, email: string, password = 'ValidPassword123!') {
  const res = await request(app).post('/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return getCookie(res.headers['set-cookie']);
}

describe('Member Management and Permissions API', () => {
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

  it('requires authentication on all /members endpoints', async () => {
    expect((await request(app).get('/members')).status).toBe(401);
    expect((await request(app).post('/members').send({})).status).toBe(401);
    expect(
      (await request(app).patch('/members/00000000-0000-4000-8000-000000000001').send({})).status,
    ).toBe(401);
    expect(
      (await request(app).delete('/members/00000000-0000-4000-8000-000000000001')).status,
    ).toBe(401);
  });

  it('enforces role visibility on GET /members (email visible to ADMIN only) and isolates orgs', async () => {
    const orgA = await signup(app, 'Org A', 'Admin A', 'admin@a.test');
    const orgB = await signup(app, 'Org B', 'Admin B', 'admin@b.test');

    const agentRes = await request(app).post('/members').set('Cookie', orgA.cookie).send({
      name: 'Agent A',
      email: '  AGENT@A.TEST ',
      role: 'AGENT',
      password: 'TempPassword123!',
      organizationId: orgB.organization.id, // must be ignored
    });
    expect(agentRes.status).toBe(201);
    expect(agentRes.body.member).toMatchObject({
      name: 'Agent A',
      email: 'agent@a.test',
      role: 'AGENT',
    });
    expect(agentRes.body.member.passwordHash).toBeUndefined();

    const viewerRes = await request(app).post('/members').set('Cookie', orgA.cookie).send({
      name: 'Viewer A',
      email: 'viewer@a.test',
      role: 'VIEWER',
      password: 'TempPassword123!',
    });
    expect(viewerRes.status).toBe(201);

    const adminList = await request(app).get('/members').set('Cookie', orgA.cookie);
    expect(adminList.status).toBe(200);
    expect(adminList.body.members).toHaveLength(3);
    for (const m of adminList.body.members) {
      expect(typeof m.email).toBe('string');
      expect(m.passwordHash).toBeUndefined();
      expect(m.id).not.toBe(orgB.user.id);
    }

    const agentCookie = await login(app, 'agent@a.test', 'TempPassword123!');
    const agentList = await request(app).get('/members').set('Cookie', agentCookie);
    expect(agentList.status).toBe(200);
    expect(agentList.body.members).toHaveLength(3);
    for (const m of agentList.body.members) {
      expect(Object.keys(m).sort()).toEqual(['id', 'name', 'role']);
    }

    const viewerCookie = await login(app, 'viewer@a.test', 'TempPassword123!');
    const viewerList = await request(app).get('/members').set('Cookie', viewerCookie);
    expect(viewerList.status).toBe(200);
    expect(viewerList.body.members).toHaveLength(3);
    for (const m of viewerList.body.members) {
      expect(Object.keys(m).sort()).toEqual(['id', 'name', 'role']);
    }
  });

  it('returns 403 for AGENT and VIEWER on add, change role, and remove', async () => {
    const org = await signup(app, 'Perm Org', 'Admin', 'admin@perm.test');

    const agent = await request(app).post('/members').set('Cookie', org.cookie).send({
      name: 'Agent',
      email: 'agent@perm.test',
      role: 'AGENT',
      password: 'TempPassword123!',
    });
    const viewer = await request(app).post('/members').set('Cookie', org.cookie).send({
      name: 'Viewer',
      email: 'viewer@perm.test',
      role: 'VIEWER',
      password: 'TempPassword123!',
    });

    const agentCookie = await login(app, 'agent@perm.test', 'TempPassword123!');
    const viewerCookie = await login(app, 'viewer@perm.test', 'TempPassword123!');

    for (const cookie of [agentCookie, viewerCookie]) {
      const addRes = await request(app).post('/members').set('Cookie', cookie).send({
        name: 'Nope',
        email: 'nope@perm.test',
        role: 'VIEWER',
        password: 'TempPassword123!',
      });
      expect(addRes.status).toBe(403);
      expect(addRes.body.error.code).toBe('FORBIDDEN');

      const patchRes = await request(app)
        .patch(`/members/${agent.body.member.id}`)
        .set('Cookie', cookie)
        .send({ role: 'ADMIN' });
      expect(patchRes.status).toBe(403);
      expect(patchRes.body.error.code).toBe('FORBIDDEN');

      const delRes = await request(app)
        .delete(`/members/${viewer.body.member.id}`)
        .set('Cookie', cookie);
      expect(delRes.status).toBe(403);
      expect(delRes.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('returns 404 when targeting a member from another organization', async () => {
    const orgA = await signup(app, 'Org A', 'Admin A', 'a@cross.test');
    const orgB = await signup(app, 'Org B', 'Admin B', 'b@cross.test');

    const patchRes = await request(app)
      .patch(`/members/${orgB.user.id}`)
      .set('Cookie', orgA.cookie)
      .send({ role: 'VIEWER' });
    expect(patchRes.status).toBe(404);

    const delRes = await request(app).delete(`/members/${orgB.user.id}`).set('Cookie', orgA.cookie);
    expect(delRes.status).toBe(404);

    const orgBUser = await prisma.user.findUnique({ where: { id: orgB.user.id } });
    expect(orgBUser?.role).toBe('ADMIN');
    expect(orgBUser?.removedAt).toBeNull();
  });

  it('returns 409 for duplicate emails including removed users', async () => {
    const org = await signup(app, 'Dup Org', 'Admin', 'admin@dup.test');
    const added = await request(app).post('/members').set('Cookie', org.cookie).send({
      name: 'Temp',
      email: 'temp@dup.test',
      role: 'AGENT',
      password: 'TempPassword123!',
    });
    expect(added.status).toBe(201);

    const dupActive = await request(app).post('/members').set('Cookie', org.cookie).send({
      name: 'Temp 2',
      email: 'TEMP@DUP.TEST',
      role: 'AGENT',
      password: 'TempPassword123!',
    });
    expect(dupActive.status).toBe(409);
    expect(dupActive.body.error.code).toBe('EMAIL_TAKEN');

    expect(
      (await request(app).delete(`/members/${added.body.member.id}`).set('Cookie', org.cookie))
        .status,
    ).toBe(204);

    const dupRemoved = await request(app).post('/members').set('Cookie', org.cookie).send({
      name: 'Re-add',
      email: 'temp@dup.test',
      role: 'AGENT',
      password: 'TempPassword123!',
    });
    expect(dupRemoved.status).toBe(409);
    expect(dupRemoved.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('prevents demoting or removing the last active ADMIN', async () => {
    const org = await signup(app, 'Solo Org', 'Solo Admin', 'solo@admin.test');

    const demoteRes = await request(app)
      .patch(`/members/${org.user.id}`)
      .set('Cookie', org.cookie)
      .send({ role: 'AGENT' });
    expect(demoteRes.status).toBe(409);
    expect(demoteRes.body.error.code).toBe('LAST_ADMIN');

    const deleteRes = await request(app)
      .delete(`/members/${org.user.id}`)
      .set('Cookie', org.cookie);
    expect(deleteRes.status).toBe(409);
    expect(deleteRes.body.error.code).toBe('LAST_ADMIN');
  });

  it('allows only one of two admins to succeed when demoting each other concurrently', async () => {
    const org = await signup(app, 'Race Org', 'Admin One', 'admin1@race.test');
    const secondRes = await request(app).post('/members').set('Cookie', org.cookie).send({
      name: 'Admin Two',
      email: 'admin2@race.test',
      role: 'ADMIN',
      password: 'TempPassword123!',
    });
    expect(secondRes.status).toBe(201);
    const admin2Id = secondRes.body.member.id as string;
    const admin2Cookie = await login(app, 'admin2@race.test', 'TempPassword123!');

    const [res1, res2] = await Promise.all([
      request(app).patch(`/members/${admin2Id}`).set('Cookie', org.cookie).send({ role: 'AGENT' }),
      request(app)
        .patch(`/members/${org.user.id}`)
        .set('Cookie', admin2Cookie)
        .send({ role: 'AGENT' }),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    // Winner returns 200; loser hits either 403 (already demoted) or 409 (LAST_ADMIN).
    expect(statuses[0]).toBe(200);
    expect([403, 409]).toContain(statuses[1]);

    const remainingAdmins = await prisma.user.count({
      where: { organizationId: org.organization.id, role: 'ADMIN', removedAt: null },
    });
    expect(remainingAdmins).toBe(1);
  });

  it('serializes two concurrent self-demotions so the second returns 409 LAST_ADMIN', async () => {
    const org = await signup(app, 'SelfRace Org', 'Admin One', 'self1@race.test');
    const secondRes = await request(app).post('/members').set('Cookie', org.cookie).send({
      name: 'Admin Two',
      email: 'self2@race.test',
      role: 'ADMIN',
      password: 'TempPassword123!',
    });
    expect(secondRes.status).toBe(201);
    const admin2Id = secondRes.body.member.id as string;
    const admin2Cookie = await login(app, 'self2@race.test', 'TempPassword123!');

    // Each admin demotes themselves, so neither actor loses permission to the other request.
    const [res1, res2] = await Promise.all([
      request(app)
        .patch(`/members/${org.user.id}`)
        .set('Cookie', org.cookie)
        .send({ role: 'AGENT' }),
      request(app)
        .patch(`/members/${admin2Id}`)
        .set('Cookie', admin2Cookie)
        .send({ role: 'AGENT' }),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const loser = res1.status === 409 ? res1 : res2;
    expect(loser.body.error.code).toBe('LAST_ADMIN');

    const remainingAdmins = await prisma.user.count({
      where: { organizationId: org.organization.id, role: 'ADMIN', removedAt: null },
    });
    expect(remainingAdmins).toBe(1);
  });

  it('applies role changes on the very next request and unassigns non-closed tickets on demotion to VIEWER', async () => {
    const org = await signup(app, 'Ticket Org', 'Admin', 'admin@tickets.test');
    const added = await request(app).post('/members').set('Cookie', org.cookie).send({
      name: 'Agent',
      email: 'agent@tickets.test',
      role: 'AGENT',
      password: 'TempPassword123!',
    });
    const agentId = added.body.member.id as string;
    const agentCookie = await login(app, 'agent@tickets.test', 'TempPassword123!');

    const openTicket = await prisma.ticket.create({
      data: {
        organizationId: org.organization.id,
        title: 'Open ticket',
        description: 'desc',
        status: 'open',
        createdById: org.user.id,
        assigneeId: agentId,
      },
    });
    const inProgressTicket = await prisma.ticket.create({
      data: {
        organizationId: org.organization.id,
        title: 'In progress ticket',
        description: 'desc',
        status: 'in_progress',
        createdById: org.user.id,
        assigneeId: agentId,
      },
    });
    const resolvedTicket = await prisma.ticket.create({
      data: {
        organizationId: org.organization.id,
        title: 'Resolved ticket',
        description: 'desc',
        status: 'resolved',
        createdById: org.user.id,
        assigneeId: agentId,
      },
    });
    const closedTicket = await prisma.ticket.create({
      data: {
        organizationId: org.organization.id,
        title: 'Closed ticket',
        description: 'desc',
        status: 'closed',
        createdById: org.user.id,
        assigneeId: agentId,
      },
    });

    // Promote AGENT -> ADMIN: next request immediately has ADMIN access.
    expect(
      (
        await request(app)
          .patch(`/members/${agentId}`)
          .set('Cookie', org.cookie)
          .send({ role: 'ADMIN' })
      ).status,
    ).toBe(200);
    const asAdmin = await request(app).get('/members').set('Cookie', agentCookie);
    expect(asAdmin.status).toBe(200);
    expect(typeof asAdmin.body.members[0].email).toBe('string');

    // Demote ADMIN -> VIEWER: next request loses email access and non-closed tickets unassign.
    expect(
      (
        await request(app)
          .patch(`/members/${agentId}`)
          .set('Cookie', org.cookie)
          .send({ role: 'VIEWER' })
      ).status,
    ).toBe(200);
    const asViewer = await request(app).get('/members').set('Cookie', agentCookie);
    expect(asViewer.status).toBe(200);
    expect(asViewer.body.members[0].email).toBeUndefined();

    const tickets = await prisma.ticket.findMany({
      where: {
        id: { in: [openTicket.id, inProgressTicket.id, resolvedTicket.id, closedTicket.id] },
      },
    });
    const byId = new Map(tickets.map((t) => [t.id, t]));
    expect(byId.get(openTicket.id)?.assigneeId).toBeNull();
    expect(byId.get(inProgressTicket.id)?.assigneeId).toBeNull();
    expect(byId.get(resolvedTicket.id)?.assigneeId).toBeNull();
    expect(byId.get(closedTicket.id)?.assigneeId).toBe(agentId);
  });

  it('soft-deletes removed member, deletes sessions, revokes access, and unassigns non-closed tickets', async () => {
    const org = await signup(app, 'Remove Org', 'Admin', 'admin@remove.test');
    const added = await request(app).post('/members').set('Cookie', org.cookie).send({
      name: 'Leaving Agent',
      email: 'leaving@remove.test',
      role: 'AGENT',
      password: 'TempPassword123!',
    });
    const agentId = added.body.member.id as string;
    const agentCookie = await login(app, 'leaving@remove.test', 'TempPassword123!');

    const openTicket = await prisma.ticket.create({
      data: {
        organizationId: org.organization.id,
        title: 'Open',
        description: 'desc',
        status: 'open',
        createdById: org.user.id,
        assigneeId: agentId,
      },
    });
    const closedTicket = await prisma.ticket.create({
      data: {
        organizationId: org.organization.id,
        title: 'Closed',
        description: 'desc',
        status: 'closed',
        createdById: org.user.id,
        assigneeId: agentId,
      },
    });

    const delRes = await request(app).delete(`/members/${agentId}`).set('Cookie', org.cookie);
    expect(delRes.status).toBe(204);

    // Removed user immediately loses session access and cannot log in again.
    expect((await request(app).get('/auth/me').set('Cookie', agentCookie)).status).toBe(401);
    expect((await request(app).get('/members').set('Cookie', agentCookie)).status).toBe(401);
    expect(
      (
        await request(app)
          .post('/auth/login')
          .send({ email: 'leaving@remove.test', password: 'TempPassword123!' })
      ).status,
    ).toBe(401);

    const sessions = await prisma.session.count({ where: { userId: agentId } });
    expect(sessions).toBe(0);

    const dbUser = await prisma.user.findUnique({ where: { id: agentId } });
    expect(dbUser?.removedAt).not.toBeNull();

    // Hidden from GET /members.
    const listRes = await request(app).get('/members').set('Cookie', org.cookie);
    expect(listRes.body.members.map((m: { id: string }) => m.id)).toEqual([org.user.id]);

    // Open ticket unassigned; closed ticket preserved.
    expect(
      (await prisma.ticket.findUnique({ where: { id: openTicket.id } }))?.assigneeId,
    ).toBeNull();
    expect((await prisma.ticket.findUnique({ where: { id: closedTicket.id } }))?.assigneeId).toBe(
      agentId,
    );
  });
});
