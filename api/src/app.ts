import express from 'express';
import type { Express, Request, Response } from 'express';
import { loadConfig } from './config.js';
import type { AppConfig } from './config.js';
import { AppError, errorHandler } from './errors.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { createOriginGuard } from './middleware/origin.js';
import type { RealtimeHub } from './realtime.js';
import { createAuthRouter } from './routes/auth.js';
import { createMembersRouter } from './routes/members.js';
import { createTicketsRouter } from './routes/tickets.js';

export interface CreateAppOptions {
  prisma?: PrismaClient;
  config?: AppConfig;
  realtime?: RealtimeHub;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const config = options.config ?? loadConfig();
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use(createOriginGuard(config.allowedOrigins));

  app.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({
      status: 'ok',
      service: 'sliqdesk-api',
      timestamp: new Date().toISOString(),
    });
  });

  if (options.prisma) {
    app.use('/auth', createAuthRouter(options.prisma, config, options.realtime));
    app.use('/members', createMembersRouter(options.prisma, config, options.realtime));
    app.use('/tickets', createTicketsRouter(options.prisma, config, options.realtime));
  }

  app.use((_req: Request, _res: Response, next) => {
    next(new AppError(404, 'NOT_FOUND', 'Not found'));
  });

  app.use(errorHandler);

  return app;
}
