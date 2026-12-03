import crypto from 'node:crypto';
import { config } from '../config.ts';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';
import { recordTimelineEvent } from './custodyTimelineService.ts';
import { enrichDomainIndicator } from './domainIntelService.ts';
import { inspectWebsiteIndicator } from './websiteInspectionService.ts';

function captureCurrentSnapshot(indicatorId: string): Record<string, unknown> {
  const db = getDb();
  const dom = db
    .prepare('SELECT ip_addresses_json, nameservers_json, tls_json FROM domain_observations WHERE indicator_id = ? ORDER BY observed_at DESC LIMIT 1')
    .get(indicatorId) as { ip_addresses_json: string | null; nameservers_json: string | null; tls_json: string | null } | undefined;

  const insp = db
    .prepare('SELECT final_url, status, http_status, page_title, visible_text_excerpt FROM website_inspections WHERE indicator_id = ? ORDER BY inspected_at DESC LIMIT 1')
    .get(indicatorId) as
    | { final_url: string | null; status: string; http_status: number | null; page_title: string | null; visible_text_excerpt: string | null }
    | undefined;

  const pay = db
    .prepare('SELECT payment_mode, public_identifier FROM payment_observations WHERE indicator_id = ?')
    .all(indicatorId) as Array<{ payment_mode: string; public_identifier: string | null }>;

  const textHash = insp?.visible_text_excerpt
    ? crypto.createHash('sha256').update(insp.visible_text_excerpt).digest('hex').slice(0, 16)
    : null;

  return {
    ips: dom?.ip_addresses_json ? JSON.parse(dom.ip_addresses_json) : [],
    nameservers: dom?.nameservers_json ? JSON.parse(dom.nameservers_json) : [],
    tlsFingerprint: dom?.tls_json ? JSON.parse(dom.tls_json)?.fingerprint256 || null : null,
    httpStatus: insp?.http_status ?? null,
    inspectionStatus: insp?.status || 'not_checked',
    finalUrl: insp?.final_url || null,
    pageTitle: insp?.page_title || null,
    contentHash: textHash,
    paymentIds: pay.map((p) => `${p.payment_mode}:${p.public_identifier || ''}`),
  };
}

export function createMonitoringJob(params: {
  indicatorId: string;
  intervalMinutes: number;
  actorUserId: string;
  actorUsername: string;
}): Record<string, unknown> {
  if (!config.monitoringEnabled) {
    throw new Error('FEATURE_DISABLED: Periodic monitoring is disabled (MONITORING_ENABLED=false) until required security controls and integrations are verified.');
  }
  const db = getDb();
  const now = new Date();
  const nextRun = new Date(now.getTime() + params.intervalMinutes * 60 * 1000).toISOString();
  const baseline = captureCurrentSnapshot(params.indicatorId);
  const jobId = crypto.randomUUID();

  db.prepare(`
    INSERT INTO monitoring_jobs (
      id, indicator_id, enabled, interval_minutes, next_run_at, last_run_at,
      baseline_json, configuration_json, created_by
    ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)
  `).run(
    jobId,
    params.indicatorId,
    params.intervalMinutes,
    nextRun,
    now.toISOString(),
    JSON.stringify(baseline),
    JSON.stringify({ watchDns: true, watchTls: true, watchContent: true, watchPayments: true }),
    params.actorUserId
  );

  db.prepare("UPDATE indicators SET intel_status = 'Under Monitoring' WHERE id = ? AND intel_status = 'New'").run(params.indicatorId);

  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'MONITORING_JOB_CREATED',
    entityType: 'monitoring_job',
    entityId: jobId,
    details: { indicatorId: params.indicatorId, intervalMinutes: params.intervalMinutes },
  });

  return { id: jobId, indicatorId: params.indicatorId, intervalMinutes: params.intervalMinutes, baseline };
}

