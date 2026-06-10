import { Parser } from 'node-sql-parser';
import { config } from '../config.js';

const parser = new Parser();

const ALLOWED_SCHEMAS = new Set(['driving', 'parking', 'obstacle', 'derived', 'common', 'public']);

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  normalized: string;
}

export function validateSql(sql: string): ValidationResult {
  const errors: string[] = [];

  let ast;
  let dbMode: string = 'PostgresQL';

  try {
    ast = parser.astify(sql, { database: 'PostgresQL' });
  } catch {
    // Fallback: node-sql-parser's PostgresQL mode doesn't handle all syntax (FILTER, some CTEs)
    try {
      ast = parser.astify(sql, { database: 'MySQL' });
      dbMode = 'MySQL';
    } catch (err) {
      errors.push(`SQL parse error: ${err instanceof Error ? err.message : String(err)}`);
      return { valid: false, errors, normalized: sql };
    }
  }

  const statements = Array.isArray(ast) ? ast : [ast];

  if (statements.length > 1) {
    errors.push('Multiple statements are not allowed');
  }

  for (const stmt of statements) {
    if (stmt.type !== 'select') {
      errors.push(`Only SELECT statements are allowed, got: ${stmt.type}`);
      continue;
    }

    checkSelectStatement(stmt, errors, 0);
  }

  const normalized = errors.length === 0
    ? (() => { try { return parser.sqlify(ast, { database: dbMode }); } catch { return sql; } })()
    : sql;

  return { valid: errors.length === 0, errors, normalized };
}

function checkSelectStatement(stmt: any, errors: string[], depth: number): void {
  if (depth > config.limits.maxSubqueryDepth) {
    errors.push(`Subquery depth exceeds limit of ${config.limits.maxSubqueryDepth}`);
    return;
  }

  if (stmt.into?.position) {
    errors.push('INTO clause is not allowed');
  }

  if (stmt.union) {
    errors.push('UNION is not allowed for security');
  }

  const limitVal = stmt.limit?.value?.[0]?.value;
  if (limitVal !== undefined && limitVal > config.limits.maxSqlRows) {
    errors.push(`LIMIT exceeds maximum of ${config.limits.maxSqlRows}`);
  }

  if (stmt.from) {
    for (const fromItem of Array.isArray(stmt.from) ? stmt.from : [stmt.from]) {
      if (fromItem?.expr?.type === 'select') {
        checkSelectStatement(fromItem.expr, errors, depth + 1);
      }
      // Cross-schema validation
      const schema = fromItem?.db ?? fromItem?.schema;
      if (schema && !ALLOWED_SCHEMAS.has(schema.toLowerCase())) {
        errors.push(`Unauthorized schema access: '${schema}'. Allowed: ${[...ALLOWED_SCHEMAS].join(', ')}`);
      }
    }
  }

  if (stmt.where) {
    checkExprForSubqueries(stmt.where, errors, depth);
  }
}

function checkExprForSubqueries(expr: any, errors: string[], depth: number): void {
  if (!expr) return;
  if (expr.type === 'select') {
    checkSelectStatement(expr, errors, depth + 1);
  }
  if (expr.left) checkExprForSubqueries(expr.left, errors, depth);
  if (expr.right) checkExprForSubqueries(expr.right, errors, depth);
  if (expr.args) {
    const args = Array.isArray(expr.args) ? expr.args : [expr.args];
    for (const arg of args) {
      checkExprForSubqueries(arg, errors, depth);
    }
  }
}

export function ensureLimit(sql: string): string {
  const trimmed = sql.trim().replace(/;$/, '');
  if (/\bLIMIT\b/i.test(trimmed)) return trimmed;
  return `${trimmed} LIMIT ${config.limits.maxSqlRows}`;
}
