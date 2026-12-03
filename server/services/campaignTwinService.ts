import crypto from 'node:crypto';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';
import { recordTimelineEvent } from './custodyTimelineService.ts';

export function proposeCampaignsFromCorrelations(params: {
  actorUserId: string;
  actorUsername: string;
}): Array<Record<string, unknown>> {
  const db = getDb();
  const now = new Date().toISOString();

  const edges = db
    .prepare('SELECT source_indicator_id, target_indicator_id, relationship_type, confidence FROM indicator_relationships')
    .all() as Array<{ source_indicator_id: string; target_indicator_id: string; relationship_type: string; confidence: number }>;

  if (edges.length === 0) return [];

  // Build adjacency list to cluster connected components
  const adj = new Map<string, Set<string>>();
  for (const e of edges) {
    if (!adj.has(e.source_indicator_id)) adj.set(e.source_indicator_id, new Set());
    if (!adj.has(e.target_indicator_id)) adj.set(e.target_indicator_id, new Set());
    adj.get(e.source_indicator_id)!.add(e.target_indicator_id);
    adj.get(e.target_indicator_id)!.add(e.source_indicator_id);
  }

  const visited = new Set<string>();
  const clusters: string[][] = [];
  for (const nodeId of adj.keys()) {
    if (visited.has(nodeId)) continue;
    const queue = [nodeId];
    const comp: string[] = [];
    visited.add(nodeId);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      comp.push(cur);
      for (const nxt of adj.get(cur) || []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    if (comp.length >= 2) clusters.push(comp);
  }

  const created: Array<Record<string, unknown>> = [];
  for (const cluster of clusters.slice(0, 5)) {
    const placeholders = cluster.map(() => '?').join(',');
    const existingMember = db
      .prepare(`SELECT campaign_id FROM campaign_memberships WHERE indicator_id IN (${placeholders}) LIMIT 1`)
      .get(...cluster) as { campaign_id: string } | undefined;
    if (existingMember) continue;

    const inds = db
      .prepare(`SELECT id, indicator_type, normalized_value, is_synthetic FROM indicators WHERE id IN (${placeholders})`)
      .all(...cluster) as Array<{ id: string; indicator_type: string; normalized_value: string; is_synthetic: number }>;

    const primaryDomain = inds.find((i) => i.indicator_type === 'domain' || i.indicator_type === 'url') || inds[0];
    const isSynthetic = inds.some((i) => i.is_synthetic === 1) ? 1 : 0;
    const campaignId = crypto.randomUUID();
    const title = `Proposed Campaign: ${primaryDomain.normalized_value} Cluster`;
    const summary = `Auto-proposed graph cluster linking ${inds.length} correlated indicators (${inds
      .slice(0, 3)
      .map((i) => i.normalized_value)
      .join(', ')}). Never auto-confirmed from shared hosting/IP alone; requires analyst review.`;

    db.prepare(`
      INSERT INTO campaigns (id, title, summary, hypothesis_status, confidence, created_by, created_at, updated_at, is_synthetic)
      VALUES (?, ?, ?, 'proposed', 0.68, ?, ?, ?, ?)
    `).run(campaignId, title, summary, params.actorUsername, now, now, isSynthetic);

    const insertMem = db.prepare(`
      INSERT INTO campaign_memberships (
        id, campaign_id, indicator_id, entity_label, entity_type, membership_type, confidence, evidence_refs_json, human_status, added_by, added_at
      ) VALUES (?, ?, ?, ?, ?, 'correlated_cluster', 0.75, ?, 'proposed', ?, ?)
    `);
    for (const ind of inds) {
      insertMem.run(
        crypto.randomUUID(),
        campaignId,
        ind.id,
        ind.normalized_value,
        ind.indicator_type,
        JSON.stringify([`indicator:${ind.id}`]),
        params.actorUsername,
        now
      );
    }

    const insertHyp = db.prepare(`
      INSERT INTO campaign_hypotheses (
        id, campaign_id, hypothesis_text, supporting_evidence_json, contradicting_evidence_json, status, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
    `);
    insertHyp.run(
      crypto.randomUUID(),
      campaignId,
      `Primary Hypothesis: ${inds.length} entities reflect a coordinated fraud lure/payment collection flow around ${primaryDomain.normalized_value}.`,
      JSON.stringify(inds.map((i) => i.normalized_value)),
      JSON.stringify(['No authoritative registrant/bank KYC attribution established yet.']),
      params.actorUsername,
      now
    );
    insertHyp.run(
      crypto.randomUUID(),
      campaignId,
      `Competing Hypothesis: Entities only overlap due to third-party payment aggregator, CDN, or unrelated victim reports.`,
      JSON.stringify(['Shared IP/NS or aggregator overlap does not prove single-actor control.']),
      JSON.stringify(['Multiple complaint co-occurrences recorded in NCRP extracts.']),
      params.actorUsername,
      now
    );

    db.prepare(`
      INSERT INTO campaign_change_events (id, campaign_id, event_type, details_json, actor_id, created_at)
      VALUES (?, ?, 'campaign_proposed', ?, ?, ?)
    `).run(crypto.randomUUID(), campaignId, JSON.stringify({ memberCount: inds.length }), params.actorUsername, now);

    const auditId = recordAuditEvent({
      actorUserId: params.actorUserId,
      actorUsername: params.actorUsername,
      action: 'CAMPAIGN_PROPOSED',
      entityType: 'campaign',
      entityId: campaignId,
      details: { title, memberCount: inds.length },
    });

    recordTimelineEvent({
      campaignId,
      indicatorId: primaryDomain.id,
      eventType: 'campaign_updated',
      eventTime: now,
      actorType: 'system',
      actorId: params.actorUsername,
      objectType: 'campaign',
      objectId: campaignId,
      summary: `${title} created with ${inds.length} linked entities and 2 competing hypotheses.`,
      details: { memberCount: inds.length },
      auditEventId: auditId,
    });

    created.push({ id: campaignId, title, memberCount: inds.length, hypothesisStatus: 'proposed' });
  }

  return created;
}

export function createManualCampaign(params: {
  title: string;
  summary: string;
  indicatorIds: string[];
  initialHypothesis?: string;
  actorUserId: string;
  actorUsername: string;
}): Record<string, unknown> {
  const db = getDb();
  const now = new Date().toISOString();
  const campaignId = crypto.randomUUID();

  db.prepare(`
    INSERT INTO campaigns (id, title, summary, hypothesis_status, confidence, created_by, created_at, updated_at, is_synthetic)
    VALUES (?, ?, ?, 'proposed', 0.55, ?, ?, ?, 0)
  `).run(campaignId, params.title.trim(), params.summary.trim(), params.actorUsername, now, now);

  const insertMem = db.prepare(`
    INSERT INTO campaign_memberships (
      id, campaign_id, indicator_id, entity_label, entity_type, membership_type, confidence, evidence_refs_json, human_status, added_by, added_at
    ) VALUES (?, ?, ?, ?, ?, 'analyst_linked', 0.85, ?, 'proposed', ?, ?)
  `);

  for (const indId of params.indicatorIds) {
    const ind = db.prepare('SELECT id, indicator_type, normalized_value FROM indicators WHERE id = ?').get(indId) as
      | { id: string; indicator_type: string; normalized_value: string }
      | undefined;
    if (ind) {
      insertMem.run(
        crypto.randomUUID(),
        campaignId,
        ind.id,
        ind.normalized_value,
        ind.indicator_type,
        JSON.stringify([`indicator:${ind.id}`]),
        params.actorUsername,
        now
      );
    }
  }

  if (params.initialHypothesis) {
    db.prepare(`
      INSERT INTO campaign_hypotheses (
        id, campaign_id, hypothesis_text, supporting_evidence_json, contradicting_evidence_json, status, created_by, created_at
      ) VALUES (?, ?, ?, ?, '[]', 'active', ?, ?)
    `).run(crypto.randomUUID(), campaignId, params.initialHypothesis, JSON.stringify(params.indicatorIds), params.actorUsername, now);
  }

  db.prepare(`
    INSERT INTO campaign_change_events (id, campaign_id, event_type, details_json, actor_id, created_at)
    VALUES (?, ?, 'campaign_created', ?, ?, ?)
  `).run(crypto.randomUUID(), campaignId, JSON.stringify({ memberCount: params.indicatorIds.length }), params.actorUsername, now);

  const auditId = recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'CAMPAIGN_CREATED',
    entityType: 'campaign',
    entityId: campaignId,
    details: { title: params.title.trim(), memberCount: params.indicatorIds.length },
  });

  recordTimelineEvent({
    campaignId,
    eventType: 'campaign_updated',
    eventTime: now,
    actorType: 'analyst',
    actorId: params.actorUsername,
    objectType: 'campaign',
    objectId: campaignId,
    summary: `Proposed campaign "${params.title.trim()}" created manually (${params.indicatorIds.length} member(s)).`,
    details: { indicatorCount: params.indicatorIds.length },
    auditEventId: auditId,
  });

  return { id: campaignId, title: params.title.trim(), hypothesisStatus: 'proposed' };
}

