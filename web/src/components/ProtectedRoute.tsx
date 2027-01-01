import { Navigate, Outlet } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { canManageMembers } from '../rules';

export function ProtectedRoute() {
  const { status } = useAuth();

  if (status === 'loading') {
    return (
      <div className="center-state">
        <p className="muted">Loading session...</p>
      </div>
    );
  }

  if (status !== 'authenticated') {
    return <Navigate to="/login" replace />;
  }

  return <Outlet />;
}

export function AdminRoute() {
  const { user } = useAuth();

  if (!user || !canManageMembers(user.role)) {
    return (
      <section className="panel">
        <h1>Access denied</h1>
        <p className="muted">Only organization Admins can manage members.</p>
      </section>
    );
  }

  return <Outlet />;
}
