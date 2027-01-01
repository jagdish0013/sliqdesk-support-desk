import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import type { Socket } from 'socket.io';
import { hashSessionToken, parseCookie } from './auth/utils.js';
import type { AppConfig } from './config.js';
import type { PrismaClient } from './generated/prisma/client.js';
import type { Role } from './generated/prisma/enums.js';

const MAX_TIMEOUT_MS = 2_147_483_647;

export interface TicketEventPayload {
  ticketId: string;
}

export interface CommentEventPayload {
  ticketId: string;
  commentId: string;
}

export interface ServerToClientEvents {
  'ticket.created': (payload: TicketEventPayload) => void;
  'ticket.updated': (payload: TicketEventPayload) => void;
  'comment.created': (payload: CommentEventPayload) => void;
  'ticket.overdue': (payload: TicketEventPayload) => void;
}

interface SocketData {
  sessionId: string;
  userId: string;
  organizationId: string;
  role: Role;
  expiresAtMs: number;
}

export interface RealtimeHub {
  emitTicketCreated: (organizationId: string, ticketId: string) => void;
  emitTicketUpdated: (organizationId: string, ticketId: string) => void;
  emitCommentCreated: (organizationId: string, ticketId: string, commentId: string) => void;
  emitTicketOverdue: (organizationId: string, ticketId: string) => void;
  disconnectSession: (sessionId: string) => void;
  disconnectUser: (organizationId: string, userId: string) => Promise<void>;
  close: () => Promise<void>;
}

function orgRoom(organizationId: string): string {
  return `org:${organizationId}`;
}

function sessionRoom(sessionId: string): string {
  return `session:${sessionId}`;
}

function isOriginAllowed(
  originHeader: string | undefined,
  secFetchSite: string | string[] | undefined,
  allowedOrigins: Set<string>,
): boolean {
  if (originHeader !== undefined) {
    try {
      const normalized = new URL(originHeader).origin;
      return allowedOrigins.has(normalized);
    } catch {
      return false;
    }
  }
  if (secFetchSite === 'cross-site') {
    return false;
  }
  return true;
}

export function createRealtimeServer(
  httpServer: HttpServer,
  prisma: PrismaClient,
  config: AppConfig,
): RealtimeHub {
  const io = new SocketIOServer<
    Record<string, never>,
    ServerToClientEvents,
    Record<string, never>,
    SocketData
  >(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        try {
          const normalized = new URL(origin).origin;
          if (config.allowedOrigins.has(normalized)) {
            callback(null, true);
            return;
          }
        } catch {
          // Fall through to rejection.
        }
        callback(new Error('Origin not allowed'));
      },
      credentials: true,
    },
  });

  const expiryTimers = new Map<string, NodeJS.Timeout>();

  function clearExpiryTimer(socketId: string): void {
    const existing = expiryTimers.get(socketId);
    if (existing) {
      clearTimeout(existing);
      expiryTimers.delete(socketId);
    }
  }

  function scheduleExpiryDisconnect(socket: Socket, expiresAtMs: number): void {
    clearExpiryTimer(socket.id);
    const remaining = expiresAtMs - Date.now();
    if (remaining <= 0) {
      socket.disconnect(true);
      return;
    }
    const delay = Math.min(remaining, MAX_TIMEOUT_MS);
    const timer = setTimeout(() => {
      if (Date.now() >= expiresAtMs) {
        socket.disconnect(true);
      } else {
        scheduleExpiryDisconnect(socket, expiresAtMs);
      }
    }, delay);
    timer.unref();
    expiryTimers.set(socket.id, timer);
  }

  io.use(async (socket, next) => {
    try {
      const originHeader = socket.handshake.headers.origin;
      const fetchSite = socket.handshake.headers['sec-fetch-site'];
      if (!isOriginAllowed(originHeader, fetchSite, config.allowedOrigins)) {
        next(new Error('INVALID_ORIGIN'));
        return;
      }

      const rawToken = parseCookie(socket.handshake.headers.cookie, config.sessionCookieName);
      if (!rawToken) {
        next(new Error('UNAUTHENTICATED'));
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
        next(new Error('UNAUTHENTICATED'));
        return;
      }

      const expiresAtMs = session.expiresAt.getTime();
      if (expiresAtMs <= Date.now()) {
        await prisma.session.deleteMany({ where: { id: session.id } });
        next(new Error('SESSION_EXPIRED'));
        return;
      }

      if (session.user.removedAt !== null) {
        await prisma.session.deleteMany({ where: { id: session.id } });
        next(new Error('UNAUTHENTICATED'));
        return;
      }

      socket.data.sessionId = session.id;
      socket.data.userId = session.user.id;
      socket.data.organizationId = session.user.organizationId;
      socket.data.role = session.user.role;
      socket.data.expiresAtMs = expiresAtMs;
      next();
    } catch {
      next(new Error('INTERNAL_ERROR'));
    }
  });

  io.on('connection', (socket) => {
    // Clients can never choose rooms; membership is derived strictly from session data.
    void socket.join(orgRoom(socket.data.organizationId));
    void socket.join(sessionRoom(socket.data.sessionId));
    scheduleExpiryDisconnect(socket, socket.data.expiresAtMs);

    socket.on('disconnect', () => {
      clearExpiryTimer(socket.id);
    });
  });

  return {
    emitTicketCreated(organizationId, ticketId) {
      io.to(orgRoom(organizationId)).emit('ticket.created', { ticketId });
    },
    emitTicketUpdated(organizationId, ticketId) {
      io.to(orgRoom(organizationId)).emit('ticket.updated', { ticketId });
    },
    emitCommentCreated(organizationId, ticketId, commentId) {
      io.to(orgRoom(organizationId)).emit('comment.created', { ticketId, commentId });
    },
    emitTicketOverdue(organizationId, ticketId) {
      io.to(orgRoom(organizationId)).emit('ticket.overdue', { ticketId });
    },
    disconnectSession(sessionId) {
      io.in(sessionRoom(sessionId)).disconnectSockets(true);
    },
    async disconnectUser(organizationId, userId) {
      const sockets = await io.in(orgRoom(organizationId)).fetchSockets();
      for (const s of sockets) {
        if (s.data.userId === userId) {
          s.disconnect(true);
        }
      }
    },
    async close() {
      for (const timer of expiryTimers.values()) {
        clearTimeout(timer);
      }
      expiryTimers.clear();
      await new Promise<void>((resolve, reject) => {
        io.close((err) => {
          if (err) {
            reject(err);
            return;
          }
          resolve();
        });
      });
    },
  };
}
