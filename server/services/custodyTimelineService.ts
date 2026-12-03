import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';

export type CustodyEventType =
  | 'created'
  | 'viewed'
  | 'exported'
  | 'verified'
  | 'sealed'
  | 'transferred'
  | 'superseded'
  | 'derived_created';

export type TimelineEventType =
  | 'complaint_imported'
  | 'indicator_extracted'
  | 'domain_observed'
  | 'website_inspected'
  | 'evidence_captured'
  | 'threat_intel_checked'
  | 'risk_scored'
  | 'human_reviewed'
  | 'monitoring_changed'
  | 'campaign_updated'
  | 'impersonation_assessed'
  | 'ocr_processed'
  | 'fingerprint_captured'
  | 'report_generated'
  | 'correction_appended';

function computeCustodyHash(payload: {
  evidenceId: string;
  eventType: string;
  actorUsername: string;
  occurredAt: string;
  reason: string;
  metadataJson: string;
  previousHash: string;
}): string {
  const canonical = [
    payload.evidenceId,
    payload.eventType,
    payload.actorUsername,
    payload.occurredAt,
    payload.reason,
    payload.metadataJson,
    payload.previousHash,
  ].join('|');
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function redactDetails(obj: Record<string, unknown>): string {
  const raw = JSON.stringify(obj || {});
  return raw
    .replace(/(?:\+91[\s-]?)?[6-9]\d{9}/g, '[REDACTED_PHONE]')
    .replace(/\b\d{12,18}\b/g, '[REDACTED_ID_NUM]');
}

export function recordEvidenceCustodyEvent(params: {
  evidenceId: string;
  eventType: CustodyEventType;
  actorId?: string | null;
  actorUsername: string;
  reason: string;
  metadata?: Record<string, unknown>;
}): { id: string; eventHash: string; occurredAt: string } {
  const db = getDb();
  const id = crypto.randomUUID();
  const occurredAt = new Date().toISOString();
  const metadataJson = redactDetails(params.metadata || {});

  const prev = db
    .prepare('SELECT event_hash FROM evidence_custody_events WHERE evidence_id = ? ORDER BY rowid DESC LIMIT 1')
    .get(params.evidenceId) as { event_hash: string } | undefined;

  const previousHash = prev?.event_hash || 'GENESIS_CUSTODY_HASH';
  const eventHash = computeCustodyHash({
    evidenceId: params.evidenceId,
    eventType: params.eventType,
    actorUsername: params.actorUsername,
    occurredAt,
    reason: params.reason,
    metadataJson,
    previousHash,
  });

  db.prepare(`
    INSERT INTO evidence_custody_events (
      id, evidence_id, event_type, actor_id, actor_username, occurred_at,
      reason, event_metadata_redacted_json, previous_event_hash, event_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    params.evidenceId,
    params.eventType,
    params.actorId || null,
    params.actorUsername,
    occurredAt,
    params.reason,
    metadataJson,
    previousHash,
    eventHash
  );

  return { id, eventHash, occurredAt };
}

export function verifyCustodyChain(evidenceId: string): {
  valid: boolean;
  totalEvents: number;
  brokenEventId?: string;
} {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM evidence_custody_events WHERE evidence_id = ? ORDER BY rowid ASC')
    .all(evidenceId) as Array<{
    id: string;
    evidence_id: string;
    event_type: string;
    actor_username: string;
    occurred_at: string;
    reason: string;
    event_metadata_redacted_json: string;
    previous_event_hash: string;
    event_hash: string;
  }>;

  let expectedPrev = 'GENESIS_CUSTODY_HASH';
  for (const r of rows) {
    if (r.previous_event_hash !== expectedPrev) {
      return { valid: false, totalEvents: rows.length, brokenEventId: r.id };
    }
    const recomputed = computeCustodyHash({
      evidenceId: r.evidence_id,
      eventType: r.event_type,
      actorUsername: r.actor_username,
      occurredAt: r.occurred_at,
      reason: r.reason,
      metadataJson: r.event_metadata_redacted_json,
      previousHash: r.previous_event_hash,
    });
    if (recomputed !== r.event_hash) {
      return { valid: false, totalEvents: rows.length, brokenEventId: r.id };
    }
    expectedPrev = r.event_hash;
  }

  return { valid: true, totalEvents: rows.length };
}

export function getEvidenceCustody(evidenceId: string): {
  evidence: Record<string, unknown> | null;
  events: Array<Record<string, unknown>>;
  derivedCopies: Array<Record<string, unknown>>;
  chainIntegrity: { valid: boolean; totalEvents: number; brokenEventId?: string };
} {
  const db = getDb();
  const evidence = db.prepare('SELECT * FROM evidence_items WHERE id = ?').get(evidenceId) as
    | Record<string, unknown>
    | undefined;
  if (!evidence) {
    return {
      evidence: null,
      events: [],
      derivedCopies: [],
      chainIntegrity: { valid: true, totalEvents: 0 },
    };
  }
  const events = db
    .prepare('SELECT * FROM evidence_custody_events WHERE evidence_id = ? ORDER BY rowid ASC')
    .all(evidenceId) as Array<Record<string, unknown>>;
  const derivedCopies = db
    .prepare(
      'SELECT id, evidence_type, original_filename, mime_type, size_bytes, sha256, acquired_at, acquisition_method FROM evidence_items WHERE parent_evidence_id = ? ORDER BY acquired_at DESC'
    )
    .all(evidenceId) as Array<Record<string, unknown>>;

  return {
    evidence,
    events,
    derivedCopies,
    chainIntegrity: verifyCustodyChain(evidenceId),
  };
}

export function sealEvidenceItem(params: {
  evidenceId: string;
  reason: string;
  actorUserId: string;
  actorUsername: string;
}): { sealedAt: string } {
  const db = getDb();
  const item = db.prepare('SELECT id, sealed_at FROM evidence_items WHERE id = ?').get(params.evidenceId) as
    | { id: string; sealed_at: string | null }
    | undefined;
  if (!item) throw new Error('Evidence item not found.');
  const sealedAt = item.sealed_at || new Date().toISOString();
  if (!item.sealed_at) {
    db.prepare('UPDATE evidence_items SET sealed_at = ? WHERE id = ?').run(sealedAt, params.evidenceId);
  }
  recordEvidenceCustodyEvent({
    evidenceId: params.evidenceId,
    eventType: 'sealed',
    actorId: params.actorUserId,
    actorUsername: params.actorUsername,
    reason: params.reason || 'Evidence sealed under legal preservation lock.',
    metadata: { sealedAt },
  });
  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'EVIDENCE_SEALED',
    entityType: 'evidence_item',
    entityId: params.evidenceId,
    details: { sealedAt, reason: params.reason },
  });
  return { sealedAt };
}

export function createDerivedEvidence(params: {
  parentEvidenceId: string;
  derivationType: 'redacted_copy' | 'analyst_annotation';
  note: string;
  redactedText?: string;
  actorUserId: string;
  actorUsername: string;
}): Record<string, unknown> {
  const db = getDb();
  const parent = db.prepare('SELECT * FROM evidence_items WHERE id = ?').get(params.parentEvidenceId) as
    | {
        id: string;
        case_id: string | null;
        complaint_id: string | null;
        indicator_id: string | null;
        inspection_id: string | null;
        original_filename: string;
        mime_type: string;
        storage_path: string;
        sha256: string;
        source_url: string | null;
        is_synthetic: number;
      }
    | undefined;
  if (!parent) throw new Error('Parent evidence item not found.');

  const now = new Date().toISOString();
  const derivedId = crypto.randomUUID();
  const derivedDir = path.join(config.evidenceDir, 'derived');
  fs.mkdirSync(derivedDir, { recursive: true });

  const safeBase = path.basename(parent.original_filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  const filename = `${params.derivationType}_${derivedId.slice(0, 8)}_${safeBase}.json`;
  const storagePath = path.join(derivedDir, filename);

  const payload = {
    derivationType: params.derivationType,
    parentEvidenceId: parent.id,
    parentFilename: parent.original_filename,
    parentSha256: parent.sha256,
    createdBy: params.actorUsername,
    createdAtUtc: now,
    analystNote: params.note,
    redactedExcerpt: params.redactedText || null,
    integrityDisclaimer: 'Derived copy linked to immutable original evidence. Original artifact was not altered.',
  };

  const buf = Buffer.from(JSON.stringify(payload, null, 2), 'utf8');
  fs.writeFileSync(storagePath, buf, { mode: 0o444 });
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');

  db.prepare(`
    INSERT INTO evidence_items (
      id, case_id, complaint_id, indicator_id, inspection_id, evidence_type,
      original_filename, storage_path, mime_type, size_bytes, sha256,
      acquired_at, source_url, acquisition_method, metadata_json, created_by,
      parent_evidence_id, sensitivity, tool_version, is_synthetic
    ) VALUES (?, ?, ?, ?, ?, 'derived_copy', ?, ?, 'application/json', ?, ?, ?, ?, ?, ?, ?, ?, 'case_restricted', 'CyberSentinel-Vault/2.0', ?)
  `).run(
    derivedId,
    parent.case_id,
    parent.complaint_id,
    parent.indicator_id,
    parent.inspection_id,
    filename,
    storagePath,
    buf.byteLength,
    sha256,
    now,
    parent.source_url,
    params.derivationType,
    JSON.stringify({ parentSha256: parent.sha256, derivationType: params.derivationType }),
    params.actorUserId,
    parent.id,
    parent.is_synthetic || 0
  );

  recordEvidenceCustodyEvent({
    evidenceId: parent.id,
    eventType: 'derived_created',
    actorId: params.actorUserId,
    actorUsername: params.actorUsername,
    reason: `Derived ${params.derivationType} created (${derivedId.slice(0, 8)}): ${params.note}`,
    metadata: { derivedEvidenceId: derivedId, derivedSha256: sha256 },
  });

  recordEvidenceCustodyEvent({
    evidenceId: derivedId,
    eventType: 'created',
    actorId: params.actorUserId,
    actorUsername: params.actorUsername,
    reason: `Derived artifact created from immutable parent ${parent.id.slice(0, 8)}.`,
    metadata: { parentEvidenceId: parent.id, parentSha256: parent.sha256 },
  });

  const auditId = recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'DERIVED_EVIDENCE_CREATED',
    entityType: 'evidence_item',
    entityId: derivedId,
    details: { parentEvidenceId: parent.id, derivationType: params.derivationType, sha256 },
  });

  recordTimelineEvent({
    caseId: parent.case_id,
    indicatorId: parent.indicator_id,
    eventType: 'evidence_captured',
    eventTime: now,
    actorType: 'analyst',
    actorId: params.actorUsername,
    objectType: 'evidence_item',
    objectId: derivedId,
    sourceRef: filename,
    summary: `Derived ${params.derivationType} created from ${parent.original_filename} (original preserved unmodified).`,
    details: { parentEvidenceId: parent.id, sha256 },
    auditEventId: auditId,
  });

  return {
    id: derivedId,
    parentEvidenceId: parent.id,
    filename,
    sha256,
    acquiredAt: now,
  };
}

export function generateEvidenceExportManifest(params: {
  evidenceIds?: string[];
  caseId?: string | null;
  actorUserId: string;
  actorUsername: string;
}): Record<string, unknown> {
  const db = getDb();
  const now = new Date().toISOString();

  let items: Array<{
    id: string;
    case_id: string | null;
    indicator_id: string | null;
    evidence_type: string;
    original_filename: string;
    mime_type: string;
    size_bytes: number;
    sha256: string;
    storage_path: string;
    acquired_at: string;
    source_url: string | null;
    acquisition_method: string;
    parent_evidence_id: string | null;
  }> = [];

  if (params.evidenceIds && params.evidenceIds.length > 0) {
    const placeholders = params.evidenceIds.map(() => '?').join(',');
    items = db.prepare(`SELECT * FROM evidence_items WHERE id IN (${placeholders})`).all(...params.evidenceIds) as typeof items;
  } else if (params.caseId) {
    items = db.prepare('SELECT * FROM evidence_items WHERE case_id = ?').all(params.caseId) as typeof items;
  } else {
    items = db.prepare('SELECT * FROM evidence_items ORDER BY acquired_at DESC LIMIT 50').all() as typeof items;
  }

  const verifiedEntries = items.map((item) => {
    let hashVerified = false;
    let computedSha256: string | null = null;
    const resolved = path.resolve(item.storage_path);
    const resolvedBase = path.resolve(config.evidenceDir);
    if (resolved.startsWith(resolvedBase + path.sep) && fs.existsSync(resolved)) {
      const buf = fs.readFileSync(resolved);
      computedSha256 = crypto.createHash('sha256').update(buf).digest('hex');
      hashVerified = computedSha256 === item.sha256;
    }

    recordEvidenceCustodyEvent({
      evidenceId: item.id,
      eventType: 'exported',
      actorId: params.actorUserId,
      actorUsername: params.actorUsername,
      reason: 'Included in cryptographic export manifest.',
      metadata: { hashVerified },
    });

    return {
      evidenceId: item.id,
      filename: item.original_filename,
      evidenceType: item.evidence_type,
      mimeType: item.mime_type,
      sizeBytes: item.size_bytes,
      recordedSha256: item.sha256,
      computedSha256,
      hashVerified,
      acquiredAtUtc: item.acquired_at,
      sourceUrl: item.source_url,
      acquisitionMethod: item.acquisition_method,
      parentEvidenceId: item.parent_evidence_id,
    };
  });

  const exportId = crypto.randomUUID();
  const manifestObj = {
    manifestId: exportId,
    generatedAtUtc: now,
    generatedBy: params.actorUsername,
    caseId: params.caseId || null,
    integrityStatement:
      'SHA-256 hashes prove file integrity since acquisition/hashing time; hashes alone do not independently prove authenticity or lawful collection.',
    totalItems: verifiedEntries.length,
    allVerified: verifiedEntries.every((e) => e.hashVerified),
    items: verifiedEntries,
  };

  const manifestDir = path.join(config.evidenceDir, 'manifests');
  fs.mkdirSync(manifestDir, { recursive: true });
  const manifestFilename = `evidence_manifest_${exportId.slice(0, 8)}.json`;
  const manifestPath = path.join(manifestDir, manifestFilename);
  const manifestBuf = Buffer.from(JSON.stringify(manifestObj, null, 2), 'utf8');
  fs.writeFileSync(manifestPath, manifestBuf, { mode: 0o444 });
  const manifestSha = crypto.createHash('sha256').update(manifestBuf).digest('hex');

  const manifestEvidenceId = crypto.randomUUID();
  db.prepare(`
    INSERT INTO evidence_items (
      id, case_id, complaint_id, indicator_id, inspection_id, evidence_type,
      original_filename, storage_path, mime_type, size_bytes, sha256,
      acquired_at, source_url, acquisition_method, metadata_json, created_by, tool_version
    ) VALUES (?, ?, NULL, NULL, NULL, 'export_manifest', ?, ?, 'application/json', ?, ?, ?, NULL, 'manifest_exporter', ?, ?, 'CyberSentinel-Vault/2.0')
  `).run(
    manifestEvidenceId,
    params.caseId || null,
    manifestFilename,
    manifestPath,
    manifestBuf.byteLength,
    manifestSha,
    now,
    JSON.stringify({ totalItems: verifiedEntries.length, allVerified: manifestObj.allVerified }),
    params.actorUserId
  );

  db.prepare(`
    INSERT INTO evidence_exports (id, case_id, requested_by, manifest_evidence_id, item_ids_json, created_at, export_status)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    exportId,
    params.caseId || null,
    params.actorUsername,
    manifestEvidenceId,
    JSON.stringify(items.map((i) => i.id)),
    now,
    manifestObj.allVerified ? 'verified_complete' : 'partial_mismatch'
  );

  recordEvidenceCustodyEvent({
    evidenceId: manifestEvidenceId,
    eventType: 'created',
    actorId: params.actorUserId,
    actorUsername: params.actorUsername,
    reason: 'Export manifest created with per-artifact SHA-256 verification.',
    metadata: { totalItems: verifiedEntries.length },
  });

  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'EVIDENCE_MANIFEST_EXPORTED',
    entityType: 'evidence_export',
    entityId: exportId,
    details: { totalItems: verifiedEntries.length, manifestSha256: manifestSha },
  });

  return {
    exportId,
    manifestEvidenceId,
    manifestSha256: manifestSha,
    manifest: manifestObj,
  };
}

