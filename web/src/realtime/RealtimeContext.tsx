import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { useAuth } from '../auth/AuthContext';

export type RealtimeEvent =
  | { type: 'ticket.created'; ticketId: string }
  | { type: 'ticket.updated'; ticketId: string }
  | { type: 'comment.created'; ticketId: string; commentId: string }
  | { type: 'ticket.overdue'; ticketId: string }
  | { type: 'reconnect' };

export type RealtimeListener = (event: RealtimeEvent) => void;

export interface OverdueNotification {
  id: string;
  ticketId: string;
  createdAt: number;
}

interface RealtimeContextValue {
  connected: boolean;
  notifications: OverdueNotification[];
  dismissNotification: (id: string) => void;
  subscribe: (listener: RealtimeListener) => () => void;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { status, user, refreshAuth, clearAuth } = useAuth();
  const [connected, setConnected] = useState(false);
  const [notifications, setNotifications] = useState<OverdueNotification[]>([]);
  const listenersRef = useRef<Set<RealtimeListener>>(new Set());
  const socketRef = useRef<Socket | null>(null);
  const hasConnectedRef = useRef(false);

  const subscribe = useCallback((listener: RealtimeListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const dismissNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const userId = user?.id ?? null;

  useEffect(() => {
    const emitLocal = (event: RealtimeEvent) => {
      for (const listener of listenersRef.current) {
        listener(event);
      }
    };

    if (status !== 'authenticated' || !userId) {
      hasConnectedRef.current = false;
      if (socketRef.current) {
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      return;
    }

    let active = true;
    const socket = io({
      path: '/socket.io',
      withCredentials: true,
      autoConnect: true,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      if (!active) return;
      setConnected(true);
      if (hasConnectedRef.current) {
        void refreshAuth().then((session) => {
          if (active && session) {
            emitLocal({ type: 'reconnect' });
          }
        });
      } else {
        hasConnectedRef.current = true;
      }
    });

    socket.on('disconnect', (reason) => {
      if (!active) return;
      setConnected(false);
      // When the server disconnects us (logout, role change, removal, expiry),
      // verify the session first before reconnecting so role changes take effect.
      if (reason === 'io server disconnect') {
        void refreshAuth()
          .then((session) => {
            if (!active) return;
            if (session) {
              socket.connect();
            } else {
              clearAuth();
            }
          })
          .catch(() => {
            // Transient network error: let user refresh or retry.
          });
      }
    });

    socket.on('ticket.created', (payload: { ticketId: string }) => {
      emitLocal({ type: 'ticket.created', ticketId: payload.ticketId });
    });

    socket.on('ticket.updated', (payload: { ticketId: string }) => {
      emitLocal({ type: 'ticket.updated', ticketId: payload.ticketId });
    });

    socket.on('comment.created', (payload: { ticketId: string; commentId: string }) => {
      emitLocal({
        type: 'comment.created',
        ticketId: payload.ticketId,
        commentId: payload.commentId,
      });
    });

    socket.on('ticket.overdue', (payload: { ticketId: string }) => {
      setNotifications((prev) => {
        if (prev.some((n) => n.ticketId === payload.ticketId)) {
          return prev;
        }
        return [
          {
            id: `${payload.ticketId}-${Date.now()}`,
            ticketId: payload.ticketId,
            createdAt: Date.now(),
          },
          ...prev,
        ].slice(0, 5);
      });
      emitLocal({ type: 'ticket.overdue', ticketId: payload.ticketId });
    });

    return () => {
      active = false;
      hasConnectedRef.current = false;
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [status, userId, refreshAuth, clearAuth]);

  const isConnected = status === 'authenticated' && connected;
  const visibleNotifications = status === 'authenticated' ? notifications : [];

  return (
    <RealtimeContext.Provider
      value={{
        connected: isConnected,
        notifications: visibleNotifications,
        dismissNotification,
        subscribe,
      }}
    >
      {children}
    </RealtimeContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useRealtime(): RealtimeContextValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) {
    throw new Error('useRealtime must be used inside RealtimeProvider');
  }
  return ctx;
}
