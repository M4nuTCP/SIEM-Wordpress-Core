// Shared validation schemas and utilities for edge functions
// Using manual validation since Zod is not available in Deno edge functions
import { normalizeIPTarget } from '../../../src/utils/ipTarget.ts';
import { normalizeIPAddress } from '../../../src/utils/ipAddress.ts';
import { parseBlockDuration, blockExpiration, utcTimestamp } from '../../../src/utils/blockDuration.ts';

// UUID validation regex
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;



// Valid durations for IP blocking
const VALID_DURATIONS = ['1min', '10min', '15min', '30min', '1h', '6h', '24h', '1week', '1month', '1year', 'permanent', '7days', '30days'] as const;

// Valid severities
const VALID_SEVERITIES = ['low', 'medium', 'high', 'critical', 'info'] as const;

// Valid mitigation actions
const VALID_MITIGATION_ACTIONS = ['ip_blocked', 'ip_unblocked'] as const;

// Valid user management actions
const VALID_USER_ACTIONS = ['user_created', 'user_deleted', 'user_role_changed', 'user_updated', 'role_elevated', 'role_degraded'] as const;

// Validation result type
export interface ValidationResult<T> {
  success: boolean;
  data?: T;
  error?: string;
}

// Validate UUID format
export function isValidUUID(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

// Validate IP address (v4 or v6)
export function isValidIP(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return normalizeIPAddress(value) !== '';
}

// Validate duration
export function isValidDuration(value: unknown): value is typeof VALID_DURATIONS[number] {
  return typeof value === 'string' && VALID_DURATIONS.includes(value as any);
}

// Validate severity
export function isValidSeverity(value: unknown): value is typeof VALID_SEVERITIES[number] {
  return typeof value === 'string' && VALID_SEVERITIES.includes(value as any);
}

// Validate mitigation action
export function isValidMitigationAction(value: unknown): value is typeof VALID_MITIGATION_ACTIONS[number] {
  return typeof value === 'string' && VALID_MITIGATION_ACTIONS.includes(value as any);
}

// Validate user action
export function isValidUserAction(value: unknown): value is typeof VALID_USER_ACTIONS[number] {
  return typeof value === 'string' && VALID_USER_ACTIONS.includes(value as any);
}

// Sanitize string input - removes XSS vectors and limits length
export function sanitizeString(input: unknown, maxLength: number = 1000): string {
  if (typeof input !== 'string') return '';
  
  return input
    .replace(/[<>&"']/g, (char) => {
      const entities: Record<string, string> = {
        '<': '&lt;',
        '>': '&gt;',
        '&': '&amp;',
        '"': '&quot;',
        "'": '&#x27;'
      };
      return entities[char] || char;
    })
    .trim()
    .slice(0, maxLength);
}

// Sanitize JSONB input - prevents prototype pollution
export function sanitizeJSONB(input: unknown): unknown {
  if (input === null || input === undefined) return null;
  try {
    // Parse and stringify to remove any prototype pollution
    return JSON.parse(JSON.stringify(input));
  } catch {
    return null;
  }
}

// Validate and sanitize email
export function isValidEmail(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(value) && value.length <= 255;
}

// Validate non-empty string with max length
export function isValidString(value: unknown, maxLength: number = 255): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}

// Mitigation Update Schema validation
export interface MitigationUpdateInput {
  site_id: string;
  action: typeof VALID_MITIGATION_ACTIONS[number];
  ip_address: string;
  alert_id?: string;
  duration?: string;
  duration_seconds?: number;
  customMinutes?: number;
  applied?: boolean;
  blocked_at?: number | string;
  blocked_by?: string;
  unblocked_at?: number | string;
  unblocked_by?: string;
  reason?: string;
  expires_at?: string | null;
  block_type?: 'manual' | 'automatic';
  alert_title?: string;
  alert_message?: string;
  rule_triggered?: Record<string, unknown>;
  source?: string;
}