export function recordTimelineEvent(params: {
  caseId?: string | null;
  campaignId?: string | null;
  indicatorId?: string | null;
  eventType: TimelineEventType;
  eventTime?: string | null;
  actorType: 'system' | 'analyst' | 'worker';
  actorId: string;
  objectType: string;
  objectId: string;
  sourceRef?: string | null;
  summary: string;
  details?: Record<string, unknown>;
  auditEventId?: string | null;
}): string {
  const db = getDb();
  const id = crypto.randomUUID();
  const recordedAt = new Date().toISOString();
  const eventTime = params.eventTime && params.eventTime.trim() ? params.eventTime.trim() : recordedAt;

  db.prepare(`
    INSERT INTO timeline_events (
      id, case_id, campaign_id, indicator_id, event_type, event_time, recorded_at,
      actor_type, actor_id, object_type, object_id, source_ref, summary, details_redacted_json, audit_event_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    params.caseId || null,
    params.campaignId || null,
    params.indicatorId || null,
    params.eventType,
    eventTime,
    recordedAt,
    params.actorType,
    params.actorId,
    params.objectType,
    params.objectId,
    params.sourceRef || null,
    params.summary,
    redactDetails(params.details || {}),
    params.auditEventId || null
  );

  return id;
}

export function getTimelineEvents(filters: {
  caseId?: string;
  campaignId?: string;
  indicatorId?: string;
  eventType?: string;
  limit?: number;
}): Array<Record<string, unknown>> {
  const db = getDb();
  let sql = 'SELECT * FROM timeline_events WHERE 1=1';
  const args: Array<string | number> = [];

  if (filters.caseId) {
    sql += ' AND case_id = ?';
    args.push(filters.caseId);
  }
  if (filters.campaignId) {
    sql += ' AND campaign_id = ?';
    args.push(filters.campaignId);
  }
  if (filters.indicatorId) {
    sql += ' AND indicator_id = ?';
    args.push(filters.indicatorId);
  }
  if (filters.eventType && filters.eventType !== 'all') {
    sql += ' AND event_type = ?';
    args.push(filters.eventType);
  }

  sql += ' ORDER BY event_time DESC, recorded_at DESC LIMIT ?';
  args.push(Math.min(250, Math.max(10, filters.limit || 120)));

  const events = db.prepare(sql).all(...args) as Array<Record<string, unknown>>;
  const annStmt = db.prepare('SELECT * FROM timeline_annotations WHERE timeline_event_id = ? ORDER BY created_at ASC');

  return events.map((ev) => ({
    ...ev,
    annotations: annStmt.all(String(ev.id)),
  }));
}

export function addTimelineAnnotation(params: {
  timelineEventId: string;
  annotationType: 'analyst_note' | 'time_correction' | 'corroboration';
  note: string;
  actorUserId: string;
  actorUsername: string;
}): Record<string, unknown> {
  const db = getDb();
  const ev = db.prepare('SELECT id, case_id, campaign_id, indicator_id FROM timeline_events WHERE id = ?').get(params.timelineEventId) as
    | { id: string; case_id: string | null; campaign_id: string | null; indicator_id: string | null }
    | undefined;
  if (!ev) throw new Error('Timeline event not found.');

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO timeline_annotations (id, timeline_event_id, annotation_type, note, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, params.timelineEventId, params.annotationType, params.note, params.actorUsername, now);

  const auditId = recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'TIMELINE_ANNOTATION_APPENDED',
    entityType: 'timeline_event',
    entityId: params.timelineEventId,
    details: { annotationType: params.annotationType, annotationId: id },
  });

  if (params.annotationType === 'time_correction') {
    recordTimelineEvent({
      caseId: ev.case_id,
      campaignId: ev.campaign_id,
      indicatorId: ev.indicator_id,
      eventType: 'correction_appended',
      eventTime: now,
      actorType: 'analyst',
      actorId: params.actorUsername,
      objectType: 'timeline_event',
      objectId: ev.id,
      summary: `Appended correction to event ${ev.id.slice(0, 8)}: ${params.note}`,
      details: { parentTimelineEventId: ev.id },
      auditEventId: auditId,
    });
  }

  return { id, timelineEventId: params.timelineEventId, annotationType: params.annotationType, note: params.note, createdBy: params.actorUsername, createdAt: now };
}
