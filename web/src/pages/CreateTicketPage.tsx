import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, getErrorMessage } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/RealtimeContext';
import { ALL_PRIORITIES, canCreateTicket, formatPriority } from '../rules';
import type { Member, Priority } from '../types';

export function CreateTicketPage() {
  const { user } = useAuth();
  const { subscribe } = useRealtime();
  const navigate = useNavigate();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<Priority>('medium');
  const [assigneeId, setAssigneeId] = useState('');
  const [members, setMembers] = useState<Member[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadMembers = useCallback(async () => {
    try {
      const data = await api.listMembers();
      setMembers(data.members.filter((m) => m.role === 'ADMIN' || m.role === 'AGENT'));
    } catch {
      // Keep form usable even if assignee fetch fails.
    } finally {
      setLoadingMembers(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .listMembers()
      .then((data) => {
        if (active) {
          setMembers(data.members.filter((m) => m.role === 'ADMIN' || m.role === 'AGENT'));
        }
      })
      .catch(() => {
        // Keep form usable even if assignee fetch fails.
      })
      .finally(() => {
        if (active) {
          setLoadingMembers(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return subscribe((event) => {
      if (event.type === 'reconnect') {
        void loadMembers();
      }
    });
  }, [subscribe, loadMembers]);

  if (!user || !canCreateTicket(user.role)) {
    return (
      <section className="panel">
        <h1>Access denied</h1>
        <p className="muted">Viewers cannot create tickets.</p>
        <Link to="/tickets" className="btn btn-secondary">
          Back to Tickets
        </Link>
      </section>
    );
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const { ticket } = await api.createTicket({
        title,
        description,
        priority,
        assigneeId: assigneeId || null,
      });
      void navigate(`/tickets/${ticket.id}`);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="panel narrow-panel">
      <div className="panel-header">
        <h1>New Ticket</h1>
        <Link to="/tickets" className="btn btn-secondary btn-sm">
          Back to Tickets
        </Link>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} className="form-stack">
        <label className="field">
          <span>Title</span>
          <input
            type="text"
            required
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>

        <label className="field">
          <span>Description</span>
          <textarea
            required
            rows={5}
            maxLength={10000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>

        <div className="form-row">
          <label className="field">
            <span>Priority</span>
            <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              {ALL_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {formatPriority(p)}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Assignee (optional)</span>
            <select
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              disabled={loadingMembers}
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
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Creating...' : 'Create Ticket'}
          </button>
        </div>
      </form>
    </section>
  );
}
