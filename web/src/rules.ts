import type { Priority, Role, Status, Ticket } from './types';

export const ALL_STATUSES: readonly Status[] = ['open', 'in_progress', 'resolved', 'closed'];
export const ALL_PRIORITIES: readonly Priority[] = ['low', 'medium', 'high', 'urgent'];
export const ALL_ROLES: readonly Role[] = ['ADMIN', 'AGENT', 'VIEWER'];

export const ALLOWED_STATUS_TRANSITIONS: Record<Status, readonly Status[]> = {
  open: ['in_progress', 'closed'],
  in_progress: ['open', 'resolved'],
  resolved: ['in_progress', 'closed'],
  closed: [],
};

export function canCreateTicket(role: Role): boolean {
  return role === 'ADMIN' || role === 'AGENT';
}

export function canManageMembers(role: Role): boolean {
  return role === 'ADMIN';
}

export function canCommentOnTicket(role: Role, status: Status): boolean {
  return (role === 'ADMIN' || role === 'AGENT') && status !== 'closed';
}

export function canUpdateTicket(
  role: Role,
  userId: string,
  ticket: Pick<Ticket, 'status' | 'assigneeId'>,
): boolean {
  if (ticket.status === 'closed') {
    return false;
  }
  if (role === 'ADMIN') {
    return true;
  }
  if (role === 'AGENT') {
    return ticket.assigneeId === null || ticket.assigneeId === userId;
  }
  return false;
}

export function getAvailableStatusOptions(currentStatus: Status): Status[] {
  return [currentStatus, ...ALLOWED_STATUS_TRANSITIONS[currentStatus]];
}

export function formatStatus(status: Status): string {
  switch (status) {
    case 'open':
      return 'Open';
    case 'in_progress':
      return 'In Progress';
    case 'resolved':
      return 'Resolved';
    case 'closed':
      return 'Closed';
  }
}

export function formatPriority(priority: Priority): string {
  switch (priority) {
    case 'low':
      return 'Low';
    case 'medium':
      return 'Medium';
    case 'high':
      return 'High';
    case 'urgent':
      return 'Urgent';
  }
}

export function formatDateTime(iso: string | null): string {
  if (!iso) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toLocaleString();
}
