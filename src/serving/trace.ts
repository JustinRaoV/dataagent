import { AsyncLocalStorage } from 'async_hooks';

export interface TraceStep {
  node: string;
  timestamp: number;
  durationMs?: number;
  detail: Record<string, unknown>;
}

export interface QueryTrace {
  queryId: string;
  startedAt: number;
  steps: TraceStep[];
  totalDurationMs?: number;
}

const traceStorage = new AsyncLocalStorage<QueryTrace>();

export function startTrace(queryId: string): void {
  const trace: QueryTrace = {
    queryId,
    startedAt: Date.now(),
    steps: [],
  };
  traceStorage.enterWith(trace);
}

type StepListener = (step: TraceStep) => void;

const listenerStorage = new AsyncLocalStorage<StepListener>();

export function setStepListener(listener: StepListener): void {
  listenerStorage.enterWith(listener);
}

export function addTraceStep(node: string, detail: Record<string, unknown>): void {
  const trace = traceStorage.getStore();
  if (!trace) return;
  const step: TraceStep = { node, timestamp: Date.now(), detail };
  trace.steps.push(step);

  const listener = listenerStorage.getStore();
  if (listener) listener(step);
}

export function finishTrace(): QueryTrace | null {
  const trace = traceStorage.getStore();
  if (!trace) return null;

  trace.totalDurationMs = Date.now() - trace.startedAt;

  for (let i = 0; i < trace.steps.length; i++) {
    const next = trace.steps[i + 1];
    if (next) {
      trace.steps[i].durationMs = next.timestamp - trace.steps[i].timestamp;
    } else {
      trace.steps[i].durationMs = Date.now() - trace.steps[i].timestamp;
    }
  }

  return trace;
}

export function formatTrace(trace: QueryTrace): string {
  const lines: string[] = [];
  lines.push(`Trace ${trace.queryId} (${trace.totalDurationMs}ms total)`);

  for (const step of trace.steps) {
    const duration = step.durationMs ? `${step.durationMs}ms` : '';
    const detailStr = Object.entries(step.detail)
      .filter(([_, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => {
        if (Array.isArray(v)) return `${k}=[${v.length}]`;
        if (typeof v === 'string' && v.length > 60) return `${k}="${v.slice(0, 57)}..."`;
        return `${k}=${JSON.stringify(v)}`;
      })
      .join(', ');

    lines.push(`  → ${step.node} ${duration ? `(${duration})` : ''} ${detailStr}`);
  }

  return lines.join('\n');
}
