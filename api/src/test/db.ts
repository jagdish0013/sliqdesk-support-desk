import { execSync } from 'node:child_process';
import pg from 'pg';
import { buildDatabaseUrl, createPrismaClient } from '../db.js';
import { loadEnvFiles } from '../env.js';
import type { PrismaClient } from '../generated/prisma/client.js';

export function resolveSafeTestDatabaseUrl(): string {
  loadEnvFiles();

  const devDbName = process.env.DB_NAME?.trim() || 'sliqdesk';
  const testDbName = process.env.DB_TEST_NAME?.trim() || 'sliqdesk_test';
  const urlString =
    process.env.TEST_DATABASE_URL?.trim() || buildDatabaseUrl(process.env, testDbName);
  const parsed = new URL(urlString);
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));

  if (!dbName || dbName === devDbName || dbName === 'sliqdesk' || !dbName.endsWith('_test')) {
    throw new Error(
      `Refusing to run tests against database "${dbName}". DB_TEST_NAME / TEST_DATABASE_URL must point to a dedicated database ending in "_test".`,
    );
  }

  return urlString;
}

export async function ensureTestDatabaseExists(testDatabaseUrl: string): Promise<void> {
  const parsed = new URL(testDatabaseUrl);
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  const adminUrl = new URL(testDatabaseUrl);
  adminUrl.pathname = '/postgres';

  const ssl = (process.env.DB_SSL ?? '').trim().toLowerCase() === 'true';
  const client = new pg.Client({
    connectionString: adminUrl.toString(),
    ssl: ssl ? { rejectUnauthorized: true } : false,
  });
  await client.connect();
  try {
    const result = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (result.rowCount === 0) {
      const safeIdent = `"${dbName.replaceAll('"', '""')}"`;
      await client.query(`CREATE DATABASE ${safeIdent}`);
    }
  } finally {
    await client.end();
  }
}

export async function setupTestDatabase(): Promise<PrismaClient> {
  const testDatabaseUrl = resolveSafeTestDatabaseUrl();
  await ensureTestDatabaseExists(testDatabaseUrl);

  execSync('npx prisma migrate deploy', {
    env: { ...process.env, DATABASE_URL: testDatabaseUrl },
    stdio: 'pipe',
  });

  return createPrismaClient(testDatabaseUrl);
}

export async function resetTestDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "comments", "tickets", "sessions", "users", "organizations" RESTART IDENTITY CASCADE',
  );
}
