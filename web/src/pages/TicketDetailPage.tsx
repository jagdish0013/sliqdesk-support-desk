import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { api, getErrorMessage } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/RealtimeContext';
import {
  ALL_PRIORITIES,
  canCommentOnTicket,
  canUpdateTicket,
  formatDateTime,
  formatPriority,
  formatStatus,
  getAvailableStatusOptions,
} from '../rules';
import type { Comment, Member, Pagination, Priority, Status, Ticket } from '../types';

const COMMENTS_PER_PAGE = 20;

export function TicketDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <TicketDetailContent key={id ?? ''} id={id} />;
}

function TicketDetailContent({ id }: { id: string | undefined }) {
  const { user } = useAuth();
  const { subscribe } = useRealtime();

  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentPage, setCommentPage] = useState(1);
  const [commentPagination, setCommentPagination] = useState<Pagination>({
    page: 1,
    limit: COMMENTS_PER_PAGE,
    total: 0,
    totalPages: 0,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [commentError, setCommentError] = useState<string | null>(null);

  // Separate draft state so live updates never overwrite what the user is editing or typing.
  const [draftStatus, setDraftStatus] = useState<Status>('open');
  const [draftPriority, setDraftPriority] = useState<Priority>('medium');
  const [draftAssigneeId, setDraftAssigneeId] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const [staleNotice, setStaleNotice] = useState(false);
  const isDirtyRef = useRef(false);

  const [saving, setSaving] = useState(false);
  const [commentBody, setCommentBody] = useState('');
  const [postingComment, setPostingComment] = useState(false);

  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  const syncDraftFromTicket = useCallback((t: Ticket) => {
    setDraftStatus(t.status);
    setDraftPriority(t.priority);
    setDraftAssigneeId(t.assigneeId ?? '');
    setIsDirty(false);
    setStaleNotice(false);
  }, []);

  const fetchMembers = useCallback(async () => {
    try {
      const data = await api.listMembers();
      setMembers(data.members.filter((m) => m.role === 'ADMIN' || m.role === 'AGENT'));
    } catch {
      // Non-fatal for viewing ticket details.
    }
  }, []);

  const fetchTicket = useCallback(
    async (options: { initial?: boolean; forceSyncDraft?: boolean } = {}) => {
      if (!id) return;
      if (options.initial) {
        setLoading(true);
      }
      setError(null);
      try {
        const data = await api.getTicket(id);
        setTicket(data.ticket);
        if (options.initial || options.forceSyncDraft || !isDirtyRef.current) {
          syncDraftFromTicket(data.ticket);
        } else {
          setStaleNotice(true);
        }
      } catch (err) {
        setError(getErrorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [id, syncDraftFromTicket],
  );

  const fetchComments = useCallback(
    async (pageNum: number) => {
      if (!id) return;
      try {
        const data = await api.listComments(id, pageNum, COMMENTS_PER_PAGE);
        setComments(data.comments);
        setCommentPagination(data.pagination);
      } catch (err) {
        setCommentError(getErrorMessage(err));
      }
    },
    [id],
  );

  useEffect(() => {
    if (!id) return;
    let active = true;
    api
      .listMembers()
      .then((data) => {
        if (active) {
          setMembers(data.members.filter((m) => m.role === 'ADMIN' || m.role === 'AGENT'));
        }
      })
      .catch(() => {
        // Non-fatal for viewing ticket details.
      });

    api
      .getTicket(id)
      .then((data) => {
        if (active) {
          setTicket(data.ticket);
          setError(null);
          syncDraftFromTicket(data.ticket);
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

    api
      .listComments(id, 1, COMMENTS_PER_PAGE)
      .then((data) => {
        if (active) {
          setComments(data.comments);
          setCommentPagination(data.pagination);
        }
      })
      .catch((err) => {
        if (active) {
          setCommentError(getErrorMessage(err));
        }
      });

    return () => {
      active = false;
    };
  }, [id, syncDraftFromTicket]);

  useEffect(() => {
    if (!id) return;
    return subscribe((event) => {
      if (event.type === 'reconnect') {
        void fetchMembers();
        void fetchTicket();
        void fetchComments(commentPage);
        return;
      }
      if (event.ticketId !== id) return;
      if (event.type === 'ticket.updated' || event.type === 'ticket.overdue') {
        void fetchTicket();
      }
      if (event.type === 'comment.created') {
        void fetchComments(commentPage);
        void fetchTicket();
      }
    });
  }, [id, commentPage, subscribe, fetchMembers, fetchTicket, fetchComments]);

  async function handleUpdate(event: FormEvent) {
    event.preventDefault();
    if (!id || !ticket) return;
    setUpdateError(null);
    setSaving(true);
    try {
      const { ticket: updated } = await api.updateTicket(id, {
        status: draftStatus,
        priority: draftPriority,
        assigneeId: draftAssigneeId || null,
      });
      setTicket(updated);
      syncDraftFromTicket(updated);
    } catch (err) {
      setUpdateError(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleAddComment(event: FormEvent) {
    event.preventDefault();
    if (!id || !commentBody.trim()) return;
    setCommentError(null);
    setPostingComment(true);
    try {
      await api.createComment(id, commentBody);
      setCommentBody('');
      await Promise.all([fetchComments(commentPage), fetchTicket()]);
    } catch (err) {
      setCommentError(getErrorMessage(err));
    } finally {
      setPostingComment(false);
    }
  }

  function handlePageChange(nextPage: number) {
    setCommentPage(nextPage);
    void fetchComments(nextPage);
  }

  if (loading) {
    return (
      <section className="panel">
        <div className="state-box">Loading ticket...</div>
      </section>
    );
  }

  if (error || !ticket) {
    return (
      <section className="panel">
        <div className="alert alert-error" role="alert">
          {error ?? 'Ticket not found'}
        </div>
        <Link to="/tickets" className="btn btn-secondary">
          Back to Tickets
        </Link>
      </section>
    );
  }

  const allowUpdate = user ? canUpdateTicket(user.role, user.id, ticket) : false;
  const allowComment = user ? canCommentOnTicket(user.role, ticket.status) : false;
  const statusOptions = getAvailableStatusOptions(ticket.status);

  return (
    <div className="detail-stack">
      <section className="panel">
        <div className="panel-header">
          <div>
            <Link to="/tickets" className="back-link">
              ← Back to Tickets
            </Link>
            <h1>
              {ticket.title}{' '}
              {ticket.overdueAt && <span className="badge badge-overdue">OVERDUE</span>}
            </h1>
          </div>
          <div className="badge-row">
            <span className={`badge status-${ticket.status}`}>{formatStatus(ticket.status)}</span>
            <span className={`badge priority-${ticket.priority}`}>
              {formatPriority(ticket.priority)}
            </span>
          </div>
        </div>

        <p className="ticket-description">{ticket.description}</p>

        <dl className="meta-grid">
          <div>
            <dt>Created by</dt>
            <dd>{ticket.createdBy.name}</dd>
          </div>
          <div>
            <dt>Assignee</dt>
            <dd>{ticket.assignee ? ticket.assignee.name : 'Unassigned'}</dd>
          </div>
          <div>
            <dt>Created</dt>
            <dd>{formatDateTime(ticket.createdAt)}</dd>
          </div>
          <div>
            <dt>SLA due</dt>
            <dd>{formatDateTime(ticket.slaDueAt)}</dd>
          </div>
          <div>
            <dt>First response</dt>
            <dd>{formatDateTime(ticket.firstResponseAt)}</dd>
          </div>
          <div>
            <dt>Overdue at</dt>
            <dd>{formatDateTime(ticket.overdueAt)}</dd>
          </div>
        </dl>

        {ticket.status === 'closed' ? (
          <div className="alert alert-info">This ticket is closed and read-only.</div>
        ) : allowUpdate ? (
          <form onSubmit={(e) => void handleUpdate(e)} className="update-form">
            <h2>Update Ticket</h2>

            {staleNotice && (
              <div className="alert alert-info">
                This ticket was updated by someone else. Your draft changes were kept.{' '}
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => syncDraftFromTicket(ticket)}
                >
                  Reload latest
                </button>
              </div>
            )}

            {updateError && (
              <div className="alert alert-error" role="alert">
                {updateError}
              </div>
            )}

            <div className="form-row">
              <label className="field">
                <span>Status</span>
                <select
                  value={draftStatus}
                  onChange={(e) => {
                    setDraftStatus(e.target.value as Status);
                    setIsDirty(true);
                  }}
                >
                  {statusOptions.map((s) => (
                    <option key={s} value={s}>
                      {formatStatus(s)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Priority</span>
                <select
                  value={draftPriority}
                  onChange={(e) => {
                    setDraftPriority(e.target.value as Priority);
                    setIsDirty(true);
                  }}
                >
                  {ALL_PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {formatPriority(p)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Assignee</span>
                <select
                  value={draftAssigneeId}
                  onChange={(e) => {
                    setDraftAssigneeId(e.target.value);
                    setIsDirty(true);
                  }}
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.role})
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="form-actions">
              <button type="submit" className="btn btn-primary" disabled={saving || !isDirty}>
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        ) : (
          user?.role === 'AGENT' &&
          ticket.assignee && (
            <div className="alert alert-info">
              Assigned to {ticket.assignee.name}. Only the assignee or an Admin can update this
              ticket.
            </div>
          )
        )}
      </section>

      <section className="panel">
        <h2>Comments ({commentPagination.total})</h2>

        {commentError && (
          <div className="alert alert-error" role="alert">
            {commentError}
          </div>
        )}

        {comments.length === 0 ? (
          <div className="state-box muted">No comments yet.</div>
        ) : (
          <ul className="comment-list">
            {comments.map((comment) => (
              <li key={comment.id} className="comment-item">
                <div className="comment-meta">
                  <strong>{comment.author.name}</strong>
                  <span className={`badge role-${comment.author.role.toLowerCase()}`}>
                    {comment.author.role}
                  </span>
                  <span className="muted">{formatDateTime(comment.createdAt)}</span>
                </div>
                <p className="comment-body">{comment.body}</p>
              </li>
            ))}
          </ul>
        )}

        {commentPagination.totalPages > 1 && (
          <div className="pagination-bar">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={commentPagination.page <= 1}
              onClick={() => handlePageChange(commentPagination.page - 1)}
            >
              Previous
            </button>
            <span className="muted">
              Page {commentPagination.page} of {commentPagination.totalPages}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={commentPagination.page >= commentPagination.totalPages}
              onClick={() => handlePageChange(commentPagination.page + 1)}
            >
              Next
            </button>
          </div>
        )}

        {allowComment && (
          <form onSubmit={(e) => void handleAddComment(e)} className="comment-form">
            <label className="field">
              <span>Add a comment</span>
              <textarea
                rows={3}
                required
                maxLength={5000}
                placeholder="Write a reply..."
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
              />
            </label>
            <div className="form-actions">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={postingComment || !commentBody.trim()}
              >
                {postingComment ? 'Posting...' : 'Post Comment'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
