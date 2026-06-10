import { readFile } from 'fs/promises';
import pg from 'pg';
import { config } from '../config.js';

const { Client } = pg;

async function seed() {
  const client = new Client({
    host: config.pg.host,
    port: config.pg.port,
    database: config.pg.database,
    user: config.pg.user,
    password: config.pg.password,
  });

  try {
    await client.connect();
    console.log('[Seed] Connected to PostgreSQL');

    const sql = await readFile('data/sql/seed.sql', 'utf-8');
    await client.query(sql);

    console.log('[Seed] Database seeded successfully');

    // Verify
    const tables = await client.query(`
      SELECT table_schema, table_name
      FROM information_schema.tables
      WHERE table_schema IN ('driving', 'parking', 'obstacle', 'common', 'derived')
      ORDER BY table_schema, table_name
    `);

    console.log('\n[Seed] Created tables:');
    for (const row of tables.rows) {
      const countRes = await client.query(`SELECT COUNT(*) FROM ${row.table_schema}.${row.table_name}`);
      console.log(`  ${row.table_schema}.${row.table_name}: ${countRes.rows[0].count} rows`);
    }
  } catch (err) {
    console.error('[Seed] Error:', err instanceof Error ? err.message : err);
    process.exit(1);
  } finally {
    await client.end();
  }
}

seed();
