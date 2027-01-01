import { z } from 'zod';
import { emailSchema, nameSchema, passwordSchema } from '../auth/schemas.js';

export const roleSchema = z.enum(['ADMIN', 'AGENT', 'VIEWER'], {
  error: 'Role must be ADMIN, AGENT, or VIEWER',
});

export const memberIdSchema = z.uuid({ error: 'Invalid member id' });

export const createMemberSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  role: roleSchema,
  password: passwordSchema,
});

export const updateMemberRoleSchema = z.object({
  role: roleSchema,
});

export type CreateMemberInput = z.infer<typeof createMemberSchema>;
export type UpdateMemberRoleInput = z.infer<typeof updateMemberRoleSchema>;