export async function runMonitoringJobCheck(params: {
  jobId: string;
  actorUserId: string;
  actorUsername: string;
  simulatedDelta?: { field: string; newValue: unknown } | null;
}): Promise<Record<string, unknown>> {
  if (!config.monitoringEnabled) {
    throw new Error('FEATURE_DISABLED: Periodic monitoring checks are disabled (MONITORING_ENABLED=false).');
  }
  const db = getDb();
  const job = db.prepare('SELECT * FROM monitoring_jobs WHERE id = ?').get(params.jobId) as
    | { id: string; indicator_id: string; interval_minutes: number; baseline_json: string }
    | undefined;
  if (!job) throw new Error('Monitoring job not found.');

  const indicator = db.prepare('SELECT id, indicator_type, normalized_value FROM indicators WHERE id = ?').get(job.indicator_id) as {
    id: string;
    indicator_type: string;
    normalized_value: string;
  };

  if ((indicator.indicator_type === 'domain' || indicator.indicator_type === 'url') && !params.simulatedDelta) {
    try {
      await enrichDomainIndicator({
        indicatorId: indicator.id,
        actorUserId: params.actorUserId,
        actorUsername: params.actorUsername,
      });
      if (config.websiteInspectionEnabled) {
        await inspectWebsiteIndicator({
          indicatorId: indicator.id,
          actorUserId: params.actorUserId,
          actorUsername: params.actorUsername,
        });
      }
    } catch {
      // recorded inside respective observations
    }
  }

  const prevSnapshot = JSON.parse(job.baseline_json) as Record<string, unknown>;
  const currSnapshot = captureCurrentSnapshot(job.indicator_id);

  if (params.simulatedDelta) {
    currSnapshot[params.simulatedDelta.field] = params.simulatedDelta.newValue;
  }

  const diffs: string[] = [];
  for (const key of ['ips', 'nameservers', 'tlsFingerprint', 'httpStatus', 'inspectionStatus', 'contentHash', 'paymentIds']) {
    if (JSON.stringify(prevSnapshot[key]) !== JSON.stringify(currSnapshot[key])) {
      diffs.push(`${key}: ${JSON.stringify(prevSnapshot[key])} -> ${JSON.stringify(currSnapshot[key])}`);
    }
  }

  const now = new Date();
  const obsId = crypto.randomUUID();
  const changeDetected = diffs.length > 0;

  db.prepare(`
    INSERT INTO monitoring_observations (
      id, monitoring_job_id, observed_at, observation_type,
      current_value_json, previous_value_json, change_detected, evidence_item_id
    ) VALUES (?, ?, ?, 'scheduled_diff', ?, ?, ?, NULL)
  `).run(obsId, job.id, now.toISOString(), JSON.stringify(currSnapshot), JSON.stringify(prevSnapshot), changeDetected ? 1 : 0);

  let alertCreated: Record<string, unknown> | null = null;
  if (changeDetected) {
    const alertId = crypto.randomUUID();
    const title = `Baseline Change Detected on ${indicator.normalized_value}`;
    const desc = diffs.join(' | ');
    db.prepare(`
      INSERT INTO alerts (id, indicator_id, monitoring_observation_id, severity, title, description, status, created_at)
      VALUES (?, ?, ?, 'high', ?, ?, 'open', ?)
    `).run(alertId, indicator.id, obsId, title, desc, now.toISOString());

    alertCreated = { id: alertId, title, description: desc, severity: 'high' };
  }

  const nextRun = new Date(now.getTime() + job.interval_minutes * 60 * 1000).toISOString();
  db.prepare('UPDATE monitoring_jobs SET last_run_at = ?, next_run_at = ?, baseline_json = ? WHERE id = ?').run(
    now.toISOString(),
    nextRun,
    JSON.stringify(currSnapshot),
    job.id
  );

  const auditId = recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'MONITORING_CHECK_COMPLETED',
    entityType: 'monitoring_job',
    entityId: job.id,
    details: { indicatorId: indicator.id, changeDetected, diffCount: diffs.length },
  });

  if (changeDetected) {
    recordTimelineEvent({
      indicatorId: indicator.id,
      eventType: 'monitoring_changed',
      eventTime: now.toISOString(),
      actorType: 'worker',
      actorId: params.actorUsername,
      objectType: 'monitoring_observation',
      objectId: obsId,
      sourceRef: indicator.normalized_value,
      summary: `Monitoring detected ${diffs.length} change(s) on ${indicator.normalized_value}: ${diffs[0]}`,
      details: { diffs },
      auditEventId: auditId,
    });
  }

  return { observationId: obsId, changeDetected, diffs, alertCreated };
}
