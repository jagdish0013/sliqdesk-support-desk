import type { PrismaClient } from '../generated/prisma/client.js';
import type { RealtimeHub } from '../realtime.js';

export interface OverdueTicketRow {
  id: string;
  organizationId: string;
}

export async function flagOverdueTickets(
  prisma: PrismaClient,
  now: Date = new Date(),
): Promise<OverdueTicketRow[]> {
  return prisma.$queryRaw<OverdueTicketRow[]>`
    UPDATE "tickets"
    SET "overdueAt" = ${now}, "updatedAt" = ${now}
    WHERE "priority" IN ('high', 'urgent')
      AND "status" IN ('open', 'in_progress')
      AND "slaDueAt" IS NOT NULL
      AND "slaDueAt" <= ${now}
      AND "firstResponseAt" IS NULL
      AND "overdueAt" IS NULL
    RETURNING "id", "organizationId"
  `;
}

export interface SlaChecker {
  runOnce: () => Promise<OverdueTicketRow[]>;
  start: () => void;
  stop: () => Promise<void>;
}

export function createSlaChecker(
  prisma: PrismaClient,
  realtime: RealtimeHub,
  intervalSeconds: number,
): SlaChecker {
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  let inFlight: Promise<OverdueTicketRow[]> | null = null;

  async function executeCheck(): Promise<OverdueTicketRow[]> {
    const overdueTickets = await flagOverdueTickets(prisma, new Date());
    for (const ticket of overdueTickets) {
      realtime.emitTicketOverdue(ticket.organizationId, ticket.id);
    }
    return overdueTickets;
  }

  function runOnce(): Promise<OverdueTicketRow[]> {
    if (inFlight) {
      return inFlight;
    }
    const promise = executeCheck().finally(() => {
      inFlight = null;
    });
    inFlight = promise;
    return promise;
  }

  function triggerSafe(): void {
    if (stopped || inFlight) {
      return;
    }
    void runOnce().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`SLA check failed: ${msg}`);
    });
  }

  return {
    runOnce,
    start() {
      if (timer || stopped) {
        return;
      }
      // Run immediately on startup so tickets that became due while stopped are flagged.
      triggerSafe();
      timer = setInterval(triggerSafe, intervalSeconds * 1000);
      timer.unref();
    },
    async stop() {
      stopped = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      if (inFlight) {
        await inFlight.catch(() => undefined);
      }
    },
  };
}
