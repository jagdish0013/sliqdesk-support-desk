import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import { Router } from 'express';
import type { Request, Response } from 'express';
import { loginSchema, MAX_PASSWORD_BYTES, signupSchema } from '../auth/schemas.js';
import {
  clearSessionCookie,
  generateSessionToken,
  hashSessionToken,
  parseCookie,
  setSessionCookie,
} from '../auth/utils.js';
import type { AppConfig } from '../config.js';
import { AppError } from '../errors.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createRequireAuth } from '../middleware/auth.js';
import type { RealtimeHub } from '../realtime.js';

const INVALID_CREDENTIALS_MESSAGE = 'Invalid email or password';

let dummyHashPromise: Promise<string> | null = null;

function getDummyHash(rounds: number): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = bcrypt.hash(crypto.randomBytes(32).toString('hex'), rounds);
  }
  return dummyHashPromise;
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'P2002'
  );
}

export function createAuthRouter(
  prisma: PrismaClient,
  config: AppConfig,
  realtime?: RealtimeHub,
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(prisma, config);

  router.post('/signup', async (req: Request, res: Response) => {
    const input = signupSchema.parse(req.body);
    const passwordHash = await bcrypt.hash(input.password, config.bcryptRounds);
    const rawToken = generateSessionToken();
    const tokenHash = hashSessionToken(rawToken);
    const expiresAt = new Date(Date.now() + config.sessionTtlMs);

    try {
      const result = await prisma.$transaction(async (tx) => {
        const organization = await tx.organization.create({
          data: { name: input.organizationName },
          select: { id: true, name: true },
        });

        const user = await tx.user.create({
          data: {
            organizationId: organization.id,
            name: input.name,
            email: input.email,
            passwordHash,
            role: 'ADMIN',
          },
          select: { id: true, name: true, email: true, role: true },
        });

        await tx.session.create({
          data: {
            userId: user.id,
            tokenHash,
            expiresAt,
          },
          select: { id: true },
        });

        return { user, organization };
      });

      setSessionCookie(res, config, rawToken, expiresAt);
      res.status(201).json(result);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
      }
      throw err;
    }
  });

  router.post('/login', async (req: Request, res: Response) => {
    const input = loginSchema.parse(req.body);

    const user = await prisma.user.findUnique({
      where: { email: input.email },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        passwordHash: true,
        removedAt: true,
        organization: {
          select: { id: true, name: true },
        },
      },
    });

    const exceedsByteLimit = Buffer.byteLength(input.password, 'utf8') > MAX_PASSWORD_BYTES;
    const candidateHash =
      user && user.removedAt === null ? user.passwordHash : await getDummyHash(config.bcryptRounds);
    const passwordMatches = exceedsByteLimit
      ? false
      : await bcrypt.compare(input.password, candidateHash);

    if (!user || user.removedAt !== null || !passwordMatches) {
      throw new AppError(401, 'INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
    }

    const rawToken = generateSessionToken();
    const tokenHash = hashSessionToken(rawToken);
    const expiresAt = new Date(Date.now() + config.sessionTtlMs);

    await prisma.session.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
      select: { id: true },
    });

    setSessionCookie(res, config, rawToken, expiresAt);
    res.status(200).json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
      organization: user.organization,
    });
  });

  router.post('/logout', async (req: Request, res: Response) => {
    const rawToken = parseCookie(req.headers.cookie, config.sessionCookieName);
    if (rawToken) {
      const tokenHash = hashSessionToken(rawToken);
      const session = await prisma.session.findUnique({
        where: { tokenHash },
        select: { id: true },
      });
      await prisma.session.deleteMany({ where: { tokenHash } });
      if (session) {
        realtime?.disconnectSession(session.id);
      }
    }

    clearSessionCookie(res, config);
    res.status(204).end();
  });

  router.get('/me', requireAuth, async (req: Request, res: Response) => {
    const auth = req.auth;
    if (!auth) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    }

    const user = await prisma.user.findFirst({
      where: {
        id: auth.userId,
        organizationId: auth.organizationId,
        removedAt: null,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        organization: {
          select: { id: true, name: true },
        },
      },
    });

    if (!user) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Account is no longer active');
    }

    res.status(200).json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
      organization: user.organization,
    });
  });

  return router;
}
