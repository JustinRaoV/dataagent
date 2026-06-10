import { describe, it, expect } from 'vitest';
import { Parser } from 'node-sql-parser';

const parser = new Parser();

function extractColumnsFromAst(sql: string): string[] {
  let ast;
  try {
    ast = parser.astify(sql, { database: 'PostgresQL' });
  } catch {
    try { ast = parser.astify(sql, { database: 'MySQL' }); } catch { return []; }
  }
  const columns = new Set<string>();
  const stmts = Array.isArray(ast) ? ast : [ast];
  for (const stmt of stmts) walkAstColumns(stmt, columns);
  return [...columns];
}

function walkAstColumns(node: any, columns: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'column_ref') {
    const col = node.column;
    if (typeof col === 'string') columns.add(col);
    else if (col?.expr?.value && typeof col.expr.value === 'string') columns.add(col.expr.value);
    return;
  }
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const item of value) walkAstColumns(item, columns);
    } else if (typeof value === 'object' && value !== null) {
      walkAstColumns(value, columns);
    }
  }
}

describe('AST column extraction', () => {
  it('extracts SELECT columns', () => {
    const cols = extractColumnsFromAst('SELECT model_name, COUNT(*) FROM events GROUP BY model_name');
    expect(cols).toContain('model_name');
  });

  it('extracts WHERE columns', () => {
    const cols = extractColumnsFromAst("SELECT * FROM t WHERE event_type = 'HARD_BRAKE' AND stat_date >= '2026-01-01'");
    expect(cols).toContain('event_type');
    expect(cols).toContain('stat_date');
  });

  it('extracts JOIN columns', () => {
    const cols = extractColumnsFromAst('SELECT a.id FROM t1 a JOIN t2 b ON a.vehicle_id = b.vehicle_id');
    expect(cols).toContain('id');
    expect(cols).toContain('vehicle_id');
  });

  it('handles unparseable SQL gracefully', () => {
    const cols = extractColumnsFromAst('NOT VALID SQL %%%');
    expect(cols).toEqual([]);
  });

  it('extracts aggregation arguments', () => {
    const cols = extractColumnsFromAst('SELECT SUM(total_mileage_km) FROM daily');
    expect(cols).toContain('total_mileage_km');
  });
});
