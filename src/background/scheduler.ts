import cron from 'node-cron';
import { createLogger } from '../logger.js';

const log = createLogger('scheduler');

interface TaskDef {
  name: string;
  schedule: string;
  handler: () => Promise<unknown>;
  running: boolean;
}

const tasks: TaskDef[] = [];
const scheduledJobs: cron.ScheduledTask[] = [];

export function registerTask(name: string, schedule: string, handler: () => Promise<unknown>): void {
  tasks.push({ name, schedule, handler, running: false });
}

import { config } from '../config.js';

const RETRY_DELAY_MS = config.limits.taskRetryDelayMs;

export function startScheduler(): void {
  for (const task of tasks) {
    const job = cron.schedule(task.schedule, async () => {
      if (task.running) {
        log.debug(`Skipping ${task.name} — still running`);
        return;
      }

      task.running = true;
      log.info(`Starting task`, { task: task.name });
      const start = Date.now();

      try {
        await task.handler();
        log.info(`Task completed`, { task: task.name, durationMs: Date.now() - start });
      } catch (err) {
        log.error(`Task failed, retrying in ${RETRY_DELAY_MS / 1000}s`, {
          task: task.name,
          error: err instanceof Error ? err.message : String(err),
        });
        // Single retry after delay
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        try {
          await task.handler();
          log.info(`Task succeeded on retry`, { task: task.name, durationMs: Date.now() - start });
        } catch (retryErr) {
          log.error(`Task failed after retry`, {
            task: task.name,
            error: retryErr instanceof Error ? retryErr.message : String(retryErr),
          });
        }
      } finally {
        task.running = false;
      }
    });

    scheduledJobs.push(job);
  }

  log.info(`Scheduler started`, { taskCount: tasks.length });
}

export function stopScheduler(): void {
  for (const job of scheduledJobs) {
    job.stop();
  }
  scheduledJobs.length = 0;
  log.info('Scheduler stopped');
}

export function getTaskStatus(): { name: string; schedule: string; running: boolean }[] {
  return tasks.map((t) => ({ name: t.name, schedule: t.schedule, running: t.running }));
}
