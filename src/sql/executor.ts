import pg from 'pg';
import { config } from '../config.js';

const { Pool } = pg;

let pool: pg.Pool | null = null;

function getPool(): pg.Pool {
  if (!pool) {
    pool = new Pool({
      host: config.pg.host,
      port: config.pg.port,
      database: config.pg.database,
      user: config.pg.user,
      password: config.pg.password,
      max: 10,
      idleTimeoutMillis: 30000,
    });
  }
  return pool;
}

export interface SqlExecutionResult {
  rows: Record<string, unknown>[];
  rowCount: number;
  fields: string[];
  executionTimeMs: number;
  error: string | null;
}

const MODE_TIMEOUTS: Record<string, number> = {
  simple: 10_000,
  medium: 30_000,
  expert: 60_000,
};

export async function executeSql(sql: string, mode?: string): Promise<SqlExecutionResult> {
  const timeoutMs = MODE_TIMEOUTS[mode ?? 'medium'] ?? 30_000;
  const start = Date.now();
  const client = await getPool().connect();
  try {
    await client.query(`SET statement_timeout = ${timeoutMs}`);
    const result = await client.query(sql);
    return {
      rows: result.rows,
      rowCount: result.rowCount ?? 0,
      fields: result.fields.map((f) => f.name),
      executionTimeMs: Date.now() - start,
      error: null,
    };
  } catch (err) {
    return {
      rows: [],
      rowCount: 0,
      fields: [],
      executionTimeMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    client.release();
  }
}

export interface ExplainResult {
  valid: boolean;
  plan: string;
  estimatedRows: number;
  estimatedCost: number;
  error: string | null;
}

export async function explainSql(sql: string): Promise<ExplainResult> {
  try {
    const result = await getPool().query(`EXPLAIN (FORMAT JSON) ${sql}`);
    const plan = result.rows[0]?.['QUERY PLAN']?.[0] ?? {};
    return {
      valid: true,
      plan: JSON.stringify(plan, null, 2),
      estimatedRows: plan?.Plan?.['Plan Rows'] ?? 0,
      estimatedCost: plan?.Plan?.['Total Cost'] ?? 0,
      error: null,
    };
  } catch (err) {
    return {
      valid: false,
      plan: '',
      estimatedRows: 0,
      estimatedCost: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function rawQuery(sql: string, params?: unknown[]): Promise<pg.QueryResult> {
  return getPool().query(sql, params);
}

export async function testConnection(): Promise<boolean> {
  try {
    await getPool().query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
