import type { Priority, Status } from '../generated/prisma/enums.js';

export const ALLOWED_STATUS_TRANSITIONS: Record<Status, readonly Status[]> = {
  open: ['in_progress', 'closed'],
  in_progress: ['open', 'resolved'],
  resolved: ['in_progress', 'closed'],
  closed: [],
};

export function canTransitionStatus(from: Status, to: Status): boolean {
  if (from === 'closed') {
    return false;
  }
  if (from === to) {
    return true;
  }
  return ALLOWED_STATUS_TRANSITIONS[from].includes(to);
}

export function isSlaPriority(priority: Priority): boolean {
  return priority === 'high' || priority === 'urgent';
}

export function computeInitialSlaDueAt(
  priority: Priority,
  createdAt: Date,
  slaMinutes: number,
): Date | null {
  if (!isSlaPriority(priority)) {
    return null;
  }
  return new Date(createdAt.getTime() + slaMinutes * 60_000);
}

export interface SlaSnapshot {
  priority: Priority;
  firstResponseAt: Date | null;
  slaDueAt: Date | null;
  overdueAt: Date | null;
}

export function computeSlaPatch(
  current: SlaSnapshot,
  nextPriority: Priority,
  now: Date,
  slaMinutes: number,
): { slaDueAt?: Date | null; overdueAt?: Date | null } {
  const wasSla = isSlaPriority(current.priority);
  const isNowSla = isSlaPriority(nextPriority);

  if (!wasSla && isNowSla) {
    if (current.firstResponseAt === null) {
      return { slaDueAt: new Date(now.getTime() + slaMinutes * 60_000) };
    }
    return {};
  }

  if (wasSla && !isNowSla) {
    return { slaDueAt: null, overdueAt: null };
  }

  // Staying within high/urgent or low/medium keeps the existing SLA fields unchanged.
  return {};
}
