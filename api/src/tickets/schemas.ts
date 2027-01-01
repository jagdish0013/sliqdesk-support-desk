import { z } from 'zod';

export const ticketIdSchema = z.uuid({ error: 'Invalid ticket id' });

export const statusSchema = z.enum(['open', 'in_progress', 'resolved', 'closed'], {
  error: 'Invalid status',
});

export const prioritySchema = z.enum(['low', 'medium', 'high', 'urgent'], {
  error: 'Invalid priority',
});

export const createTicketSchema = z.object({
  title: z
    .string({ error: 'Title is required' })
    .trim()
    .min(1, { error: 'Title is required' })
    .max(200, { error: 'Title must be 200 characters or fewer' }),
  description: z
    .string({ error: 'Description is required' })
    .trim()
    .min(1, { error: 'Description is required' })
    .max(10_000, { error: 'Description must be 10000 characters or fewer' }),
  priority: prioritySchema.default('medium'),
  assigneeId: z.uuid({ error: 'Invalid assignee id' }).nullable().optional(),
});

export const updateTicketSchema = z
  .strictObject({
    status: statusSchema.optional(),
    priority: prioritySchema.optional(),
    assigneeId: z.uuid({ error: 'Invalid assignee id' }).nullable().optional(),
  })
  .refine(
    (data) =>
      data.status !== undefined || data.priority !== undefined || data.assigneeId !== undefined,
    { error: 'Provide at least one field to update: status, priority, or assigneeId' },
  );

export const listTicketsQuerySchema = z.object({
  status: statusSchema.optional(),
  priority: prioritySchema.optional(),
  assignee: z.union([z.literal('unassigned'), z.uuid({ error: 'Invalid assignee id' })]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const listCommentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const createCommentSchema = z.object({
  body: z
    .string({ error: 'Comment body is required' })
    .trim()
    .min(1, { error: 'Comment body is required' })
    .max(5_000, { error: 'Comment body must be 5000 characters or fewer' }),
});
