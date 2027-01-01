import { Router } from 'express';
import type { Request, Response } from 'express';
import type { AppConfig } from '../config.js';
import { AppError } from '../errors.js';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import type { Role } from '../generated/prisma/enums.js';
import { createRequireAuth, requireRole } from '../middleware/auth.js';
import type { RealtimeHub } from '../realtime.js';
import { canTransitionStatus, computeInitialSlaDueAt, computeSlaPatch } from '../tickets/rules.js';
import {
  createCommentSchema,
  createTicketSchema,
  listCommentsQuerySchema,
  listTicketsQuerySchema,
  ticketIdSchema,
  updateTicketSchema,
} from '../tickets/schemas.js';

const userSummarySelect = {
  id: true,
  name: true,
  role: true,
} as const;

const ticketSelect = {
  id: true,
  organizationId: true,
  title: true,
  description: true,
  status: true,
  priority: true,
  assigneeId: true,
  createdById: true,
  slaDueAt: true,
  firstResponseAt: true,
  overdueAt: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: userSummarySelect },
  assignee: { select: userSummarySelect },
  _count: { select: { comments: true } },
} as const;

const commentSelect = {
  id: true,
  organizationId: true,
  ticketId: true,
  authorId: true,
  body: true,
  createdAt: true,
  updatedAt: true,
  author: { select: userSummarySelect },
} as const;

function getAuth(req: Request) {
  if (!req.auth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  return req.auth;
}

async function lockAndValidateAssignee(
  tx: Prisma.TransactionClient,
  organizationId: string,
  assigneeId: string,
): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string; role: Role; removedAt: Date | null }[]>`
    SELECT id, role, "removedAt"
    FROM "users"
    WHERE id = ${assigneeId}::uuid AND "organizationId" = ${organizationId}::uuid
    FOR SHARE
  `;
  const user = rows[0];
  if (!user || user.removedAt !== null || (user.role !== 'ADMIN' && user.role !== 'AGENT')) {
    throw new AppError(
      400,
      'INVALID_ASSIGNEE',
      'Assignee must be an active ADMIN or AGENT in this organization',
    );
  }
}

