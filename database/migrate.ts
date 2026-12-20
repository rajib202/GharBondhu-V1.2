import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import mysql from 'mysql2/promise';
import path from 'path';
import { fileURLToPath } from 'url';
import { HAS_MYSQL_ENV, MYSQL_CONFIG } from '../server/config.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type MigrateMode = 'apply' | 'status' | 'dry-run';

function parseArgs(argv: string[]): MigrateMode {
  if (argv.includes('--status')) return 'status';
  if (argv.includes('--dry-run')) return 'dry-run';
  return 'apply';
}

function sha256(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function listMigrationFiles(migrationsDir: string): string[] {
  return fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d{3}_.*\.sql$/.test(f))
    .sort();
}

async function runMigrations() {
  const mode = parseArgs(process.argv.slice(2));

  if (!HAS_MYSQL_ENV) {
    console.error(
      '[Migrate] Missing MySQL environment variables. Set MYSQL_HOST, MYSQL_PORT, MYSQL_DATABASE, MYSQL_USER, and MYSQL_PASSWORD in .env first.'
    );
    process.exit(1);
  }

  const migrationsDir = path.join(__dirname, 'migrations');
  const files = listMigrationFiles(migrationsDir);

  const connection = await mysql.createConnection({
    host: MYSQL_CONFIG.host,
    port: MYSQL_CONFIG.port,
    user: MYSQL_CONFIG.user,
    password: MYSQL_CONFIG.password,
    database: MYSQL_CONFIG.database,
    multipleStatements: true,
    charset: 'utf8mb4',
    timezone: 'Z',
    ...(MYSQL_CONFIG.ssl ? { ssl: { rejectUnauthorized: true } } : {}),
  });

  try {
    const [[verRow]] = await connection.query<mysql.RowDataPacket[]>(
      'SELECT VERSION() AS mysql_version, @@sql_mode AS sql_mode'
    );
    console.log(
      `[Migrate] Connected to "${MYSQL_CONFIG.database}" (server=${verRow?.mysql_version || 'unknown'}, mode=${mode})`
    );

    const [tblRows] = await connection.query<mysql.RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM information_schema.tables
       WHERE table_schema = DATABASE() AND table_name = 'schema_migrations'`
    );
    const hasMigrationsTable = Number(tblRows[0]?.cnt || 0) > 0;

    if (mode === 'status' || mode === 'dry-run') {
      const appliedMap = new Map<string, { appliedAt: string; checksum: string | null }>();
      if (hasMigrationsTable) {
        const [hasChecksumCol] = await connection.query<mysql.RowDataPacket[]>(
          `SELECT COUNT(*) AS cnt FROM information_schema.columns
           WHERE table_schema = DATABASE() AND table_name = 'schema_migrations' AND column_name = 'checksum'`
        );
        const selectSql =
          Number(hasChecksumCol[0]?.cnt || 0) > 0
            ? 'SELECT filename, applied_at, checksum FROM schema_migrations ORDER BY filename ASC'
            : 'SELECT filename, applied_at, NULL AS checksum FROM schema_migrations ORDER BY filename ASC';
        const [rows] = await connection.query<mysql.RowDataPacket[]>(selectSql);
        for (const r of rows) {
          appliedMap.set(String(r.filename), {
            appliedAt: r.applied_at ? new Date(r.applied_at).toISOString() : '',
            checksum: r.checksum ? String(r.checksum) : null,
          });
        }
      }

      let pendingCount = 0;
      let mismatchCount = 0;
      for (const file of files) {
        const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8').trim();
        const fileHash = sha256(sql);
        const record = appliedMap.get(file);
        if (!record) {
          pendingCount += 1;
          console.log(`  [PENDING] ${file}`);
        } else if (record.checksum && record.checksum !== fileHash) {
          mismatchCount += 1;
          console.warn(
            `  [DRIFT!]  ${file} (applied=${record.appliedAt}, stored=${record.checksum.slice(0, 12)}, disk=${fileHash.slice(0, 12)})`
          );
        } else {
          console.log(
            `  [APPLIED] ${file} (applied=${record.appliedAt}${record.checksum ? `, sha256=${record.checksum.slice(0, 12)}` : ', legacy-no-checksum'})`
          );
        }
      }
      console.log(
        `[Migrate] Summary: ${files.length - pendingCount}/${files.length} applied, ${pendingCount} pending, ${mismatchCount} checksum drift.`
      );
      if (mismatchCount > 0) {
        process.exitCode = 1;
      }
      return;
    }

    await connection.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        filename VARCHAR(180) NOT NULL UNIQUE,
        checksum VARCHAR(64) NULL,
        applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    const [checksumCol] = await connection.query<mysql.RowDataPacket[]>(
      `SELECT COUNT(*) AS cnt FROM information_schema.columns
       WHERE table_schema = DATABASE() AND table_name = 'schema_migrations' AND column_name = 'checksum'`
    );
    if (Number(checksumCol[0]?.cnt || 0) === 0) {
      await connection.query(
        'ALTER TABLE schema_migrations ADD COLUMN checksum VARCHAR(64) NULL AFTER filename'
      );
    }

    const [appliedRows] = await connection.query<mysql.RowDataPacket[]>(
      'SELECT filename, checksum FROM schema_migrations'
    );
    const applied = new Map<string, string | null>(
      appliedRows.map((r) => [String(r.filename), r.checksum ? String(r.checksum) : null])
    );

    let count = 0;
    for (const file of files) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8').trim();
      if (!sql) continue;
      const fileHash = sha256(sql);

      if (applied.has(file)) {
        const storedHash = applied.get(file);
        if (!storedHash) {
          await connection.query('UPDATE schema_migrations SET checksum = ? WHERE filename = ?', [
            fileHash,
            file,
          ]);
        } else if (storedHash !== fileHash) {
          console.warn(
            `[Migrate] WARNING: Checksum mismatch for already-applied migration ${file}. Skipping re-execution to protect existing data.`
          );
        }
        console.log(`[Migrate] Already applied: ${file}`);
        continue;
      }

      console.log(`[Migrate] Applying: ${file}...`);
      try {
        await connection.query(sql);
        await connection.query(
          'INSERT INTO schema_migrations (filename, checksum) VALUES (?, ?)',
          [file, fileHash]
        );
      } catch (migrationErr) {
        console.error(
          `[Migrate] Failed while applying "${file}". Inspect the database state and restore from your pre-migration backup before retrying.`
        );
        throw migrationErr;
      }
      count += 1;
      console.log(`[Migrate] Applied: ${file}`);
    }

    console.log(
      count === 0
        ? '[Migrate] Database is already up to date.'
        : `[Migrate] Completed ${count} migration(s).`
    );
  } finally {
    await connection.end();
  }
}

runMigrations().catch((err) => {
  console.error('[Migrate] Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
