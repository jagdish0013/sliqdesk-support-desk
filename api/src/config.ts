export interface AppConfig {
  port: number;
  nodeEnv: string;
  allowedOrigins: Set<string>;
  cookieSecure: boolean;
  sessionTtlMs: number;
  sessionCookieName: string;
  bcryptRounds: number;
  slaMinutes: number;
  slaCheckSeconds: number;
}

export const DEFAULT_SESSION_COOKIE_NAME = 'sliqdesk_session';
const DEFAULT_WEB_ORIGIN = 'http://localhost:5173';
const DEFAULT_SESSION_TTL_HOURS = 168; // 7 days
const DEFAULT_BCRYPT_ROUNDS = 12;
const DEFAULT_SLA_MINUTES = 2;
const DEFAULT_SLA_CHECK_SECONDS = 10;

function normalizeOrigin(raw: string): string {
  const url = new URL(raw.trim());
  return url.origin;
}

function parseAllowedOrigins(rawOriginEnv: string | undefined): Set<string> {
  const raw = rawOriginEnv && rawOriginEnv.trim().length > 0 ? rawOriginEnv : DEFAULT_WEB_ORIGIN;
  const origins = new Set<string>();
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (trimmed.length > 0) {
      origins.add(normalizeOrigin(trimmed));
    }
  }
  return origins;
}

function parseBooleanEnv(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') {
    return true;
  }
  if (normalized === 'false' || normalized === '0') {
    return false;
  }
  throw new Error(`Invalid boolean environment value: ${raw}`);
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`Invalid ${name} value: ${raw}`);
  }
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const rawPort = env.PORT ?? '3000';
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT value: ${rawPort}`);
  }

  const nodeEnv = env.NODE_ENV ?? 'development';
  const cookieSecure = parseBooleanEnv(env.COOKIE_SECURE, nodeEnv === 'production');
  const sessionTtlHours = parsePositiveInt(
    env.SESSION_TTL_HOURS,
    DEFAULT_SESSION_TTL_HOURS,
    'SESSION_TTL_HOURS',
  );
  const slaMinutes = parsePositiveInt(env.SLA_MINUTES, DEFAULT_SLA_MINUTES, 'SLA_MINUTES');
  const slaCheckSeconds = parsePositiveInt(
    env.SLA_CHECK_SECONDS,
    DEFAULT_SLA_CHECK_SECONDS,
    'SLA_CHECK_SECONDS',
  );

  return {
    port,
    nodeEnv,
    allowedOrigins: parseAllowedOrigins(env.WEB_ORIGIN),
    cookieSecure,
    sessionTtlMs: sessionTtlHours * 60 * 60 * 1000,
    sessionCookieName: DEFAULT_SESSION_COOKIE_NAME,
    bcryptRounds: DEFAULT_BCRYPT_ROUNDS,
    slaMinutes,
    slaCheckSeconds,
  };
}
