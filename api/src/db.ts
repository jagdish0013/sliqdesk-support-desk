import { PrismaPg } from '@prisma/adapter-pg';
import type pg from 'pg';
import { PrismaClient } from './generated/prisma/client.js';

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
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
  throw new Error(`Invalid boolean DB setting: ${raw}`);
}

function parseIntSetting(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`Invalid ${name} value: ${raw}`);
  }
  return parsed;
}

export function buildDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env,
  databaseOverride?: string,
): string {
  if (!databaseOverride && env.DATABASE_URL && env.DATABASE_URL.trim().length > 0) {
    return env.DATABASE_URL.trim();
  }

  const host = env.DB_HOST?.trim() || 'localhost';
  const port = parseIntSetting(env.DB_PORT, 5432, 'DB_PORT');
  const database = databaseOverride?.trim() || env.DB_NAME?.trim() || 'sliqdesk';
  const user = env.DB_USER?.trim() || 'sliqdesk';
  const password = env.DB_PASSWORD ?? '';
  const ssl = parseBoolean(env.DB_SSL, false);

  const auth = `${encodeURIComponent(user)}:${encodeURIComponent(password)}`;
  const url = new URL(`postgresql://${auth}@${host}:${port}/${encodeURIComponent(database)}`);
  if (ssl) {
    url.searchParams.set('sslmode', 'require');
  }
  return url.toString();
}

export function buildPgPoolConfig(
  env: NodeJS.ProcessEnv = process.env,
  connectionStringOverride?: string,
): pg.PoolConfig {
  const max = parseIntSetting(env.DB_POOL_MAX, 10, 'DB_POOL_MAX');
  const min = parseIntSetting(env.DB_POOL_MIN, 2, 'DB_POOL_MIN');
  const connectionTimeoutMillis = parseIntSetting(
    env.DB_POOL_ACQUIRE_MS,
    30_000,
    'DB_POOL_ACQUIRE_MS',
  );
  const idleTimeoutMillis = parseIntSetting(env.DB_POOL_IDLE_MS, 10_000, 'DB_POOL_IDLE_MS');
  const ssl = parseBoolean(env.DB_SSL, false);

  if (connectionStringOverride) {
    return {
      connectionString: connectionStringOverride,
      ssl: ssl ? { rejectUnauthorized: true } : false,
      max,
      min,
      connectionTimeoutMillis,
      idleTimeoutMillis,
    };
  }

  if (env.DATABASE_URL && env.DATABASE_URL.trim().length > 0) {
    return {
      connectionString: env.DATABASE_URL.trim(),
      ssl: ssl ? { rejectUnauthorized: true } : false,
      max,
      min,
      connectionTimeoutMillis,
      idleTimeoutMillis,
    };
  }

  return {
    host: env.DB_HOST?.trim() || 'localhost',
    port: parseIntSetting(env.DB_PORT, 5432, 'DB_PORT'),
    database: env.DB_NAME?.trim() || 'sliqdesk',
    user: env.DB_USER?.trim() || 'sliqdesk',
    password: env.DB_PASSWORD ?? '',
    ssl: ssl ? { rejectUnauthorized: true } : false,
    max,
    min,
    connectionTimeoutMillis,
    idleTimeoutMillis,
  };
}

export function createPrismaClient(connectionStringOverride?: string): PrismaClient {
  const poolConfig = buildPgPoolConfig(process.env, connectionStringOverride);
  const adapter = new PrismaPg(poolConfig);
  return new PrismaClient({ adapter });
}
