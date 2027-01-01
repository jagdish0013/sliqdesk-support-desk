import bcrypt from 'bcrypt';
import { Router } from 'express';
import type { Request, Response } from 'express';
import type { AppConfig } from '../config.js';
import { AppError } from '../errors.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createMemberSchema, memberIdSchema, updateMemberRoleSchema } from '../members/schemas.js';
import { createRequireAuth, requireRole } from '../middleware/auth.js';
import type { RealtimeHub } from '../realtime.js';

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'P2002'
  );
}

function getAuth(req: Request) {
  if (!req.auth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  return req.auth;
}

export function createMembersRouter(
  prisma: PrismaClient,
  config: AppConfig,
  realtime?: RealtimeHub,
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(prisma, config);

  router.use(requireAuth);

  router.get('/', async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const isAdmin = auth.role === 'ADMIN';

    const members = await prisma.user.findMany({
      where: {
        organizationId: auth.organizationId,
        removedAt: null,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: isAdmin
        ? { id: true, name: true, email: true, role: true }
        : { id: true, name: true, role: true },
    });

    res.status(200).json({ members });
  });

  router.post('/', requireRole('ADMIN'), async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const input = createMemberSchema.parse(req.body);
    const passwordHash = await bcrypt.hash(input.password, config.bcryptRounds);

    try {
      const member = await prisma.user.create({
        data: {
          organizationId: auth.organizationId,
          name: input.name,
          email: input.email,
          role: input.role,
          passwordHash,
        },
        select: { id: true, name: true, email: true, role: true },
      });

      res.status(201).json({ member });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
      }
      throw err;
    }
  });

  router.patch('/:id', requireRole('ADMIN'), async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const memberId = memberIdSchema.parse(req.params.id);
    const input = updateMemberRoleSchema.parse(req.body);

    const { member, unassignedTicketIds } = await prisma.$transaction(async (tx) => {
      // Lock the organization row to serialize admin-count checks within this tenant.
      await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "organizations" WHERE id = ${auth.organizationId}::uuid FOR UPDATE
      `;

      const actor = await tx.user.findFirst({
        where: { id: auth.userId, organizationId: auth.organizationId, removedAt: null },
        select: { role: true },
      });
      if (!actor || actor.role !== 'ADMIN') {
        throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
      }

      const target = await tx.user.findFirst({
        where: {
          id: memberId,
          organizationId: auth.organizationId,
          removedAt: null,
        },
        select: { id: true, role: true },
      });

      if (!target) {
        throw new AppError(404, 'NOT_FOUND', 'Member not found');
      }

      if (target.role === 'ADMIN' && input.role !== 'ADMIN') {
        const activeAdmins = await tx.user.count({
          where: {
            organizationId: auth.organizationId,
            role: 'ADMIN',
            removedAt: null,
          },
        });

        if (activeAdmins <= 1) {
          throw new AppError(409, 'LAST_ADMIN', 'Organization must keep at least one active ADMIN');
        }
      }

      const updated = await tx.user.update({
        where: { id: target.id },
        data: { role: input.role },
        select: { id: true, name: true, email: true, role: true },
      });

      let unassignedIds: string[] = [];
      if (input.role === 'VIEWER' && target.role !== 'VIEWER') {
        const toUnassign = await tx.ticket.findMany({
          where: {
            organizationId: auth.organizationId,
            assigneeId: target.id,
            status: { not: 'closed' },
          },
          select: { id: true },
        });
        unassignedIds = toUnassign.map((t) => t.id);

        if (unassignedIds.length > 0) {
          await tx.ticket.updateMany({
            where: {
              organizationId: auth.organizationId,
              id: { in: unassignedIds },
            },
            data: { assigneeId: null },
          });
        }
      }

      return { member: updated, unassignedTicketIds: unassignedIds };
    });

    if (realtime) {
      await realtime.disconnectUser(auth.organizationId, member.id);
      for (const ticketId of unassignedTicketIds) {
        realtime.emitTicketUpdated(auth.organizationId, ticketId);
      }
    }

    res.status(200).json({ member });
  });

  router.delete('/:id', requireRole('ADMIN'), async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const memberId = memberIdSchema.parse(req.params.id);

    const unassignedTicketIds = await prisma.$transaction(async (tx) => {
      // Lock the organization row to serialize admin-count checks within this tenant.
      await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "organizations" WHERE id = ${auth.organizationId}::uuid FOR UPDATE
      `;

      const actor = await tx.user.findFirst({
        where: { id: auth.userId, organizationId: auth.organizationId, removedAt: null },
        select: { role: true },
      });
      if (!actor || actor.role !== 'ADMIN') {
        throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
      }

      const target = await tx.user.findFirst({
        where: {
          id: memberId,
          organizationId: auth.organizationId,
          removedAt: null,
        },
        select: { id: true, role: true },
      });

      if (!target) {
        throw new AppError(404, 'NOT_FOUND', 'Member not found');
      }

      if (target.role === 'ADMIN') {
        const activeAdmins = await tx.user.count({
          where: {
            organizationId: auth.organizationId,
            role: 'ADMIN',
            removedAt: null,
          },
        });

        if (activeAdmins <= 1) {
          throw new AppError(409, 'LAST_ADMIN', 'Organization must keep at least one active ADMIN');
        }
      }

      await tx.user.update({
        where: { id: target.id },
        data: { removedAt: new Date() },
      });

      await tx.session.deleteMany({
        where: { userId: target.id },
      });

      const toUnassign = await tx.ticket.findMany({
        where: {
          organizationId: auth.organizationId,
          assigneeId: target.id,
          status: { not: 'closed' },
        },
        select: { id: true },
      });
      const unassignedIds = toUnassign.map((t) => t.id);

      if (unassignedIds.length > 0) {
        await tx.ticket.updateMany({
          where: {
            organizationId: auth.organizationId,
            id: { in: unassignedIds },
          },
          data: { assigneeId: null },
        });
      }

      return unassignedIds;
    });

    if (realtime) {
      await realtime.disconnectUser(auth.organizationId, memberId);
      for (const ticketId of unassignedTicketIds) {
        realtime.emitTicketUpdated(auth.organizationId, ticketId);
      }
    }

    res.status(204).end();
  });

  return router;
}
