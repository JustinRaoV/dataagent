type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

let minLevel: LogLevel = 'info';

export function setLogLevel(level: LogLevel): void {
  minLevel = level;
}

function shouldLog(level: LogLevel): boolean {
  return LEVEL_PRIORITY[level] >= LEVEL_PRIORITY[minLevel];
}

function emit(level: LogLevel, component: string, message: string, data?: Record<string, unknown>): void {
  if (!shouldLog(level)) return;

  const entry = {
    ts: new Date().toISOString(),
    level,
    component,
    msg: message,
    ...data,
  };

  const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  fn(JSON.stringify(entry));
}

export function createLogger(component: string) {
  return {
    debug: (msg: string, data?: Record<string, unknown>) => emit('debug', component, msg, data),
    info: (msg: string, data?: Record<string, unknown>) => emit('info', component, msg, data),
    warn: (msg: string, data?: Record<string, unknown>) => emit('warn', component, msg, data),
    error: (msg: string, data?: Record<string, unknown>) => emit('error', component, msg, data),
  };
}
