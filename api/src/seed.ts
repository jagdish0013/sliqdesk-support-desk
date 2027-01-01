import bcrypt from 'bcrypt';
import { createPrismaClient } from './db.js';
import { loadEnvFiles } from './env.js';
import type { Priority, Role, Status } from './generated/prisma/enums.js';

loadEnvFiles();

// Local demo password only (not a real secret).
const DEMO_PASSWORD = 'DemoPass123!';
const BCRYPT_ROUNDS = 12;

// Deterministic IDs keep seeding idempotent without overwriting existing rows.
const IDS = {
  orgs: {
    acme: '10000000-0000-4000-8000-000000000001',
    northstar: '20000000-0000-4000-8000-000000000001',
  },
  users: {
    acmeAdmin: '10000000-0000-4000-8000-000000000101',
    acmeAgent: '10000000-0000-4000-8000-000000000102',
    acmeViewer: '10000000-0000-4000-8000-000000000103',
    northstarAdmin: '20000000-0000-4000-8000-000000000101',
    northstarAgent: '20000000-0000-4000-8000-000000000102',
    northstarViewer: '20000000-0000-4000-8000-000000000103',
  },
  tickets: {
    acme1: '10000000-0000-4000-8000-000000000201',
    acme2: '10000000-0000-4000-8000-000000000202',
    acme3: '10000000-0000-4000-8000-000000000203',
    acme4: '10000000-0000-4000-8000-000000000204',
    northstar1: '20000000-0000-4000-8000-000000000201',
    northstar2: '20000000-0000-4000-8000-000000000202',
    northstar3: '20000000-0000-4000-8000-000000000203',
  },
  comments: {
    acme1a: '10000000-0000-4000-8000-000000000301',
    acme2a: '10000000-0000-4000-8000-000000000302',
    acme2b: '10000000-0000-4000-8000-000000000303',
    acme3a: '10000000-0000-4000-8000-000000000304',
    acme4a: '10000000-0000-4000-8000-000000000305',
    northstar1a: '20000000-0000-4000-8000-000000000301',
    northstar2a: '20000000-0000-4000-8000-000000000302',
    northstar2b: '20000000-0000-4000-8000-000000000303',
    northstar3a: '20000000-0000-4000-8000-000000000304',
  },
} as const;

interface SeedUser {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  role: Role;
}

interface SeedTicket {
  id: string;
  organizationId: string;
  title: string;
  description: string;
  status: Status;
  priority: Priority;
  createdById: string;
  assigneeId: string | null;
  slaDueAt: Date | null;
  firstResponseAt: Date | null;
  overdueAt: Date | null;
}

interface SeedComment {
  id: string;
  organizationId: string;
  ticketId: string;
  authorId: string;
  body: string;
}

