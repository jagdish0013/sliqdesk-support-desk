import path from 'node:path';
import dotenv from 'dotenv';

let loaded = false;

export function loadEnvFiles(): void {
  if (loaded) {
    return;
  }
  loaded = true;
  // Never override variables already present in process.env (e.g., Docker Compose).
  dotenv.config({
    path: [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../.env')],
    quiet: true,
  });
}
