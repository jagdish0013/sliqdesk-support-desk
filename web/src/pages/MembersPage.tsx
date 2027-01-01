import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api, getErrorMessage } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/RealtimeContext';
import { ALL_ROLES } from '../rules';
import type { Member, Role } from '../types';

export function MembersPage() {
  const { user, refreshAuth } = useAuth();
  const { subscribe } = useRealtime();

  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('AGENT');
  const [password, setPassword] = useState('');
  const [adding, setAdding] = useState(false);

  const fetchMembers = useCallback(async (showLoading = false) => {
    if (showLoading) {
      setLoading(true);
    }
    setError(null);
    try {
      const data = await api.listMembers();
      setMembers(data.members);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .listMembers()
      .then((data) => {
        if (active) {
          setMembers(data.members);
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
  }, []);

  useEffect(() => {
    return subscribe((event) => {
      if (event.type === 'reconnect') {
        void fetchMembers(false);
      }
    });
  }, [subscribe, fetchMembers]);

  async function handleAddMember(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setActionMessage(null);
    setAdding(true);
    try {
      await api.addMember({ name, email, role, password });
      setName('');
      setEmail('');
      setRole('AGENT');
      setPassword('');
      setActionMessage('Member added.');
      await fetchMembers(false);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setAdding(false);
    }
  }

  async function handleRoleChange(member: Member, nextRole: Role) {
    if (nextRole === member.role) return;
    setError(null);
    setActionMessage(null);
    try {
      await api.updateMemberRole(member.id, nextRole);
      setActionMessage(`Updated ${member.name}'s role to ${nextRole}.`);
      if (user && member.id === user.id) {
        await refreshAuth();
      } else {
        await fetchMembers(false);
      }
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  async function handleRemove(member: Member) {
    const confirmed = window.confirm(
      `Remove ${member.name}? They will lose access immediately and their non-closed tickets will be unassigned.`,
    );
    if (!confirmed) return;

    setError(null);
    setActionMessage(null);
    try {
      await api.removeMember(member.id);
      setActionMessage(`Removed ${member.name}.`);
      await fetchMembers(false);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }

  return (
    <div className="detail-stack">
      <section className="panel">
        <div className="panel-header">
          <div>
            <h1>Members</h1>
            <p className="muted">Manage active users and roles in your organization.</p>
          </div>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        {actionMessage && (
          <div className="alert alert-info" role="status">
            {actionMessage}
          </div>
        )}

        {loading ? (
          <div className="state-box">Loading members...</div>
        ) : members.length === 0 ? (
          <div className="state-box muted">No active members found.</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => (
                  <tr key={member.id}>
                    <td>
                      {member.name}{' '}
                      {user && member.id === user.id && <span className="muted">(you)</span>}
                    </td>
                    <td className="muted">{member.email ?? '—'}</td>
                    <td>
                      <select
                        value={member.role}
                        aria-label={`Role for ${member.name}`}
                        onChange={(e) => void handleRoleChange(member, e.target.value as Role)}
                      >
                        {ALL_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => void handleRemove(member)}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel narrow-panel">
        <h2>Add Member</h2>
        <form onSubmit={(e) => void handleAddMember(e)} className="form-stack">
          <div className="form-row">
            <label className="field">
              <span>Name</span>
              <input
                type="text"
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Role</span>
              <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {ALL_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="field">
            <span>Email</span>
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>

          <label className="field">
            <span>Temporary Password (minimum 8 characters)</span>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>

          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={adding}>
              {adding ? 'Adding...' : 'Add Member'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
