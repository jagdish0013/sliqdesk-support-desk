import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, getErrorMessage } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/RealtimeContext';
import {
  ALL_PRIORITIES,
  ALL_STATUSES,
  canCreateTicket,
  formatDateTime,
  formatPriority,
  formatStatus,
} from '../rules';
import type { Member, Pagination, Priority, Status, Ticket } from '../types';

const PAGE_LIMIT = 10;

export function TicketsPage() {
  const { user } = useAuth();
  const { subscribe } = useRealtime();
  const [searchParams, setSearchParams] = useSearchParams();

  const statusFilter = (searchParams.get('status') ?? '') as Status | '';
  const priorityFilter = (searchParams.get('priority') ?? '') as Priority | '';
  const assigneeFilter = searchParams.get('assignee') ?? '';
  const page = Math.max(1, Number(searchParams.get('page') ?? '1') || 1);

  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    limit: PAGE_LIMIT,
    total: 0,
    totalPages: 0,
  });
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchMembers = useCallback(async () => {
    try {
      const data = await api.listMembers();
      setMembers(data.members);
    } catch {
      // Non-fatal for ticket list rendering; keep existing assignee options.
    }
  }, []);

  const fetchTickets = useCallback(
    async (showLoading = false) => {
      if (showLoading) {
        setLoading(true);
      }
      setError(null);
      try {
        const data = await api.listTickets({
          status: statusFilter || undefined,
          priority: priorityFilter || undefined,
          assignee: assigneeFilter || undefined,
          page,
          limit: PAGE_LIMIT,
        });
        setTickets(data.tickets);
        setPagination(data.pagination);
      } catch (err) {
        setError(getErrorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [statusFilter, priorityFilter, assigneeFilter, page],
  );

  useEffect(() => {
    let active = true;
    api
      .listMembers()
      .then((data) => {
        if (active) {
          setMembers(data.members);
        }
      })
      .catch(() => {
        // Non-fatal for ticket list rendering; keep existing assignee options.
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    api
      .listTickets({
        status: statusFilter || undefined,
        priority: priorityFilter || undefined,
        assignee: assigneeFilter || undefined,
        page,
        limit: PAGE_LIMIT,
      })
      .then((data) => {
        if (active) {
          setTickets(data.tickets);
          setPagination(data.pagination);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(getErrorMessage(err));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [statusFilter, priorityFilter, assigneeFilter, page]);

  useEffect(() => {
    return subscribe((event) => {
      if (
        event.type === 'ticket.created' ||
        event.type === 'ticket.updated' ||
        event.type === 'comment.created' ||
        event.type === 'ticket.overdue'
      ) {
        void fetchTickets(false);
      }
      if (event.type === 'reconnect') {
        void fetchMembers();
        void fetchTickets(false);
      }
    });
  }, [subscribe, fetchMembers, fetchTickets]);

  function updateParam(key: string, value: string, resetPage = true) {
    const next = new URLSearchParams(searchParams);
    if (value) {
      next.set(key, value);
    } else {
      next.delete(key);
    }
    if (resetPage) {
      next.set('page', '1');
    }
    setSearchParams(next);
  }

  const assignableMembers = members.filter((m) => m.role === 'ADMIN' || m.role === 'AGENT');

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h1>Tickets</h1>
          <p className="muted">
            {pagination.total} ticket{pagination.total === 1 ? '' : 's'}
          </p>
        </div>
        {user && canCreateTicket(user.role) && (
          <Link to="/tickets/new" className="btn btn-primary">
            + New Ticket
          </Link>
        )}
      </div>

      <div className="filter-bar">
        <label className="field-inline">
          <span>Status</span>
          <select
            value={statusFilter}
            onChange={(e) => updateParam('status', e.target.value)}
            aria-label="Filter by status"
          >
            <option value="">All</option>
            {ALL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {formatStatus(s)}
              </option>
            ))}
          </select>
        </label>

        <label className="field-inline">
          <span>Priority</span>
          <select
            value={priorityFilter}
            onChange={(e) => updateParam('priority', e.target.value)}
            aria-label="Filter by priority"
          >
            <option value="">All</option>
            {ALL_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {formatPriority(p)}
              </option>
            ))}
          </select>
        </label>

        <label className="field-inline">
          <span>Assignee</span>
          <select
            value={assigneeFilter}
            onChange={(e) => updateParam('assignee', e.target.value)}
            aria-label="Filter by assignee"
          >
            <option value="">Anyone</option>
            <option value="unassigned">Unassigned</option>
            {assignableMembers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.role})
              </option>
            ))}
          </select>
        </label>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <div className="state-box">Loading tickets...</div>
      ) : tickets.length === 0 ? (
        <div className="state-box muted">No tickets match the current filters.</div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Title</th>
                <th>Status</th>
                <th>Priority</th>
                <th>Assignee</th>
                <th>Comments</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {tickets.map((ticket) => (
                <tr key={ticket.id}>
                  <td>
                    <div className="ticket-title-cell">
                      <Link to={`/tickets/${ticket.id}`} className="ticket-link">
                        {ticket.title}
                      </Link>
                      {ticket.overdueAt && <span className="badge badge-overdue">OVERDUE</span>}
                    </div>
                  </td>
                  <td>
                    <span className={`badge status-${ticket.status}`}>
                      {formatStatus(ticket.status)}
                    </span>
                  </td>
                  <td>
                    <span className={`badge priority-${ticket.priority}`}>
                      {formatPriority(ticket.priority)}
                    </span>
                  </td>
                  <td>{ticket.assignee ? ticket.assignee.name : 'Unassigned'}</td>
                  <td>{ticket._count.comments}</td>
                  <td className="muted nowrap">{formatDateTime(ticket.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pagination.totalPages > 1 && (
        <div className="pagination-bar">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={pagination.page <= 1}
            onClick={() => updateParam('page', String(pagination.page - 1), false)}
          >
            Previous
          </button>
          <span className="muted">
            Page {pagination.page} of {pagination.totalPages}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={pagination.page >= pagination.totalPages}
            onClick={() => updateParam('page', String(pagination.page + 1), false)}
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}