export function validateMitigationUpdate(data: unknown): ValidationResult<MitigationUpdateInput> {
  if (!data || typeof data !== 'object') {
    return { success: false, error: 'Invalid input' };
  }

  const input = data as Record<string, unknown>;

  // Validate required fields
  if (!isValidUUID(input.site_id)) {
    return { success: false, error: 'Invalid input' };
  }

  if (!isValidMitigationAction(input.action)) {
    return { success: false, error: 'Invalid input' };
  }

  if (!normalizeIPTarget(input.ip_address) || (input.block_type === 'automatic' && !isValidIP(input.ip_address))) {
    return { success: false, error: 'Invalid input' };
  }

  // Validate optional fields
  if (input.alert_id !== undefined && !isValidUUID(input.alert_id)) {
    return { success: false, error: 'Invalid input' };
  }

  // Support both 'duration' and 'block_duration' (plugin sends block_duration)
  const duration = input.duration ?? input.block_duration;
  let parsedDuration;
  let expiresAt = input.expires_at;
  let blockedAt;
  try {
    if (input.blocked_at !== undefined) blockedAt = new Date(utcTimestamp(input.blocked_at)).toISOString();
    if (duration !== undefined) parsedDuration = parseBlockDuration(duration, input.customMinutes ?? (input.rule_triggered as Record<string, unknown>)?.customMinutes);
    if (input.action === 'ip_blocked' && parsedDuration) {
      expiresAt = blockExpiration(parsedDuration.duration, undefined, input.expires_at, input.blocked_at);
    }
  } catch { return { success: false, error: 'Invalid block time or duration' }; }

  // Sanitize reason
  const reason = input.reason !== undefined ? sanitizeString(input.reason, 500) : undefined;

  // Resolve duration from either field
  const resolvedDuration = parsedDuration?.duration;

  // Extract alert_details fields from plugin payload
  const alertDetails = input.alert_details as Record<string, unknown> | undefined;

  return {
    success: true,
    data: {
      site_id: input.site_id as string,
      action: input.action as typeof VALID_MITIGATION_ACTIONS[number],
      ip_address: normalizeIPTarget(input.ip_address),
      alert_id: input.alert_id as string | undefined,
      duration: resolvedDuration,
      duration_seconds: parsedDuration ? (parsedDuration.minutes === null ? 0 : parsedDuration.minutes * 60) : undefined,
      applied: input.applied === true,
      blocked_at: blockedAt,
      blocked_by: typeof input.blocked_by === 'string' ? sanitizeString(input.blocked_by, 100) : undefined,
      unblocked_at: (typeof input.unblocked_at === 'number' || typeof input.unblocked_at === 'string') ? input.unblocked_at : undefined,
      unblocked_by: typeof input.unblocked_by === 'string' ? sanitizeString(input.unblocked_by, 100) : undefined,
      reason,
      expires_at: typeof expiresAt === 'string' ? expiresAt : (expiresAt === null ? null : undefined),
      block_type: (input.block_type === 'manual' || input.block_type === 'automatic') ? input.block_type : undefined,
      // Plugin alert details
      alert_title: alertDetails?.alert_title as string | undefined,
      alert_message: alertDetails?.alert_message as string | undefined,
      // Plugin rule info
      rule_triggered: input.rule_triggered as Record<string, unknown> | undefined,
      source: typeof input.source === 'string' ? input.source : undefined,
    }
  };
}

// User Management Alert Schema validation
export interface UserManagementAlertInput {
  alert_type: string;
  severity: typeof VALID_SEVERITIES[number];
  title: string;
  message: string;
  details: {
    action: typeof VALID_USER_ACTIONS[number];
    user_id: number | string;
    user_login?: string;
    user_email?: string;
    [key: string]: unknown;
  };
}

