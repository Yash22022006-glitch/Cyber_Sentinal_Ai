import crypto from 'node:crypto';
import { config } from '../config.ts';
import { getDb } from '../db.ts';

export interface AuditLogInput {
  actorUserId?: string | null;
  actorUsername: string;
  action: string;
  entityType: string;
  entityId: string;
  requestId?: string;
  sourceFileRef?: string | null;
  modelVersion?: string | null;
  details?: Record<string, unknown>;
}

const SENSITIVE_KEYS = new Set([
  'password',
  'password_hash',
  'token',
  'secret',
  'crime_additional_information',
  'suspect_details',
  'narrative',
]);

function sanitizeDetails(details: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!details) return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(details)) {
    if (SENSITIVE_KEYS.has(k.toLowerCase())) {
      clean[k] = '[REDACTED]';
    } else if (typeof v === 'string' && v.length > 300) {
      clean[k] = `${v.slice(0, 297)}...`;
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

export function recordAuditEvent(input: AuditLogInput): string {
  const db = getDb();
  const id = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  const requestId = input.requestId || crypto.randomUUID();
  const sanitized = JSON.stringify(sanitizeDetails(input.details));

  const lastRow = db
    .prepare('SELECT event_hash FROM audit_events ORDER BY rowid DESC LIMIT 1')
    .get() as { event_hash: string } | undefined;
  const previousHash = lastRow?.event_hash || 'GENESIS_0000000000000000';

  const payload = [
    id,
    input.actorUserId || 'system',
    input.actorUsername,
    config.hostName,
    input.action,
    input.entityType,
    input.entityId,
    timestamp,
    requestId,
    input.sourceFileRef || '',
    input.modelVersion || '',
    sanitized,
    previousHash,
  ].join('|');

  const eventHash = crypto.createHash('sha256').update(payload).digest('hex');

  db.prepare(`
    INSERT INTO audit_events (
      id, actor_user_id, actor_username, computer_name, action, entity_type, entity_id,
      timestamp, request_id, source_file_ref, model_version, details_json, previous_hash, event_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.actorUserId || null,
    input.actorUsername,
    config.hostName,
    input.action,
    input.entityType,
    input.entityId,
    timestamp,
    requestId,
    input.sourceFileRef || null,
    input.modelVersion || null,
    sanitized,
    previousHash,
    eventHash
  );

  return id;
}

export function verifyAuditChain(): { valid: boolean; totalEvents: number; brokenAtId?: string } {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM audit_events ORDER BY rowid ASC')
    .all() as Array<Record<string, unknown>>;

  let expectedPrev = 'GENESIS_0000000000000000';
  for (const row of rows) {
    if (row.previous_hash !== expectedPrev) {
      return { valid: false, totalEvents: rows.length, brokenAtId: String(row.id) };
    }
    const payload = [
      row.id,
      row.actor_user_id || 'system',
      row.actor_username,
      row.computer_name,
      row.action,
      row.entity_type,
      row.entity_id,
      row.timestamp,
      row.request_id,
      row.source_file_ref || '',
      row.model_version || '',
      row.details_json,
      row.previous_hash,
    ].join('|');
    const recomputed = crypto.createHash('sha256').update(payload).digest('hex');
    if (recomputed !== row.event_hash) {
      return { valid: false, totalEvents: rows.length, brokenAtId: String(row.id) };
    }
    expectedPrev = String(row.event_hash);
  }
  return { valid: true, totalEvents: rows.length };
}
