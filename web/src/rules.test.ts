import { describe, expect, it } from 'vitest';
import {
  canCommentOnTicket,
  canCreateTicket,
  canManageMembers,
  canUpdateTicket,
  getAvailableStatusOptions,
} from './rules';

describe('UI role and status rules', () => {
  it('controls create and member-management visibility by role', () => {
    expect(canCreateTicket('ADMIN')).toBe(true);
    expect(canCreateTicket('AGENT')).toBe(true);
    expect(canCreateTicket('VIEWER')).toBe(false);

    expect(canManageMembers('ADMIN')).toBe(true);
    expect(canManageMembers('AGENT')).toBe(false);
    expect(canManageMembers('VIEWER')).toBe(false);
  });

  it('blocks comments for VIEWER and on closed tickets', () => {
    expect(canCommentOnTicket('ADMIN', 'open')).toBe(true);
    expect(canCommentOnTicket('AGENT', 'in_progress')).toBe(true);
    expect(canCommentOnTicket('AGENT', 'resolved')).toBe(true);
    expect(canCommentOnTicket('ADMIN', 'closed')).toBe(false);
    expect(canCommentOnTicket('AGENT', 'closed')).toBe(false);
    expect(canCommentOnTicket('VIEWER', 'open')).toBe(false);
  });

  it('allows ADMIN to update any non-closed ticket and AGENT only unassigned or own', () => {
    expect(canUpdateTicket('ADMIN', 'u1', { status: 'open', assigneeId: 'u2' })).toBe(true);
    expect(canUpdateTicket('ADMIN', 'u1', { status: 'closed', assigneeId: 'u1' })).toBe(false);

    expect(canUpdateTicket('AGENT', 'u1', { status: 'open', assigneeId: null })).toBe(true);
    expect(canUpdateTicket('AGENT', 'u1', { status: 'open', assigneeId: 'u1' })).toBe(true);
    expect(canUpdateTicket('AGENT', 'u1', { status: 'open', assigneeId: 'u2' })).toBe(false);
    expect(canUpdateTicket('AGENT', 'u1', { status: 'closed', assigneeId: 'u1' })).toBe(false);

    expect(canUpdateTicket('VIEWER', 'u1', { status: 'open', assigneeId: null })).toBe(false);
  });

  it('returns only valid status transitions including the current status', () => {
    expect(getAvailableStatusOptions('open')).toEqual(['open', 'in_progress', 'closed']);
    expect(getAvailableStatusOptions('in_progress')).toEqual(['in_progress', 'open', 'resolved']);
    expect(getAvailableStatusOptions('resolved')).toEqual(['resolved', 'in_progress', 'closed']);
    expect(getAvailableStatusOptions('closed')).toEqual(['closed']);
  });
});