export function getCampaignDetail(campaignId: string): Record<string, unknown> | null {
  const db = getDb();
  const campaign = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(campaignId) as Record<string, unknown> | undefined;
  if (!campaign) return null;

  const memberships = db
    .prepare(`
      SELECT cm.*, i.intel_status,
        (SELECT normalized_score FROM risk_assessments ra WHERE ra.indicator_id = cm.indicator_id AND ra.assessment_type = 'website' ORDER BY assessed_at DESC LIMIT 1) as risk_score,
        (SELECT risk_level FROM risk_assessments ra WHERE ra.indicator_id = cm.indicator_id AND ra.assessment_type = 'website' ORDER BY assessed_at DESC LIMIT 1) as risk_level
      FROM campaign_memberships cm
      LEFT JOIN indicators i ON i.id = cm.indicator_id
      WHERE cm.campaign_id = ?
      ORDER BY cm.added_at DESC
    `)
    .all(campaignId) as Array<{ indicator_id: string | null }>;

  const hypotheses = db
    .prepare('SELECT * FROM campaign_hypotheses WHERE campaign_id = ? ORDER BY created_at DESC')
    .all(campaignId);

  const changeEvents = db
    .prepare('SELECT * FROM campaign_change_events WHERE campaign_id = ? ORDER BY created_at DESC')
    .all(campaignId);

  const indIds = memberships.map((m) => m.indicator_id).filter(Boolean) as string[];
  let evidenceGallery: Array<Record<string, unknown>> = [];
  let monitoringChanges: Array<Record<string, unknown>> = [];
  let timeline: Array<Record<string, unknown>> = [];

  if (indIds.length > 0) {
    const placeholders = indIds.map(() => '?').join(',');
    evidenceGallery = db
      .prepare(
        `SELECT id, indicator_id, evidence_type, original_filename, mime_type, sha256, acquired_at FROM evidence_items WHERE indicator_id IN (${placeholders}) ORDER BY acquired_at DESC LIMIT 20`
      )
      .all(...indIds) as Array<Record<string, unknown>>;

    monitoringChanges = db
      .prepare(`
        SELECT mo.*, mj.indicator_id
        FROM monitoring_observations mo
        JOIN monitoring_jobs mj ON mj.id = mo.monitoring_job_id
        WHERE mj.indicator_id IN (${placeholders}) AND mo.change_detected = 1
        ORDER BY mo.observed_at DESC LIMIT 15
      `)
      .all(...indIds) as Array<Record<string, unknown>>;

    timeline = db
      .prepare(
        `SELECT * FROM timeline_events WHERE campaign_id = ? OR indicator_id IN (${placeholders}) ORDER BY event_time DESC LIMIT 50`
      )
      .all(campaignId, ...indIds) as Array<Record<string, unknown>>;
  } else {
    timeline = db
      .prepare('SELECT * FROM timeline_events WHERE campaign_id = ? ORDER BY event_time DESC LIMIT 50')
      .all(campaignId) as Array<Record<string, unknown>>;
  }

  return {
    campaign,
    memberships,
    hypotheses,
    changeEvents,
    evidenceGallery,
    monitoringChanges,
    timeline,
  };
}

