import 'dotenv/config';
import bcrypt from 'bcryptjs';
import mysql, { type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import readline from 'readline';
import { BCRYPT_ROUNDS, MYSQL_CONFIG } from '../server/config.ts';

function promptLine(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function validateStrongAdminPassword(password: string): string | null {
  if (password.length < 10) return 'Admin password must be at least 10 characters.';
  if (!/[A-Z]/.test(password)) return 'Admin password must include an uppercase letter.';
  if (!/[a-z]/.test(password)) return 'Admin password must include a lowercase letter.';
  if (!/\d/.test(password)) return 'Admin password must include a number.';
  return null;
}

/**
 * One-time initial administrator setup script for MySQL deployments (e.g. Hostinger SSH).
 *
 * Usage:
 *   Option A (non-interactive via environment variables):
 *     ADMIN_NAME="Your Name" ADMIN_EMAIL="admin@gharbondhu.in" ADMIN_PHONE="+919435000000" ADMIN_PASSWORD="StrongPassword123" npm run admin:setup
 *
 *   Option B (interactive prompt):
 *     npm run admin:setup
 *
 * Strictly refuses to run if an administrator account already exists.
 */
async function main() {
  if (!MYSQL_CONFIG.host || !MYSQL_CONFIG.database || !MYSQL_CONFIG.user) {
    throw new Error(
      'Missing MySQL configuration. Set MYSQL_HOST, MYSQL_DATABASE, MYSQL_USER, and MYSQL_PASSWORD first.'
    );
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
    await conn.beginTransaction();
    const [existingAdmins] = await conn.query<RowDataPacket[]>(
      "SELECT id FROM users WHERE role = 'admin' FOR UPDATE"
    );
    if (existingAdmins.length > 0) {
      throw new Error('Administrator setup is locked. An admin account already exists in this database.');
    }

    const fullName =
      (process.env.ADMIN_NAME || '').trim() || (await promptLine('Admin Full Name: '));
    const email = (
      (process.env.ADMIN_EMAIL || '').trim() || (await promptLine('Admin Email: '))
    ).toLowerCase();
    const phone =
      (process.env.ADMIN_PHONE || '').trim() || (await promptLine('Admin Phone (+91...): '));
    const password =
      process.env.ADMIN_PASSWORD || (await promptLine('Admin Password (min 10 chars, Aa1): '));

    if (fullName.length < 2) throw new Error('Please enter a valid admin name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Please enter a valid admin email.');
    if (phone.length < 8) throw new Error('Please enter a valid phone number.');

    const pwdError = validateStrongAdminPassword(password);
    if (pwdError) throw new Error(pwdError);

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const [res] = await conn.query<ResultSetHeader>(
      "INSERT INTO users (full_name, email, phone, password_hash, role, is_active) VALUES (?, ?, ?, ?, 'admin', 1)",
      [fullName, email, phone, passwordHash]
    );
    await conn.query(
      "INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details) VALUES (?, 'ADMIN_INITIALIZED', 'user', ?, 'One-time CLI admin setup completed.')",
      [res.insertId, res.insertId]
    );
    await conn.commit();
    console.log(`[GharBondhu] Initial super administrator created successfully for ${email}. Setup is now locked.`);
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('[GharBondhu] Admin setup aborted:', err instanceof Error ? err.message : err);
  process.exit(1);
});
