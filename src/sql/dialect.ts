export const POSTGRES_DIALECT_RULES = `
## PostgreSQL Dialect Rules

You are generating SQL for PostgreSQL. Follow these rules strictly:

1. **Date/Time Functions**:
   - Use CURRENT_DATE for today's date
   - Use INTERVAL for date arithmetic: CURRENT_DATE - INTERVAL '7 days'
   - Use DATE_TRUNC('week', col) for week boundaries
   - Use EXTRACT(DOW FROM col) for day of week (0=Sunday)
   - Use TO_CHAR(col, 'YYYY-MM-DD') for date formatting

2. **Conditional Aggregation**:
   - Use COUNT(*) FILTER (WHERE condition) instead of SUM(CASE WHEN ... THEN 1 END)
   - Use NULLIF(denominator, 0) to prevent division by zero

3. **String Functions**:
   - Use || for concatenation, not CONCAT()
   - Use ILIKE for case-insensitive matching

4. **Type Casting**:
   - Use ::TYPE syntax for casting (e.g., '2026-01-01'::DATE)
   - Use ROUND(value::NUMERIC, 2) for decimal rounding

5. **GROUP BY**:
   - All non-aggregated columns in SELECT must appear in GROUP BY
   - Use column names, not ordinal positions (GROUP BY col1, col2 — not GROUP BY 1, 2)

6. **Boolean & NULL**:
   - Boolean comparison: use = true / = false, not = 1 / = 0
   - NULL check: use IS NULL / IS NOT NULL, not = NULL

7. **Safety**:
   - Always include a LIMIT clause (default 10000)
   - Always include partition/date filter conditions
   - Only generate SELECT statements
   - Never use INTO OUTFILE or UNION
`.trim();
