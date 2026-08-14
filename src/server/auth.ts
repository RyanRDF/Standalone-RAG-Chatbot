import { NextResponse, type NextRequest } from 'next/server';
import { auth, type TeamRole } from '@/server/better-auth';

export interface AdminSession {
  user: {
    id: string;
    name: string;
    email: string;
    role: TeamRole;
    mustChangePassword: boolean;
  };
  session: {
    id: string;
    expiresAt: Date;
  };
}

const PERMISSIONS = {
  view: ['owner', 'admin', 'editor', 'viewer'],
  edit: ['owner', 'admin', 'editor'],
  publish: ['owner', 'admin'],
  team: ['owner', 'admin'],
  providers: ['owner'],
  destructive: ['owner'],
} as const satisfies Record<string, readonly TeamRole[]>;

export type Permission = keyof typeof PERMISSIONS;

export async function getAdminSession(request: NextRequest): Promise<AdminSession | null> {
  const value = await auth.api.getSession({ headers: request.headers });
  if (!value) return null;
  const rawUser = value.user as typeof value.user & { role?: string; mustChangePassword?: boolean };
  const role = isTeamRole(rawUser.role) ? rawUser.role : 'viewer';
  return {
    user: {
      id: rawUser.id,
      name: rawUser.name,
      email: rawUser.email,
      role,
      mustChangePassword: rawUser.mustChangePassword ?? true,
    },
    session: {
      id: value.session.id,
      expiresAt: value.session.expiresAt,
    },
  };
}

export async function requirePermission(
  request: NextRequest,
  permission: Permission
): Promise<{ session: AdminSession; denied: null } | { session: null; denied: NextResponse }> {
  if (!isSafeMethod(request.method) && !hasValidMutationOrigin(request)) {
    return {
      session: null,
      denied: NextResponse.json({ error: 'Cross-site dashboard mutation was rejected.' }, { status: 403 }),
    };
  }
  const session = await getAdminSession(request);
  if (!session) {
    return {
      session: null,
      denied: NextResponse.json({ error: 'Unauthorized. Sign in to the dashboard first.' }, { status: 401 }),
    };
  }
  if (session.user.mustChangePassword && request.nextUrl.pathname !== '/api/admin/profile/password-changed') {
    return {
      session: null,
      denied: NextResponse.json({ error: 'Password change required.', code: 'PASSWORD_CHANGE_REQUIRED' }, { status: 403 }),
    };
  }
  if (!(PERMISSIONS[permission] as readonly TeamRole[]).includes(session.user.role)) {
    return {
      session: null,
      denied: NextResponse.json({ error: 'You do not have permission for this action.' }, { status: 403 }),
    };
  }
  return { session, denied: null };
}

function isSafeMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
}

function hasValidMutationOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  const configured = process.env.BETTER_AUTH_URL?.trim() || process.env.APP_BASE_URL?.trim();
  const expected = configured ? new URL(configured).origin : request.nextUrl.origin;
  if (origin) return origin === expected;
  return request.headers.get('sec-fetch-site') === 'same-origin';
}

export async function requireAdmin(request: NextRequest): Promise<NextResponse | null> {
  const result = await requirePermission(request, request.method === 'GET' ? 'view' : 'edit');
  return result.denied;
}

function isTeamRole(value: unknown): value is TeamRole {
  return value === 'owner' || value === 'admin' || value === 'editor' || value === 'viewer';
}
