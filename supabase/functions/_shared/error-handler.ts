// Centralized error handling for edge functions
// Returns generic messages to clients while logging full details server-side

import { corsHeaders } from './siemwp-utils.ts';

// Generic error messages - never expose internal details
const PUBLIC_ERRORS = {
  INVALID_INPUT: 'Invalid input',
  AUTHENTICATION_FAILED: 'Authentication failed',
  AUTHORIZATION_FAILED: 'Access denied',
  RESOURCE_NOT_FOUND: 'Resource not found',
  RATE_LIMITED: 'Too many requests',
  CONFIGURED_LIMIT: 'Limit configured for this installation reached',
  SERVER_ERROR: 'An error occurred',
  METHOD_NOT_ALLOWED: 'Method not allowed',
} as const;

type PublicErrorKey = keyof typeof PUBLIC_ERRORS;

// Error codes for internal tracking
export const ERROR_CODES = {
  // Authentication errors
  MISSING_TOKEN: 'E1001',
  INVALID_TOKEN: 'E1002',
  EXPIRED_TOKEN: 'E1003',
  
  // Authorization errors
  SITE_NOT_FOUND: 'E2001',
  SITE_INACTIVE: 'E2002',
  UNAUTHORIZED_ACCESS: 'E2003',
  
  // Validation errors
  INVALID_BODY: 'E3001',
  MISSING_FIELD: 'E3002',
  INVALID_FORMAT: 'E3003',
  
  // Rate limiting
  RATE_LIMIT_EXCEEDED: 'E4001',
  
  // Business logic errors
  DOMAIN_LIMIT_REACHED: 'E5001',
  REPORT_LIMIT_REACHED: 'E5002',
  
  // Server errors
  DATABASE_ERROR: 'E9001',
  INTERNAL_ERROR: 'E9999',
} as const;

type ErrorCode = typeof ERROR_CODES[keyof typeof ERROR_CODES];

interface ErrorContext {
  code: ErrorCode;
  message: string;
  siteId?: string;
  endpoint?: string;
  userId?: string;
  metadata?: Record<string, unknown>;
}

// Map internal errors to public messages
function mapToPublicError(code: ErrorCode): PublicErrorKey {
  if (code.startsWith('E1')) return 'AUTHENTICATION_FAILED';
  if (code.startsWith('E2')) return 'AUTHORIZATION_FAILED';
  if (code.startsWith('E3')) return 'INVALID_INPUT';
  if (code.startsWith('E4')) return 'RATE_LIMITED';
  if (code.startsWith('E5')) return 'CONFIGURED_LIMIT';
  return 'SERVER_ERROR';
}

// Log error with full context (server-side only)
function logError(context: ErrorContext): void {
  const logEntry = {
    timestamp: new Date().toISOString(),
    code: context.code,
    message: context.message,
    siteId: context.siteId,
    endpoint: context.endpoint,
    userId: context.userId,
    metadata: context.metadata
  };
  
  // Use console.error for errors that need attention
  console.error('[ERROR]', JSON.stringify(logEntry));
}

// Create error response with generic message
export function createErrorResponse(
  context: ErrorContext,
  httpStatus: number = 400
): Response {
  // Log full details server-side
  logError(context);
  
  // Return generic message to client
  const publicKey = mapToPublicError(context.code);
  const publicMessage = PUBLIC_ERRORS[publicKey];
  
  return new Response(
    JSON.stringify({ 
      error: publicMessage,
      // Include request_id for support correlation (but no internal details)
      request_id: crypto.randomUUID()
    }),
    {
      status: httpStatus,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    }
  );
}

// Convenience functions for common errors
export function invalidInputError(message: string, metadata?: Record<string, unknown>): Response {
  return createErrorResponse({
    code: ERROR_CODES.INVALID_BODY,
    message,
    metadata
  }, 400);
}

export function authenticationError(message: string, metadata?: Record<string, unknown>): Response {
  return createErrorResponse({
    code: ERROR_CODES.INVALID_TOKEN,
    message,
    metadata
  }, 401);
}

export function authorizationError(message: string, siteId?: string, metadata?: Record<string, unknown>): Response {
  return createErrorResponse({
    code: ERROR_CODES.UNAUTHORIZED_ACCESS,
    message,
    siteId,
    metadata
  }, 403);
}

export function notFoundError(message: string, metadata?: Record<string, unknown>): Response {
  return createErrorResponse({
    code: ERROR_CODES.SITE_NOT_FOUND,
    message,
    metadata
  }, 404);
}

export function rateLimitError(siteId: string, limit: number): Response {
  return createErrorResponse({
    code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
    message: `Rate limit of ${limit} exceeded`,
    siteId,
    metadata: { limit }
  }, 429);
}

export function serverError(error: Error | unknown, context?: Partial<ErrorContext>): Response {
  const message = error instanceof Error ? error.message : 'Unknown error';
  return createErrorResponse({
    code: ERROR_CODES.INTERNAL_ERROR,
    message,
    ...context,
    metadata: { ...context?.metadata, stack: error instanceof Error ? error.stack : undefined }
  }, 500);
}

export function methodNotAllowedError(method: string): Response {
  return createErrorResponse({
    code: ERROR_CODES.INVALID_BODY,
    message: `Method ${method} not allowed`,
    metadata: { method }
  }, 405);
}

// Wrapper for try-catch blocks
export async function handleRequest<T>(
  handler: () => Promise<T>,
  context?: Partial<ErrorContext>
): Promise<T | Response> {
  try {
    return await handler();
  } catch (error) {
    return serverError(error, context);
  }
}
