import path from 'node:path';
import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

dotenv.config({
  path: [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../.env')],
  quiet: true,
});

function resolvePrismaDatabaseUrl(): string {
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0) {
    return process.env.DATABASE_URL.trim();
  }

  const host = process.env.DB_HOST?.trim() || '';
  const dbName = process.env.DB_NAME?.trim() || '';
  const user = process.env.DB_USER?.trim() || '';
  const password = process.env.DB_PASSWORD ?? '';
  const port = process.env.DB_PORT?.trim() || '5432';
  const ssl = (process.env.DB_SSL ?? '').trim().toLowerCase() === 'true';

  if (!host || !dbName || !user) {
    return '';
  }

  const url = new URL(
    `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${encodeURIComponent(dbName)}`,
  );
  if (ssl) {
    url.searchParams.set('sslmode', 'require');
  }
  return url.toString();
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'node dist/seed.js',
  },
  datasource: {
    url: resolvePrismaDatabaseUrl(),
  },
});
