import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { api, ApiError, setUnauthorizedHandler } from '../api';
import type { AuthResponse, AuthUser, Organization } from '../types';

type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  organization: Organization | null;
  login: (email: string, password: string) => Promise<void>;
  signup: (input: {
    organizationName: string;
    name: string;
    email: string;
    password: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  refreshAuth: () => Promise<AuthResponse | null>;
  clearAuth: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);

  const applySession = useCallback((data: AuthResponse) => {
    setUser(data.user);
    setOrganization(data.organization);
    setStatus('authenticated');
  }, []);

  const clearAuth = useCallback(() => {
    setUser(null);
    setOrganization(null);
    setStatus('anonymous');
  }, []);

  const refreshAuth = useCallback(async (): Promise<AuthResponse | null> => {
    try {
      const data = await api.me(true);
      applySession(data);
      return data;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearAuth();
        return null;
      }
      throw err;
    }
  }, [applySession, clearAuth]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearAuth();
      void navigate('/login', { replace: true });
    });
    return () => setUnauthorizedHandler(null);
  }, [clearAuth, navigate]);

  useEffect(() => {
    let active = true;
    api
      .me(true)
      .then((data) => {
        if (active) {
          applySession(data);
        }
      })
      .catch(() => {
        if (active) {
          clearAuth();
        }
      });
    return () => {
      active = false;
    };
  }, [applySession, clearAuth]);

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await api.login({ email, password });
      applySession(data);
    },
    [applySession],
  );

  const signup = useCallback(
    async (input: { organizationName: string; name: string; email: string; password: string }) => {
      const data = await api.signup(input);
      applySession(data);
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      clearAuth();
      void navigate('/login', { replace: true });
    }
  }, [clearAuth, navigate]);

  return (
    <AuthContext.Provider
      value={{ status, user, organization, login, signup, logout, refreshAuth, clearAuth }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
