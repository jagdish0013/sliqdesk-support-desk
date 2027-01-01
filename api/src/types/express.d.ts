import type { Role } from '../generated/prisma/enums.js';

export interface AuthContext {
  sessionId: string;
  userId: string;
  organizationId: string;
  role: Role;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export {};
