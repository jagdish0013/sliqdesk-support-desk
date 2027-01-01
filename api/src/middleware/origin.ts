import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../errors.js';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function createOriginGuard(allowedOrigins: Set<string>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const originHeader = req.get('origin');
    if (originHeader !== undefined) {
      let normalizedOrigin: string;
      try {
        normalizedOrigin = new URL(originHeader).origin;
      } catch {
        next(new AppError(403, 'INVALID_ORIGIN', 'Request origin is not allowed'));
        return;
      }

      if (!allowedOrigins.has(normalizedOrigin)) {
        next(new AppError(403, 'INVALID_ORIGIN', 'Request origin is not allowed'));
        return;
      }

      next();
      return;
    }

    const fetchSite = req.get('sec-fetch-site');
    if (fetchSite === 'cross-site') {
      next(new AppError(403, 'INVALID_ORIGIN', 'Request origin is not allowed'));
      return;
    }

    next();
  };
}