async function lockTicketInOrg(
  tx: Prisma.TransactionClient,
  ticketId: string,
  organizationId: string,
): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id
    FROM "tickets"
    WHERE id = ${ticketId}::uuid AND "organizationId" = ${organizationId}::uuid
    FOR UPDATE
  `;
  if (rows.length === 0) {
    throw new AppError(404, 'NOT_FOUND', 'Ticket not found');
  }
}

async function loadActiveWriterRole(
  tx: Prisma.TransactionClient,
  userId: string,
  organizationId: string,
): Promise<'ADMIN' | 'AGENT'> {
  const actor = await tx.user.findFirst({
    where: { id: userId, organizationId, removedAt: null },
    select: { role: true },
  });
  if (!actor) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Account is no longer active');
  }
  if (actor.role === 'VIEWER') {
    throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
  }
  return actor.role;
}

export function createTicketsRouter(
  prisma: PrismaClient,
  config: AppConfig,
  realtime?: RealtimeHub,
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(prisma, config);

  router.use(requireAuth);

  router.post('/', requireRole('ADMIN', 'AGENT'), async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const input = createTicketSchema.parse(req.body);

    const ticket = await prisma.$transaction(async (tx) => {
      await loadActiveWriterRole(tx, auth.userId, auth.organizationId);

      if (input.assigneeId !== undefined && input.assigneeId !== null) {
        await lockAndValidateAssignee(tx, auth.organizationId, input.assigneeId);
      }

      const createdAt = new Date();
      const slaDueAt = computeInitialSlaDueAt(input.priority, createdAt, config.slaMinutes);

      return tx.ticket.create({
        data: {
          organizationId: auth.organizationId,
          title: input.title,
          description: input.description,
          status: 'open',
          priority: input.priority,
          assigneeId: input.assigneeId ?? null,
          createdById: auth.userId,
          slaDueAt,
          createdAt,
        },
        select: ticketSelect,
      });
    });

    realtime?.emitTicketCreated(auth.organizationId, ticket.id);
    res.status(201).json({ ticket });
  });

  router.get('/', async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const query = listTicketsQuerySchema.parse(req.query);

    const where: Prisma.TicketWhereInput = {
      organizationId: auth.organizationId,
    };

    if (query.status !== undefined) {
      where.status = query.status;
    }
    if (query.priority !== undefined) {
      where.priority = query.priority;
    }
    if (query.assignee === 'unassigned') {
      where.assigneeId = null;
    } else if (query.assignee !== undefined) {
      where.assigneeId = query.assignee;
    }

    const skip = (query.page - 1) * query.limit;
    const [tickets, total] = await Promise.all([
      prisma.ticket.findMany({
        where,
        select: ticketSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.limit,
      }),
      prisma.ticket.count({ where }),
    ]);

    res.status(200).json({
      tickets,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    });
  });

  router.get('/:id', async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const ticketId = ticketIdSchema.parse(req.params.id);

    const ticket = await prisma.ticket.findFirst({
      where: { id: ticketId, organizationId: auth.organizationId },
      select: ticketSelect,
    });

    if (!ticket) {
      throw new AppError(404, 'NOT_FOUND', 'Ticket not found');
    }

    res.status(200).json({ ticket });
  });

  router.patch('/:id', requireRole('ADMIN', 'AGENT'), async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const ticketId = ticketIdSchema.parse(req.params.id);
    const input = updateTicketSchema.parse(req.body);

    const ticket = await prisma.$transaction(async (tx) => {
      // Lock assignee before ticket to maintain strict users -> tickets lock ordering.
      if (input.assigneeId !== undefined && input.assigneeId !== null) {
        await lockAndValidateAssignee(tx, auth.organizationId, input.assigneeId);
      }

      await lockTicketInOrg(tx, ticketId, auth.organizationId);
      const actorRole = await loadActiveWriterRole(tx, auth.userId, auth.organizationId);

      const current = await tx.ticket.findFirst({
        where: { id: ticketId, organizationId: auth.organizationId },
        select: {
          status: true,
          priority: true,
          assigneeId: true,
          slaDueAt: true,
          firstResponseAt: true,
          overdueAt: true,
        },
      });

      if (!current) {
        throw new AppError(404, 'NOT_FOUND', 'Ticket not found');
      }

      if (current.status === 'closed') {
        throw new AppError(409, 'TICKET_CLOSED', 'Closed tickets cannot be updated');
      }

      if (
        actorRole === 'AGENT' &&
        current.assigneeId !== null &&
        current.assigneeId !== auth.userId
      ) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Agents can only update unassigned tickets or tickets assigned to them',
        );
      }

      if (input.status !== undefined && !canTransitionStatus(current.status, input.status)) {
        throw new AppError(
          409,
          'INVALID_STATUS_TRANSITION',
          `Cannot transition ticket from ${current.status} to ${input.status}`,
        );
      }

      const data: Prisma.TicketUncheckedUpdateInput = {};
      if (input.status !== undefined) {
        data.status = input.status;
      }
      if (input.assigneeId !== undefined) {
        data.assigneeId = input.assigneeId;
      }
      if (input.priority !== undefined) {
        data.priority = input.priority;
        const slaPatch = computeSlaPatch(current, input.priority, new Date(), config.slaMinutes);
        if (slaPatch.slaDueAt !== undefined) {
          data.slaDueAt = slaPatch.slaDueAt;
        }
        if (slaPatch.overdueAt !== undefined) {
          data.overdueAt = slaPatch.overdueAt;
        }
      }

      return tx.ticket.update({
        where: { id: ticketId },
        data,
        select: ticketSelect,
      });
    });

    realtime?.emitTicketUpdated(auth.organizationId, ticket.id);
    res.status(200).json({ ticket });
  });

  router.get('/:id/comments', async (req: Request, res: Response) => {
    const auth = getAuth(req);
    const ticketId = ticketIdSchema.parse(req.params.id);
    const query = listCommentsQuerySchema.parse(req.query);

    const ticket = await prisma.ticket.findFirst({
      where: { id: ticketId, organizationId: auth.organizationId },
      select: { id: true },
    });

    if (!ticket) {
      throw new AppError(404, 'NOT_FOUND', 'Ticket not found');
    }

    const where: Prisma.CommentWhereInput = {
      organizationId: auth.organizationId,
      ticketId,
    };
    const skip = (query.page - 1) * query.limit;

    const [comments, total] = await Promise.all([
      prisma.comment.findMany({
        where,
        select: commentSelect,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      prisma.comment.count({ where }),
    ]);

    res.status(200).json({
      comments,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    });
  });

  router.post(
    '/:id/comments',
    requireRole('ADMIN', 'AGENT'),
    async (req: Request, res: Response) => {
      const auth = getAuth(req);
      const ticketId = ticketIdSchema.parse(req.params.id);
      const input = createCommentSchema.parse(req.body);

      const { comment, ticketUpdated } = await prisma.$transaction(async (tx) => {
        await lockTicketInOrg(tx, ticketId, auth.organizationId);
        await loadActiveWriterRole(tx, auth.userId, auth.organizationId);

        const ticket = await tx.ticket.findFirst({
          where: { id: ticketId, organizationId: auth.organizationId },
          select: { status: true, firstResponseAt: true },
        });

        if (!ticket) {
          throw new AppError(404, 'NOT_FOUND', 'Ticket not found');
        }

        if (ticket.status === 'closed') {
          throw new AppError(409, 'TICKET_CLOSED', 'Cannot comment on a closed ticket');
        }

        const created = await tx.comment.create({
          data: {
            organizationId: auth.organizationId,
            ticketId,
            authorId: auth.userId,
            body: input.body,
          },
          select: commentSelect,
        });

        let updatedFirstResponse = false;
        if (ticket.firstResponseAt === null) {
          await tx.ticket.update({
            where: { id: ticketId },
            data: {
              firstResponseAt: created.createdAt,
              overdueAt: null,
            },
          });
          updatedFirstResponse = true;
        }

        return { comment: created, ticketUpdated: updatedFirstResponse };
      });

      realtime?.emitCommentCreated(auth.organizationId, ticketId, comment.id);
      if (ticketUpdated) {
        realtime?.emitTicketUpdated(auth.organizationId, ticketId);
      }

      res.status(201).json({ comment });
    },
  );

  return router;
}
