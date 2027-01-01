import { Link, NavLink, Outlet } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { useRealtime } from '../realtime/RealtimeContext';
import { canCreateTicket, canManageMembers } from '../rules';

export function Layout() {
  const { user, organization, logout } = useAuth();
  const { connected, notifications, dismissNotification } = useRealtime();

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <Link to="/tickets" className="brand">
            SliqDesk
          </Link>
          {organization && <span className="org-pill">{organization.name}</span>}
          <nav className="nav-links">
            <NavLink to="/tickets">Tickets</NavLink>
            {user && canCreateTicket(user.role) && <NavLink to="/tickets/new">New Ticket</NavLink>}
            {user && canManageMembers(user.role) && <NavLink to="/members">Members</NavLink>}
          </nav>
        </div>

        <div className="topbar-right">
          <span
            className={`conn-dot ${connected ? 'conn-online' : 'conn-offline'}`}
            title={connected ? 'Live updates connected' : 'Reconnecting live updates'}
          />
          {user && (
            <span className="user-chip">
              {user.name}{' '}
              <span className={`badge role-${user.role.toLowerCase()}`}>{user.role}</span>
            </span>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void logout()}>
            Logout
          </button>
        </div>
      </header>

      {notifications.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {notifications.map((note) => (
            <div key={note.id} className="toast toast-overdue">
              <div>
                <strong>SLA Alert:</strong> A high/urgent ticket is overdue.{' '}
                <Link to={`/tickets/${note.ticketId}`} onClick={() => dismissNotification(note.id)}>
                  View ticket
                </Link>
              </div>
              <button
                type="button"
                className="toast-dismiss"
                aria-label="Dismiss notification"
                onClick={() => dismissNotification(note.id)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      <main className="main-content">
        <Outlet />
      </main>
    </div>
  );
}
