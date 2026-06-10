import { writeFile } from 'fs/promises';
import { rawQuery } from '../../sql/executor.js';
import { loadTableCard, loadDimCard } from '../../kb/schema/loader.js';
import { createLogger } from '../../logger.js';

const log = createLogger('ddl-sync');

interface ColumnInfo {
  column_name: string;
  data_type: string;
  is_nullable: string;
  column_default: string | null;
}

interface SchemaDrift {
  table: string;
  type: 'added_column' | 'removed_column' | 'type_changed';
  column: string;
  detail: string;
}

export async function runDdlSync(): Promise<SchemaDrift[]> {
  const drifts: SchemaDrift[] = [];
  const schemas = ['driving', 'parking', 'obstacle', 'common'];

  for (const schema of schemas) {
    const tablesResult = await rawQuery(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = $1`,
      [schema],
    );

    for (const tableRow of tablesResult.rows) {
      const tableName = tableRow.table_name;
      const columnsResult = await rawQuery(
        `SELECT column_name, data_type, is_nullable, column_default
         FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = $2
         ORDER BY ordinal_position`,
        [schema, tableName],
      );

      const dbColumns = new Map(
        (columnsResult.rows as ColumnInfo[]).map((c) => [c.column_name, c.data_type]),
      );

      const domain = schema === 'common' ? 'common' : schema;

      let cardFields: Map<string, string>;
      try {
        const card = domain === 'common'
          ? await loadDimCard(tableName)
          : await loadTableCard(domain, tableName);
        cardFields = new Map(card.fields.map((f) => [f.name, f.type]));
      } catch {
        continue;
      }

      for (const [colName, colType] of dbColumns) {
        if (!cardFields.has(colName)) {
          drifts.push({
            table: `${schema}.${tableName}`,
            type: 'added_column',
            column: colName,
            detail: `Column ${colName} (${colType}) exists in DB but not in KB card`,
          });
        }
      }

      for (const [fieldName] of cardFields) {
        if (!dbColumns.has(fieldName)) {
          drifts.push({
            table: `${schema}.${tableName}`,
            type: 'removed_column',
            column: fieldName,
            detail: `Column ${fieldName} exists in KB card but not in DB`,
          });
        }
      }
    }
  }

  if (drifts.length > 0) {
    await writeFile('data/ddl_drift_report.json', JSON.stringify(drifts, null, 2), 'utf-8');
    log.info('Drifts detected', { count: drifts.length });
    await checkFewShotInvalidation(drifts);
  } else {
    log.info('No drifts detected');
  }

  return drifts;
}

async function checkFewShotInvalidation(drifts: SchemaDrift[]): Promise<void> {
  const removedColumns = drifts
    .filter((d) => d.type === 'removed_column')
    .map((d) => ({ table: d.table.split('.').pop()!, column: d.column }));

  if (removedColumns.length === 0) return;

  try {
    const { getAllFewShot } = await import('../../kb/fewshot/store.js');
    const fewshots = getAllFewShot();
    const invalidated: string[] = [];

    for (const entry of fewshots) {
      const sqlLower = entry.sql.toLowerCase();
      for (const { table, column } of removedColumns) {
        if (sqlLower.includes(table.toLowerCase()) && sqlLower.includes(column.toLowerCase())) {
          invalidated.push(`FewShot "${entry.id}" references removed column ${table}.${column}`);
        }
      }
    }

    if (invalidated.length > 0) {
      log.warn('FewShot invalidation warnings', { count: invalidated.length });
      await writeFile(
        'data/fewshot_invalidation.json',
        JSON.stringify({ warnings: invalidated, timestamp: new Date().toISOString() }, null, 2),
        'utf-8',
      );
    }
  } catch {
    // FewShot KB not loaded
  }
}
