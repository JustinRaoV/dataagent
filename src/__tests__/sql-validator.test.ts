import { describe, it, expect } from 'vitest';
import { validateSql, ensureLimit } from '../sql/validator.js';

describe('SQL Validator', () => {
  it('should allow valid SELECT queries', () => {
    const result = validateSql("SELECT * FROM driving.drive_daily_summary WHERE stat_date >= '2026-01-01' LIMIT 100");
    if (!result.valid) console.log('Validation errors:', result.errors);
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it('should block DELETE statements', () => {
    const result = validateSql('DELETE FROM driving.drive_daily_summary');
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('SELECT'))).toBe(true);
  });

  it('should block DROP TABLE', () => {
    const result = validateSql('DROP TABLE driving.drive_daily_summary');
    expect(result.valid).toBe(false);
  });

  it('should block INSERT statements', () => {
    const result = validateSql("INSERT INTO driving.drive_daily_summary VALUES ('VH001', '2026-01-01')");
    expect(result.valid).toBe(false);
  });

  it('should block multiple statements', () => {
    const result = validateSql("SELECT 1; SELECT 2");
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes('Multiple'))).toBe(true);
  });

  it('should block INTO clause', () => {
    const result = validateSql("SELECT * INTO OUTFILE '/tmp/data' FROM driving.drive_daily_summary");
    expect(result.valid).toBe(false);
  });

  it('should handle parse errors gracefully', () => {
    const result = validateSql('NOT VALID SQL AT ALL %%%');
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });
});

describe('ensureLimit', () => {
  it('should add LIMIT when missing', () => {
    const result = ensureLimit('SELECT * FROM test');
    expect(result).toContain('LIMIT');
  });

  it('should not add LIMIT when already present', () => {
    const sql = 'SELECT * FROM test LIMIT 50';
    const result = ensureLimit(sql);
    expect(result).toBe('SELECT * FROM test LIMIT 50');
  });

  it('should strip trailing semicolon', () => {
    const result = ensureLimit('SELECT * FROM test;');
    expect(result).not.toContain(';');
    expect(result).toContain('LIMIT');
  });
});
