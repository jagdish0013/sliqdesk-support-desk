import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPrismaClient } from './db.js';
import { loadEnvFiles } from './env.js';

loadEnvFiles();
const config = loadConfig();
const prisma = createPrismaClient();
const app = createApp({ prisma, config });

const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(`SliqDesk API listening on http://0.0.0.0:${config.port}`);
});

function shutdown(signal: string): void {
  console.log(`Received ${signal}, shutting down gracefully...`);
  server.close((error) => {
    void prisma.$disconnect().finally(() => {
      if (error) {
        console.error('Error during server shutdown:', error);
        process.exit(1);
      }
      process.exit(0);
    });
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
