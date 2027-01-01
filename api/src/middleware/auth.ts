import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { hashSessionToken, parseCookie } from '../auth/utils.js';
import type { AppConfig } from '../config.js';
import { AppError } from '../errors.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { Role } from '../generated/prisma/enums.js';

export function createRequireAuth(prisma: PrismaClient, config: AppConfig): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const rawToken = parseCookie(req.headers.cookie, config.sessionCookieName);
    if (!rawToken) {
      next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
      return;
    }

    const tokenHash = hashSessionToken(rawToken);
    const session = await prisma.session.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        expiresAt: true,
        user: {
          select: {
            id: true,
            organizationId: true,
            role: true,
            removedAt: true,
          },
        },
      },
    });

    if (!session) {
      next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
      return;
    }

    if (session.expiresAt.getTime() <= Date.now()) {
      await prisma.session.deleteMany({ where: { id: session.id } });
      next(new AppError(401, 'SESSION_EXPIRED', 'Session has expired'));
      return;
    }

    if (session.user.removedAt !== null) {
      await prisma.session.deleteMany({ where: { id: session.id } });
      next(new AppError(401, 'UNAUTHENTICATED', 'Account is no longer active'));
      return;
    }

    req.auth = {
      sessionId: session.id,
      userId: session.user.id,
      organizationId: session.user.organizationId,
      role: session.user.role,
    };

    next();
  };
}

export function requireRole(...allowedRoles: Role[]): RequestHandler {
  const allowed = new Set<Role>(allowedRoles);
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
      return;
    }

    if (!allowed.has(req.auth.role)) {
      next(new AppError(403, 'FORBIDDEN', 'Insufficient permissions'));
      return;
    }

    next();
  };
}