export function validateUserManagementAlert(data: unknown): ValidationResult<UserManagementAlertInput> {
  if (!data || typeof data !== 'object') {
    return { success: false, error: 'Invalid input' };
  }

  const input = data as Record<string, unknown>;

  // Validate required top-level fields
  if (!isValidString(input.alert_type, 50)) {
    return { success: false, error: 'Invalid input' };
  }

  if (!isValidSeverity(input.severity)) {
    return { success: false, error: 'Invalid input' };
  }

  if (!isValidString(input.title, 255)) {
    return { success: false, error: 'Invalid input' };
  }

  if (!isValidString(input.message, 2000)) {
    return { success: false, error: 'Invalid input' };
  }

  // Validate details object
  if (!input.details || typeof input.details !== 'object') {
    return { success: false, error: 'Invalid input' };
  }

  const details = input.details as Record<string, unknown>;

  if (!isValidUserAction(details.action)) {
    return { success: false, error: 'Invalid input' };
  }

  if (details.user_id === undefined) {
    return { success: false, error: 'Invalid input' };
  }

  // For non-deleted users, require user_login and user_email
  if (details.action !== 'user_deleted') {
    if (!isValidString(details.user_login, 100)) {
      return { success: false, error: 'Invalid input' };
    }
    if (!isValidEmail(details.user_email)) {
      return { success: false, error: 'Invalid input' };
    }
  }

  return {
    success: true,
    data: {
      alert_type: sanitizeString(input.alert_type as string, 50),
      severity: input.severity as typeof VALID_SEVERITIES[number],
      title: sanitizeString(input.title as string, 255),
      message: sanitizeString(input.message as string, 2000),
      details: {
        ...sanitizeJSONB(details) as object,
        action: details.action as typeof VALID_USER_ACTIONS[number],
        user_id: details.user_id,
        user_login: details.user_login ? sanitizeString(details.user_login as string, 100) : undefined,
        user_email: details.user_email ? sanitizeString(details.user_email as string, 255) : undefined,
      }
    }
  };
}

// IP Block Request Schema validation
export interface IPBlockInput {
  ip_address: string;
  duration: string;
  reason?: string;
  site_id: string;
  alert_id?: string;
}

export function validateIPBlockRequest(data: unknown): ValidationResult<IPBlockInput> {
  if (!data || typeof data !== 'object') {
    return { success: false, error: 'Invalid input' };
  }

  const input = data as Record<string, unknown>;

  if (!normalizeIPTarget(input.ip_address) || (input.block_type === 'automatic' && !isValidIP(input.ip_address))) {
    return { success: false, error: 'Invalid input' };
  }

  if (!isValidDuration(input.duration)) {
    return { success: false, error: 'Invalid input' };
  }

  if (!isValidUUID(input.site_id)) {
    return { success: false, error: 'Invalid input' };
  }

  if (input.alert_id !== undefined && !isValidUUID(input.alert_id)) {
    return { success: false, error: 'Invalid input' };
  }

  return {
    success: true,
    data: {
      ip_address: normalizeIPTarget(input.ip_address),
      duration: input.duration as string,
      reason: input.reason ? sanitizeString(input.reason as string, 500) : undefined,
      site_id: input.site_id as string,
      alert_id: input.alert_id as string | undefined
    }
  };
}

// Generic alert validation
export interface GenericAlertInput {
  alert_type: string;
  severity: typeof VALID_SEVERITIES[number];
  title: string;
  message?: string;
  description?: string;
  details?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export function validateGenericAlert(data: unknown): ValidationResult<GenericAlertInput> {
  if (!data || typeof data !== 'object') {
    return { success: false, error: 'Invalid input' };
  }

  const input = data as Record<string, unknown>;

  if (!isValidString(input.alert_type, 100)) {
    return { success: false, error: 'Invalid input' };
  }

  if (!isValidSeverity(input.severity)) {
    return { success: false, error: 'Invalid input' };
  }

  if (!isValidString(input.title, 255)) {
    return { success: false, error: 'Invalid input' };
  }

  return {
    success: true,
    data: {
      alert_type: sanitizeString(input.alert_type as string, 100),
      severity: input.severity as typeof VALID_SEVERITIES[number],
      title: sanitizeString(input.title as string, 255),
      message: input.message ? sanitizeString(input.message as string, 2000) : undefined,
      description: input.description ? sanitizeString(input.description as string, 2000) : undefined,
      details: input.details ? sanitizeJSONB(input.details) as Record<string, unknown> : undefined,
      metadata: input.metadata ? sanitizeJSONB(input.metadata) as Record<string, unknown> : undefined
    }
  };
}