async function main(): Promise<void> {
  const prisma = createPrismaClient();

  try {
    const now = Date.now();
    const minutesFromNow = (minutes: number): Date => new Date(now + minutes * 60_000);
    const minutesAgo = (minutes: number): Date => new Date(now - minutes * 60_000);

    const organizations = [
      { id: IDS.orgs.acme, name: 'Acme Cloud' },
      { id: IDS.orgs.northstar, name: 'Northstar Logistics' },
    ];

    for (const org of organizations) {
      await prisma.organization.upsert({
        where: { id: org.id },
        update: {},
        create: org,
      });
    }

    const users: SeedUser[] = [
      {
        id: IDS.users.acmeAdmin,
        organizationId: IDS.orgs.acme,
        name: 'Alice Chen',
        email: 'admin@acme.demo',
        role: 'ADMIN',
      },
      {
        id: IDS.users.acmeAgent,
        organizationId: IDS.orgs.acme,
        name: 'Aaron Patel',
        email: 'agent@acme.demo',
        role: 'AGENT',
      },
      {
        id: IDS.users.acmeViewer,
        organizationId: IDS.orgs.acme,
        name: 'Maya Brooks',
        email: 'viewer@acme.demo',
        role: 'VIEWER',
      },
      {
        id: IDS.users.northstarAdmin,
        organizationId: IDS.orgs.northstar,
        name: 'Nora Vance',
        email: 'admin@northstar.demo',
        role: 'ADMIN',
      },
      {
        id: IDS.users.northstarAgent,
        organizationId: IDS.orgs.northstar,
        name: 'Leo Kim',
        email: 'agent@northstar.demo',
        role: 'AGENT',
      },
      {
        id: IDS.users.northstarViewer,
        organizationId: IDS.orgs.northstar,
        name: 'Sam Rivera',
        email: 'viewer@northstar.demo',
        role: 'VIEWER',
      },
    ];

    for (const user of users) {
      const normalizedEmail = user.email.trim().toLowerCase();
      const existing = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true },
      });

      if (!existing) {
        const passwordHash = await bcrypt.hash(DEMO_PASSWORD, BCRYPT_ROUNDS);
        await prisma.user.upsert({
          where: { email: normalizedEmail },
          update: {},
          create: {
            id: user.id,
            organizationId: user.organizationId,
            name: user.name,
            email: normalizedEmail,
            passwordHash,
            role: user.role,
          },
        });
      }
    }

    const tickets: SeedTicket[] = [
      {
        id: IDS.tickets.acme1,
        organizationId: IDS.orgs.acme,
        title: 'Production SSO login returning 502',
        description: 'Enterprise customers report intermittent 502 responses during SAML callback.',
        status: 'open',
        priority: 'urgent',
        createdById: IDS.users.acmeAdmin,
        assigneeId: IDS.users.acmeAgent,
        slaDueAt: minutesFromNow(15),
        firstResponseAt: null,
        overdueAt: null,
      },
      {
        id: IDS.tickets.acme2,
        organizationId: IDS.orgs.acme,
        title: 'Billing webhook retries exhausted',
        description: 'Invoice payment events stopped syncing for two sandbox accounts.',
        status: 'in_progress',
        priority: 'high',
        createdById: IDS.users.acmeAdmin,
        assigneeId: IDS.users.acmeAgent,
        slaDueAt: minutesFromNow(60),
        firstResponseAt: minutesAgo(10),
        overdueAt: null,
      },
      {
        id: IDS.tickets.acme3,
        organizationId: IDS.orgs.acme,
        title: 'Export CSV button misaligned on narrow screens',
        description: 'Table toolbar wraps awkwardly at tablet breakpoints.',
        status: 'open',
        priority: 'medium',
        createdById: IDS.users.acmeAgent,
        assigneeId: null,
        slaDueAt: null,
        firstResponseAt: null,
        overdueAt: null,
      },
      {
        id: IDS.tickets.acme4,
        organizationId: IDS.orgs.acme,
        title: 'Update quarterly onboarding copy',
        description: 'Refresh welcome banner wording for Q1 release.',
        status: 'closed',
        priority: 'low',
        createdById: IDS.users.acmeAdmin,
        assigneeId: IDS.users.acmeAgent,
        slaDueAt: null,
        firstResponseAt: minutesAgo(120),
        overdueAt: null,
      },
      {
        id: IDS.tickets.northstar1,
        organizationId: IDS.orgs.northstar,
        title: 'Warehouse scanner sync delayed',
        description:
          'Dock B handheld units are lagging roughly 20 minutes behind inventory counts.',
        status: 'open',
        priority: 'high',
        createdById: IDS.users.northstarAdmin,
        assigneeId: null,
        slaDueAt: minutesFromNow(30),
        firstResponseAt: null,
        overdueAt: null,
      },
      {
        id: IDS.tickets.northstar2,
        organizationId: IDS.orgs.northstar,
        title: 'Carrier label PDF generation failing',
        description: 'International customs labels time out when shipment weight exceeds 50kg.',
        status: 'in_progress',
        priority: 'urgent',
        createdById: IDS.users.northstarAgent,
        assigneeId: IDS.users.northstarAgent,
        slaDueAt: minutesFromNow(20),
        firstResponseAt: minutesAgo(5),
        overdueAt: null,
      },
      {
        id: IDS.tickets.northstar3,
        organizationId: IDS.orgs.northstar,
        title: 'Add route filter to dispatch report',
        description: 'Regional managers requested filtering by carrier corridor.',
        status: 'resolved',
        priority: 'medium',
        createdById: IDS.users.northstarAdmin,
        assigneeId: IDS.users.northstarAgent,
        slaDueAt: null,
        firstResponseAt: minutesAgo(90),
        overdueAt: null,
      },
    ];

    for (const ticket of tickets) {
      await prisma.ticket.upsert({
        where: { id: ticket.id },
        update: {},
        create: ticket,
      });
    }

    const comments: SeedComment[] = [
      {
        id: IDS.comments.acme1a,
        organizationId: IDS.orgs.acme,
        ticketId: IDS.tickets.acme1,
        authorId: IDS.users.acmeAdmin,
        body: 'Escalated from EU enterprise support channel. Investigating ingress logs next.',
      },
      {
        id: IDS.comments.acme2a,
        organizationId: IDS.orgs.acme,
        ticketId: IDS.tickets.acme2,
        authorId: IDS.users.acmeAdmin,
        body: 'Confirmed webhook endpoint started returning 429s after yesterday deploy.',
      },
      {
        id: IDS.comments.acme2b,
        organizationId: IDS.orgs.acme,
        ticketId: IDS.tickets.acme2,
        authorId: IDS.users.acmeAgent,
        body: 'Adjusted retry backoff locally and verifying delivery with sandbox events.',
      },
      {
        id: IDS.comments.acme3a,
        organizationId: IDS.orgs.acme,
        ticketId: IDS.tickets.acme3,
        authorId: IDS.users.acmeAgent,
        body: 'Reproduced at 768px viewport width. Leaving unassigned until next UI pass.',
      },
      {
        id: IDS.comments.acme4a,
        organizationId: IDS.orgs.acme,
        ticketId: IDS.tickets.acme4,
        authorId: IDS.users.acmeAgent,
        body: 'Copy updated and verified on staging. Closing ticket.',
      },
      {
        id: IDS.comments.northstar1a,
        organizationId: IDS.orgs.northstar,
        ticketId: IDS.tickets.northstar1,
        authorId: IDS.users.northstarAdmin,
        body: 'Affects Dock B only. Checking Wi-Fi access point uptime before reassigning.',
      },
      {
        id: IDS.comments.northstar2a,
        organizationId: IDS.orgs.northstar,
        ticketId: IDS.tickets.northstar2,
        authorId: IDS.users.northstarAgent,
        body: 'Reproduced with a 62kg freight manifest; PDF worker hits its 10s timeout.',
      },
      {
        id: IDS.comments.northstar2b,
        organizationId: IDS.orgs.northstar,
        ticketId: IDS.tickets.northstar2,
        authorId: IDS.users.northstarAdmin,
        body: 'Please share the temporary workaround steps once verified.',
      },
      {
        id: IDS.comments.northstar3a,
        organizationId: IDS.orgs.northstar,
        ticketId: IDS.tickets.northstar3,
        authorId: IDS.users.northstarAgent,
        body: 'Added corridor filter parameter and confirmed counts with Chicago hub.',
      },
    ];

    for (const comment of comments) {
      await prisma.comment.upsert({
        where: { id: comment.id },
        update: {},
        create: comment,
      });
    }

    console.log(
      `Seed complete: ${organizations.length} orgs, ${users.length} users, ${tickets.length} tickets, ${comments.length} comments (existing rows preserved).`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('Seed failed:', error);
  process.exit(1);
});
