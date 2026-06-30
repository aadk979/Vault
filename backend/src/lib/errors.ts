/** Canonical error codes (PRODUCT_SPEC §18) mapped to HTTP status. */
export const ERROR_HTTP: Record<string, number> = {
  INVALID_CREDENTIALS: 401,
  MFA_REQUIRED: 202,
  MFA_INVALID: 401,
  TOKEN_EXPIRED: 401,
  TOKEN_CONSUMED: 404,
  ACCOUNT_SUSPENDED: 403,
  ACCOUNT_PURGED: 410,
  RECOVERY_TOKEN_INVALID: 400,
  EMAIL_TAKEN: 409,
  EMAIL_UNVERIFIED: 403,
  QUOTA_EXCEEDED: 422,
  FILE_NOT_FOUND: 404,
  FILE_INFECTED: 403,
  FILE_SCAN_PENDING: 202,
  LINK_EXPIRED: 410,
  LINK_MAXED: 410,
  LINK_REVOKED: 410,
  WRONG_PASSWORD: 401,
  FORBIDDEN: 403,
  ADMIN_REQUIRED: 403,
  SELF_ROLE_CHANGE: 409,
  PAYMENT_FAILED: 402,
  REFUND_EXCEEDS_PAYMENT: 422,
  INVALID_SCOPE: 403,
  IP_NOT_ALLOWED: 403,
  RATE_LIMITED: 429,
  UPLOAD_EXPIRED: 410,
  HASH_MISMATCH: 422,
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
  UNAUTHORIZED: 401,
  INTERNAL: 500,
};

export class ApiError extends Error {
  code: string;
  status: number;
  details?: unknown;
  constructor(code: string, message?: string, details?: unknown) {
    super(message ?? code);
    this.code = code;
    this.status = ERROR_HTTP[code] ?? 400;
    this.details = details;
  }
}

export function err(code: string, message?: string, details?: unknown): ApiError {
  return new ApiError(code, message, details);
}

/** Translate known PostgreSQL errors (raised by schema triggers) into ApiErrors. */
export function mapPgError(e: any): ApiError | null {
  const msg: string = e?.message ?? '';
  // quota trigger raises 'quota_exceeded' with SQLSTATE P0001
  if (msg.includes('quota_exceeded')) {
    return err('QUOTA_EXCEEDED', 'Upload would exceed your storage quota.');
  }
  if (e?.code === '23505') {
    // unique_violation
    return err('CONFLICT', 'Resource already exists.', { constraint: e.constraint });
  }
  if (e?.code === '23514') {
    return err('VALIDATION_ERROR', 'A database constraint was violated.', { constraint: e.constraint });
  }
  if (e?.code === '42501' || msg.includes('admin access required')) {
    return err('ADMIN_REQUIRED', 'Admin access required.');
  }
  if (msg.includes('append-only')) {
    return err('FORBIDDEN', 'This record is append-only.');
  }
  if (msg.includes('Cannot change your own role')) {
    return err('SELF_ROLE_CHANGE', 'You cannot change your own role.');
  }
  return null;
}
