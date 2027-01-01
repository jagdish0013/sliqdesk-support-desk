export type Role = 'ADMIN' | 'AGENT' | 'VIEWER';
export type Status = 'open' | 'in_progress' | 'resolved' | 'closed';
export type Priority = 'low' | 'medium' | 'high' | 'urgent';

export interface UserSummary {
  id: string;
  name: string;
  role: Role;
}

export interface AuthUser extends UserSummary {
  email: string;
}

export interface Organization {
  id: string;
  name: string;
}

export interface AuthResponse {
  user: AuthUser;
  organization: Organization;
}

export interface Member {
  id: string;
  name: string;
  role: Role;
  email?: string;
}

export interface Ticket {
  id: string;
  organizationId: string;
  title: string;
  description: string;
  status: Status;
  priority: Priority;
  assigneeId: string | null;
  createdById: string;
  slaDueAt: string | null;
  firstResponseAt: string | null;
  overdueAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: UserSummary;
  assignee: UserSummary | null;
  _count: {
    comments: number;
  };
}

export interface Comment {
  id: string;
  organizationId: string;
  ticketId: string;
  authorId: string;
  body: string;
  createdAt: string;
  updatedAt: string;
  author: UserSummary;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiErrorBody {
  error?: {
    code?: string;
    message?: string;
    details?: {
      fieldErrors?: Record<string, string[] | undefined>;
      formErrors?: string[];
    };
  };
}
