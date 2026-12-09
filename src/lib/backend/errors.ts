export type ApiErrorCode = 'unauthenticated' | 'forbidden' | 'not_found' | 'validation' | 'conflict' | 'expired' | 'unavailable';

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly fieldErrors: Record<string, string>;

  constructor(code: ApiErrorCode, message: string, fieldErrors: Record<string, string> = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export function isApiError(error: unknown, code?: ApiErrorCode): error is ApiError {
  return error instanceof ApiError && (code === undefined || error.code === code);
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return 'Something went wrong. Please try again.';
}

/** Collects field-level validation errors and throws them together. */
export class FieldErrors {
  private readonly errors: Record<string, string> = {};

  add(field: string, message: string) {
    if (!(field in this.errors)) this.errors[field] = message;
  }

  throwIfAny(message = 'Please check the highlighted fields.') {
    if (Object.keys(this.errors).length > 0) {
      throw new ApiError('validation', message, { ...this.errors });
    }
  }
}
