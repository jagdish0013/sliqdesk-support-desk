import http from 'node:http';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPrismaClient } from './db.js';
import { loadEnvFiles } from './env.js';
import { createRealtimeServer } from './realtime.js';
import { createSlaChecker } from './sla/checker.js';

loadEnvFiles();
const config = loadConfig();
const prisma = createPrismaClient();

const httpServer = http.createServer();
const realtime = createRealtimeServer(httpServer, prisma, config);
const app = createApp({ prisma, config, realtime });
httpServer.on('request', app);

const slaChecker = createSlaChecker(prisma, realtime, config.slaCheckSeconds);

httpServer.listen(config.port, '0.0.0.0', () => {
  console.log(`SliqDesk API listening on http://0.0.0.0:${config.port}`);
  slaChecker.start();
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down gracefully...`);

  void (async () => {
    try {
      await slaChecker.stop();
      await realtime.close();
    } catch (error) {
      console.error('Error during server shutdown:', error);
    } finally {
      await prisma.$disconnect();
      process.exit(0);
    }
  })();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