export function addCampaignMember(params: {
  campaignId: string;
  indicatorId: string;
  membershipType: string;
  confidence: number;
  actorUserId: string;
  actorUsername: string;
}): Record<string, unknown> {
  const db = getDb();
  const ind = db.prepare('SELECT id, indicator_type, normalized_value FROM indicators WHERE id = ?').get(params.indicatorId) as
    | { id: string; indicator_type: string; normalized_value: string }
    | undefined;
  if (!ind) throw new Error('Indicator not found.');

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO campaign_memberships (
      id, campaign_id, indicator_id, entity_label, entity_type, membership_type, confidence, evidence_refs_json, human_status, added_by, added_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?)
  `).run(
    id,
    params.campaignId,
    ind.id,
    ind.normalized_value,
    ind.indicator_type,
    params.membershipType,
    params.confidence,
    JSON.stringify([`indicator:${ind.id}`]),
    params.actorUsername,
    now
  );

  db.prepare(`
    INSERT INTO campaign_change_events (id, campaign_id, event_type, details_json, actor_id, created_at)
    VALUES (?, ?, 'member_added', ?, ?, ?)
  `).run(crypto.randomUUID(), params.campaignId, JSON.stringify({ indicatorId: ind.id, label: ind.normalized_value }), params.actorUsername, now);

  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(now, params.campaignId);

  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'CAMPAIGN_MEMBER_ADDED',
    entityType: 'campaign',
    entityId: params.campaignId,
    details: { indicatorId: ind.id },
  });

  return { id, entityLabel: ind.normalized_value };
}

export function addCampaignHypothesis(params: {
  campaignId: string;
  hypothesisText: string;
  supportingEvidence: string[];
  contradictingEvidence: string[];
  actorUserId: string;
  actorUsername: string;
}): Record<string, unknown> {
  const db = getDb();
  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  db.prepare(`
    INSERT INTO campaign_hypotheses (
      id, campaign_id, hypothesis_text, supporting_evidence_json, contradicting_evidence_json, status, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
  `).run(
    id,
    params.campaignId,
    params.hypothesisText,
    JSON.stringify(params.supportingEvidence),
    JSON.stringify(params.contradictingEvidence),
    params.actorUsername,
    now
  );

  db.prepare(`
    INSERT INTO campaign_change_events (id, campaign_id, event_type, details_json, actor_id, created_at)
    VALUES (?, ?, 'hypothesis_added', ?, ?, ?)
  `).run(crypto.randomUUID(), params.campaignId, JSON.stringify({ hypothesisId: id }), params.actorUsername, now);

  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(now, params.campaignId);

  recordTimelineEvent({
    campaignId: params.campaignId,
    eventType: 'campaign_updated',
    eventTime: now,
    actorType: 'analyst',
    actorId: params.actorUsername,
    objectType: 'campaign_hypothesis',
    objectId: id,
    summary: `Added hypothesis to campaign: ${params.hypothesisText.slice(0, 120)}`,
  });

  return { id };
}

export function reviewCampaignStatus(params: {
  campaignId: string;
  decision: 'analyst_confirmed' | 'rejected' | 'proposed';
  confidence?: number;
  note?: string;
  actorUserId: string;
  actorUsername: string;
}): { ok: boolean } {
  const db = getDb();
  const camp = db.prepare('SELECT id, title FROM campaigns WHERE id = ?').get(params.campaignId) as { id: string; title: string } | undefined;
  if (!camp) throw new Error('Campaign not found.');

  const now = new Date().toISOString();
  db.prepare('UPDATE campaigns SET hypothesis_status = ?, confidence = COALESCE(?, confidence), updated_at = ? WHERE id = ?').run(
    params.decision,
    params.confidence ?? null,
    now,
    params.campaignId
  );

  db.prepare(`
    INSERT INTO campaign_change_events (id, campaign_id, event_type, details_json, actor_id, created_at)
    VALUES (?, ?, 'campaign_reviewed', ?, ?, ?)
  `).run(crypto.randomUUID(), params.campaignId, JSON.stringify({ decision: params.decision, note: params.note || '' }), params.actorUsername, now);

  const auditId = recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'CAMPAIGN_REVIEWED',
    entityType: 'campaign',
    entityId: params.campaignId,
    details: { decision: params.decision, note: params.note || '' },
  });

  recordTimelineEvent({
    campaignId: params.campaignId,
    eventType: 'campaign_updated',
    eventTime: now,
    actorType: 'analyst',
    actorId: params.actorUsername,
    objectType: 'campaign',
    objectId: params.campaignId,
    summary: `Campaign "${camp.title}" status updated to ${params.decision}. ${params.note || ''}`.trim(),
    auditEventId: auditId,
  });

  return { ok: true };
}

export function splitCampaign(params: {
  sourceCampaignId: string;
  memberIdsToSplit: string[];
  newTitle: string;
  reason: string;
  actorUserId: string;
  actorUsername: string;
}): Record<string, unknown> {
  const db = getDb();
  const src = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(params.sourceCampaignId) as { id: string; title: string } | undefined;
  if (!src) throw new Error('Source campaign not found.');
  if (params.memberIdsToSplit.length === 0) throw new Error('Select at least one member entity to split.');

  const now = new Date().toISOString();
  const newCampaignId = crypto.randomUUID();

  db.prepare(`
    INSERT INTO campaigns (id, title, summary, hypothesis_status, confidence, created_by, created_at, updated_at, is_synthetic)
    VALUES (?, ?, ?, 'proposed', 0.55, ?, ?, ?, 0)
  `).run(
    newCampaignId,
    params.newTitle.trim(),
    `Split from "${src.title}": ${params.reason}`,
    params.actorUsername,
    now,
    now
  );

  const placeholders = params.memberIdsToSplit.map(() => '?').join(',');
  db.prepare(`UPDATE campaign_memberships SET campaign_id = ? WHERE campaign_id = ? AND id IN (${placeholders})`).run(
    newCampaignId,
    params.sourceCampaignId,
    ...params.memberIdsToSplit
  );

  db.prepare(`
    INSERT INTO campaign_change_events (id, campaign_id, event_type, details_json, actor_id, created_at)
    VALUES (?, ?, 'campaign_split_source', ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    params.sourceCampaignId,
    JSON.stringify({ movedMembers: params.memberIdsToSplit.length, targetCampaignId: newCampaignId, reason: params.reason }),
    params.actorUsername,
    now
  );

  db.prepare(`
    INSERT INTO campaign_change_events (id, campaign_id, event_type, details_json, actor_id, created_at)
    VALUES (?, ?, 'campaign_split_created', ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    newCampaignId,
    JSON.stringify({ sourceCampaignId: params.sourceCampaignId, reason: params.reason }),
    params.actorUsername,
    now
  );

  const auditId = recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'CAMPAIGN_SPLIT',
    entityType: 'campaign',
    entityId: params.sourceCampaignId,
    details: { newCampaignId, movedMembers: params.memberIdsToSplit.length, reason: params.reason },
  });

  recordTimelineEvent({
    campaignId: newCampaignId,
    eventType: 'campaign_updated',
    eventTime: now,
    actorType: 'analyst',
    actorId: params.actorUsername,
    objectType: 'campaign',
    objectId: newCampaignId,
    summary: `Split ${params.memberIdsToSplit.length} entity(ies) from "${src.title}" into "${params.newTitle.trim()}".`,
    auditEventId: auditId,
  });

  return { newCampaignId, movedMembers: params.memberIdsToSplit.length };
}

export function mergeCampaigns(params: {
  sourceCampaignId: string;
  targetCampaignId: string;
  reason: string;
  actorUserId: string;
  actorUsername: string;
}): { ok: boolean } {
  if (params.sourceCampaignId === params.targetCampaignId) {
    throw new Error('Cannot merge a campaign into itself.');
  }
  const db = getDb();
  const src = db.prepare('SELECT id, title FROM campaigns WHERE id = ?').get(params.sourceCampaignId) as { id: string; title: string } | undefined;
  const tgt = db.prepare('SELECT id, title FROM campaigns WHERE id = ?').get(params.targetCampaignId) as { id: string; title: string } | undefined;
  if (!src || !tgt) throw new Error('Both source and target campaigns must exist.');

  const now = new Date().toISOString();
  db.prepare('UPDATE campaign_memberships SET campaign_id = ? WHERE campaign_id = ?').run(params.targetCampaignId, params.sourceCampaignId);
  db.prepare('UPDATE campaign_hypotheses SET campaign_id = ? WHERE campaign_id = ?').run(params.targetCampaignId, params.sourceCampaignId);
  db.prepare("UPDATE campaigns SET hypothesis_status = 'merged', updated_at = ? WHERE id = ?").run(now, params.sourceCampaignId);
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(now, params.targetCampaignId);

  db.prepare(`
    INSERT INTO campaign_change_events (id, campaign_id, event_type, details_json, actor_id, created_at)
    VALUES (?, ?, 'campaign_merged', ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    params.targetCampaignId,
    JSON.stringify({ mergedFromId: src.id, mergedFromTitle: src.title, reason: params.reason }),
    params.actorUsername,
    now
  );

  const auditId = recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'CAMPAIGN_MERGED',
    entityType: 'campaign',
    entityId: params.targetCampaignId,
    details: { sourceCampaignId: src.id, reason: params.reason },
  });

  recordTimelineEvent({
    campaignId: params.targetCampaignId,
    eventType: 'campaign_updated',
    eventTime: now,
    actorType: 'analyst',
    actorId: params.actorUsername,
    objectType: 'campaign',
    objectId: params.targetCampaignId,
    summary: `Merged campaign "${src.title}" into "${tgt.title}": ${params.reason}`,
    auditEventId: auditId,
  });

  return { ok: true };
}
