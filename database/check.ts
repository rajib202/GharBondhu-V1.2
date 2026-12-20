import 'dotenv/config';
import mysql from 'mysql2/promise';
import { HAS_MYSQL_ENV, MYSQL_CONFIG } from '../server/config.ts';

async function checkDatabase() {
  if (!HAS_MYSQL_ENV) {
    console.error('[DB Check] MYSQL_HOST, MYSQL_DATABASE, MYSQL_USER, and MYSQL_PASSWORD must be configured.');
    process.exit(1);
  }
  const conn = await mysql.createConnection({
    host: MYSQL_CONFIG.host,
    port: MYSQL_CONFIG.port,
    user: MYSQL_CONFIG.user,
    password: MYSQL_CONFIG.password,
    database: MYSQL_CONFIG.database,
    charset: 'utf8mb4',
    timezone: 'Z',
    ...(MYSQL_CONFIG.ssl ? { ssl: { rejectUnauthorized: true } } : {}),
  });
  try {
    const [tables] = await conn.query<mysql.RowDataPacket[]>('SHOW TABLES');
    console.log(`[DB Check] Connected to MySQL database "${MYSQL_CONFIG.database}" (${tables.length} tables found).`);
  } finally {
    await conn.end();
  }
}

checkDatabase().catch((err) => {
  console.error('[DB Check] Failed to connect:', err instanceof Error ? err.message : err);
  process.exit(1);
});
