import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');

export async function openDatabase({ databaseUrl, localPath }) {
  const pool = databaseUrl
    ? new pg.Pool({ connectionString: databaseUrl, options: '-c search_path=floodsense,pg_catalog' })
    : null;
  const local = pool ? null : new PGlite(localPath);
  if (local) await local.waitReady;

  async function transaction(work) {
    if (local) return local.transaction(work);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(1404000837)');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  try {
    await transaction(tx => local ? tx.exec(schema) : tx.query(schema));
    if (local) await local.exec('SET search_path TO floodsense, pg_catalog');
  } catch (error) {
    await (local ? local.close() : pool.end());
    throw error;
  }
  return {
    query: (sql, args) => (local ?? pool).query(sql, args),
    transaction,
    close: () => local ? local.close() : pool.end(),
  };
}

export async function one(db, sql, args) {
  return (await db.query(sql, args)).rows[0];
}
