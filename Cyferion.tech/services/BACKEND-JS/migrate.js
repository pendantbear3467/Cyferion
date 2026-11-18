import crypto from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { readConfig } from './config.js';

export async function applyMigrations(pool, directory = new URL('./migrations/', import.meta.url)) {
  const files = (await readdir(directory)).filter((name) => /^\d+_[\w-]+\.sql$/.test(name)).sort();
  const client = await pool.connect();
  try {
    await client.query('begin');
    // The transaction-scoped lock serializes simultaneous startup/migration jobs.
    await client.query('select pg_advisory_xact_lock(771639042)');
    await client.query(`create table if not exists schema_migrations (
      version text primary key, checksum text not null, applied_at timestamptz not null default now()
    )`);
    const applied = await client.query('select version, checksum from schema_migrations');
    const checksums = new Map(applied.rows.map((row) => [row.version, row.checksum]));
    for (const version of files) {
      const sql = await readFile(new URL(version, directory), 'utf8');
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      if (checksums.has(version)) {
        if (checksums.get(version) !== checksum) throw new Error(`Applied migration was modified: ${version}`);
        continue;
      }
      await client.query(sql);
      await client.query('insert into schema_migrations (version, checksum) values ($1, $2)', [version, checksum]);
    }
    await client.query('commit');
    return files.length;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = readConfig();
  const pool = new pg.Pool({ ...config.database, connectionTimeoutMillis: 5000 });
  applyMigrations(pool).then(() => process.stdout.write('Database migrations complete\n'))
    .catch(() => { process.stderr.write('Database migration failed; check database availability and migration history\n'); process.exitCode = 1; })
    .finally(() => pool.end());
}
