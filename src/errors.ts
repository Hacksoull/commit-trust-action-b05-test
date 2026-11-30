export type ErrorCode =
  | 'CONFIG_INVALID'
  | 'CONFIG_NOT_FOUND'
  | 'CONFIG_UNSAFE_SOURCE'
  | 'INPUT_INVALID'
  | 'COMMIT_DISCOVERY_FAILED'
  | 'COMMIT_LIMIT_EXCEEDED'
  | 'API_REQUEST_LIMIT_EXCEEDED'
  | 'API_UNAVAILABLE'
  | 'API_FORBIDDEN'
  | 'API_NOT_FOUND'
  | 'AUTH_INVALID'
  | 'CREDENTIALS_MISSING'
  | 'CREDENTIALS_INVALID'
  | 'DNS_LOOKUP_FAILED'
  | 'TIMEOUT'
  | 'REPORT_WRITE_FAILED'
  | 'UNSUPPORTED_EVENT'
  | 'INTERNAL_ERROR';

/**
 * Error carrying a stable machine code. Codes are part of the public contract:
 * CI systems and policy authors may key on them.
 */
export class CommitTrustError extends Error {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;
  readonly exitCode: number;

  constructor(code: ErrorCode, message: string, options: { details?: Record<string, unknown>; cause?: unknown; exitCode?: number } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'CommitTrustError';
    this.code = code;
    this.details = options.details;
    this.exitCode = options.exitCode ?? 1;
  }
}

export function isCommitTrustError(error: unknown): error is CommitTrustError {
  return error instanceof CommitTrustError;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
