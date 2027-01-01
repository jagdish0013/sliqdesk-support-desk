import type {
  ApiErrorBody,
  AuthResponse,
  Comment,
  Member,
  Pagination,
  Priority,
  Role,
  Status,
  Ticket,
} from './types';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: NonNullable<ApiErrorBody['error']>['details'];

  constructor(
    status: number,
    code: string,
    message: string,
    details?: NonNullable<ApiErrorBody['error']>['details'],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type UnauthorizedHandler = () => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  skipUnauthorizedRedirect?: boolean;
}

async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    credentials: 'same-origin',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (response.status === 204) {
    return undefined as T;
  }

  let data: unknown = null;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    data = await response.json();
  }

  if (!response.ok) {
    const body = (data ?? {}) as ApiErrorBody;
    const code = body.error?.code ?? 'REQUEST_FAILED';
    const message = body.error?.message ?? `Request failed (${response.status})`;

    if (response.status === 401 && !options.skipUnauthorizedRedirect && unauthorizedHandler) {
      unauthorizedHandler();
    }

    throw new ApiError(response.status, code, message, body.error?.details);
  }

  return data as T;
}

export function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    const fieldErrors = err.details?.fieldErrors;
    if (fieldErrors) {
      const messages = Object.entries(fieldErrors)
        .flatMap(([field, list]) => (list ?? []).map((msg) => `${field}: ${msg}`))
        .filter(Boolean);
      if (messages.length > 0) {
        return messages.join(' • ');
      }
    }
    return err.message;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Something went wrong. Please try again.';
}

export const api = {
  signup(input: { organizationName: string; name: string; email: string; password: string }) {
    return apiFetch<AuthResponse>('/auth/signup', {
      method: 'POST',
      body: input,
      skipUnauthorizedRedirect: true,
    });
  },
  login(input: { email: string; password: string }) {
    return apiFetch<AuthResponse>('/auth/login', {
      method: 'POST',
      body: input,
      skipUnauthorizedRedirect: true,
    });
  },
  logout() {
    return apiFetch<void>('/auth/logout', {
      method: 'POST',
      skipUnauthorizedRedirect: true,
    });
  },
  me(skipUnauthorizedRedirect = false) {
    return apiFetch<AuthResponse>('/auth/me', { skipUnauthorizedRedirect });
  },
  listMembers() {
    return apiFetch<{ members: Member[] }>('/members');
  },
  addMember(input: { name: string; email: string; role: Role; password: string }) {
    return apiFetch<{ member: Member }>('/members', { method: 'POST', body: input });
  },
  updateMemberRole(id: string, role: Role) {
    return apiFetch<{ member: Member }>(`/members/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { role },
    });
  },
  removeMember(id: string) {
    return apiFetch<void>(`/members/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
  listTickets(params: {
    status?: Status;
    priority?: Priority;
    assignee?: string;
    page?: number;
    limit?: number;
  }) {
    const search = new URLSearchParams();
    if (params.status) search.set('status', params.status);
    if (params.priority) search.set('priority', params.priority);
    if (params.assignee) search.set('assignee', params.assignee);
    if (params.page) search.set('page', String(params.page));
    if (params.limit) search.set('limit', String(params.limit));
    const qs = search.toString();
    return apiFetch<{ tickets: Ticket[]; pagination: Pagination }>(`/tickets${qs ? `?${qs}` : ''}`);
  },
  createTicket(input: {
    title: string;
    description: string;
    priority: Priority;
    assigneeId?: string | null;
  }) {
    return apiFetch<{ ticket: Ticket }>('/tickets', { method: 'POST', body: input });
  },
  getTicket(id: string) {
    return apiFetch<{ ticket: Ticket }>(`/tickets/${encodeURIComponent(id)}`);
  },
  updateTicket(
    id: string,
    input: { status?: Status; priority?: Priority; assigneeId?: string | null },
  ) {
    return apiFetch<{ ticket: Ticket }>(`/tickets/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: input,
    });
  },
  listComments(ticketId: string, page = 1, limit = 20) {
    const search = new URLSearchParams({ page: String(page), limit: String(limit) });
    return apiFetch<{ comments: Comment[]; pagination: Pagination }>(
      `/tickets/${encodeURIComponent(ticketId)}/comments?${search.toString()}`,
    );
  },
  createComment(ticketId: string, body: string) {
    return apiFetch<{ comment: Comment }>(`/tickets/${encodeURIComponent(ticketId)}/comments`, {
      method: 'POST',
      body: { body },
    });
  },
};
