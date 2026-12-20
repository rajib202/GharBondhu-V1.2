export class AppError extends Error {
  status: number;
  code: string;

  constructor(status: number, message: string, code = 'APP_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface MySQLErrorLike {
  code?: string;
  errno?: number;
  message?: string;
}

/**
 * Translates low-level MySQL errors into safe, user-facing HTTP errors
 * without exposing raw SQL statements, table structures, or credentials.
 */
export function translateDatabaseError(err: unknown): AppError {
  if (err instanceof AppError) return err;

  const dbErr = err as MySQLErrorLike;
  switch (dbErr?.code) {
    case 'ER_DUP_ENTRY':
      return new AppError(409, 'A record with these unique details already exists.', 'DUPLICATE_ENTRY');
    case 'ER_NO_REFERENCED_ROW_2':
    case 'ER_ROW_IS_REFERENCED_2':
      return new AppError(400, 'Referenced record does not exist or is currently in use.', 'FOREIGN_KEY_VIOLATION');
    case 'ER_DATA_TOO_LONG':
      return new AppError(400, 'One or more fields exceed the allowed character length.', 'DATA_TOO_LONG');
    case 'ER_BAD_NULL_ERROR':
      return new AppError(400, 'A required field is missing.', 'MISSING_REQUIRED_FIELD');
    case 'ER_NO_SUCH_TABLE':
      return new AppError(
        503,
        'Database tables are not initialized yet. Run `npm run db:migrate` or import database/migrations/001_initial_schema.sql.',
        'SCHEMA_MISSING'
      );
    case 'ECONNREFUSED':
    case 'ECONNRESET':
    case 'ENOTFOUND':
    case 'EHOSTUNREACH':
    case 'ETIMEDOUT':
    case 'PROTOCOL_CONNECTION_LOST':
    case 'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR':
    case 'ER_CON_COUNT_ERROR':
    case 'ER_ACCESS_DENIED_ERROR':
      return new AppError(503, 'Database service is temporarily unavailable.', 'DB_UNAVAILABLE');
    default: {
      const msg = err instanceof Error ? err.message : 'Unexpected request error.';
      if (msg === 'Forbidden') {
        return new AppError(403, 'You do not have permission to perform this action.', 'FORBIDDEN');
      }
      if (/not found/i.test(msg)) {
        return new AppError(404, msg, 'NOT_FOUND');
      }
      if (/already exists|already paid|already been configured/i.test(msg)) {
        return new AppError(409, msg, 'CONFLICT');
      }
      return new AppError(400, msg, 'BAD_REQUEST');
    }
  }
}
