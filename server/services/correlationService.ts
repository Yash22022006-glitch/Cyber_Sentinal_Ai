import crypto from 'node:crypto';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';

const PROTECTED_REFERENCE_DOMAINS = [
  'sbi.co.in',
  'onlinesbi.sbi',
  'hdfcbank.com',
  'icicibank.com',
  'axisbank.com',
  'rbi.org.in',
  'npci.org.in',
  'uidai.gov.in',
  'incometax.gov.in',
  'cybercrime.gov.in',
  'tnpolice.gov.in',
  'eservices.tn.gov.in',
  'irctc.co.in',
  'epfindia.gov.in',
  'indiapost.gov.in',
  'amazon.in',
  'flipkart.com',
  'paytm.com',
  'phonepe.com',
];

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function secondLevelLabel(domain: string): string {
  const parts = domain.toLowerCase().split('.');
  return parts[0] || domain.toLowerCase();
}

export function correlateIndicator(indicatorId: string): {
  matchesCreated: number;
  relationshipsCreated: number;
  intelStatus: string;
} {
  const db = getDb();
  const now = new Date().toISOString();
  const indicator = db.prepare('SELECT * FROM indicators WHERE id = ?').get(indicatorId) as
    | {
        id: string;
        indicator_type: string;
        normalized_value: string;
        canonical_value: string | null;
        intel_status: string;
      }
    | undefined;

  if (!indicator) {
    return { matchesCreated: 0, relationshipsCreated: 0, intelStatus: 'Unknown / Not Checked' };
  }

  let matchesCreated = 0;
  let relationshipsCreated = 0;
  let intelStatus = indicator.intel_status || 'New';

  const localSource = db
    .prepare("SELECT id FROM intelligence_sources WHERE source_type = 'internal_db' LIMIT 1")
    .get() as { id: string } | undefined;

  // 1. Check repeated complaints for same indicator
  const complaintCount = (
    db.prepare('SELECT COUNT(DISTINCT complaint_id) as c FROM complaint_indicators WHERE indicator_id = ?').get(indicatorId) as {
      c: number;
    }
  ).c;

  if (complaintCount > 1) {
    if (intelStatus === 'New') intelStatus = 'Previously Reported';
    const existingRepeat = db
      .prepare("SELECT id FROM intelligence_matches WHERE indicator_id = ? AND match_type = 'exact_repeated_complaint'")
      .get(indicatorId);
    if (!existingRepeat) {
      db.prepare(`
        INSERT INTO intelligence_matches (
          id, indicator_id, source_id, match_status, match_type, matched_value,
          reason, confidence, source_reference, is_synthetic, observed_at
        ) VALUES (?, ?, ?, 'Reported', 'exact_repeated_complaint', ?, ?, 1.0, 'local_complaints_db', 0, ?)
      `).run(
        crypto.randomUUID(),
        indicatorId,
        localSource?.id || null,
        indicator.normalized_value,
        `Exact indicator appears across ${complaintCount} NCRP complaint records.`,
        now
      );
      matchesCreated += 1;
    }
  }

  // 2. Check internal watchlist / synthetic watchlist
  const watchlistHit = db
    .prepare('SELECT * FROM known_internal_watchlist WHERE indicator_type = ? AND normalized_value = ?')
    .get(indicator.indicator_type, indicator.normalized_value) as
    | {
        id: string;
        status: string;
        category: string;
        reason: string;
        source_reference: string;
        is_synthetic: number;
      }
    | undefined;

  if (watchlistHit) {
    const matchStatus = watchlistHit.status === 'Blacklisted' ? 'Confirmed Blacklisted' : watchlistHit.status;
    if (watchlistHit.status === 'Blacklisted') intelStatus = 'Blacklisted';
    else if (watchlistHit.status === 'Whitelisted') intelStatus = 'Whitelisted or Benign';

    const existingWl = db
      .prepare("SELECT id FROM intelligence_matches WHERE indicator_id = ? AND source_reference = ?")
      .get(indicatorId, watchlistHit.source_reference);
    if (!existingWl) {
      db.prepare(`
        INSERT INTO intelligence_matches (
          id, indicator_id, source_id, match_status, match_type, matched_value,
          reason, confidence, source_reference, is_synthetic, observed_at
        ) VALUES (?, ?, ?, ?, 'exact_watchlist', ?, ?, 0.98, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        indicatorId,
        localSource?.id || null,
        matchStatus,
        indicator.normalized_value,
        `${watchlistHit.reason} (Category: ${watchlistHit.category})`,
        watchlistHit.source_reference,
        watchlistHit.is_synthetic,
        now
      );
      matchesCreated += 1;
    }
  }

  // 3. Look-alike / typo / TLD similarity for domain indicators (never marked exact!)
  if (indicator.indicator_type === 'domain') {
    const targetDom = indicator.normalized_value;
    const targetSld = secondLevelLabel(targetDom);

    for (const refDom of PROTECTED_REFERENCE_DOMAINS) {
      if (targetDom === refDom) continue;
      const refSld = secondLevelLabel(refDom);
      const distFull = levenshtein(targetDom, refDom);
      const distSld = levenshtein(targetSld, refSld);
      const containsBrand =
        refSld.length >= 3 &&
        (targetDom.includes(`${refSld}-`) || targetDom.includes(`-${refSld}`) || (targetSld.includes(refSld) && targetDom !== refDom));

      if (distFull <= 2 || distSld <= 1 || containsBrand) {
        const method = containsBrand ? 'brand_keyword_affix_similarity' : 'levenshtein_lookalike';
        const conf = containsBrand ? 0.86 : 0.81;
        const existingFuzzy = db
          .prepare("SELECT id FROM intelligence_matches WHERE indicator_id = ? AND match_type = 'fuzzy_lookalike' AND matched_value = ?")
          .get(indicatorId, refDom);
        if (!existingFuzzy) {
          db.prepare(`
            INSERT INTO intelligence_matches (
              id, indicator_id, source_id, match_status, match_type, matched_value,
              reason, confidence, source_reference, is_synthetic, observed_at
            ) VALUES (?, ?, ?, 'Suspected', 'fuzzy_lookalike', ?, ?, ?, ?, 0, ?)
          `).run(
            crypto.randomUUID(),
            indicatorId,
            localSource?.id || null,
            refDom,
            `Look-alike candidate (${method}) resembling protected entity ${refDom}. Requires human verification; never treated as exact match.`,
            conf,
            'protected_brand_reference_list',
            now
          );
          matchesCreated += 1;
        }
      }
    }
  }

  // 4. Co-occurrence relationships with other indicators in the same complaints
  const coIndicators = db
    .prepare(`
      SELECT DISTINCT ci2.indicator_id, c.complaint_id_external
      FROM complaint_indicators ci1
      JOIN complaint_indicators ci2 ON ci1.complaint_id = ci2.complaint_id AND ci1.indicator_id != ci2.indicator_id
      JOIN complaints c ON c.id = ci1.complaint_id
      WHERE ci1.indicator_id = ?
    `)
    .all(indicatorId) as Array<{ indicator_id: string; complaint_id_external: string }>;

  for (const co of coIndicators) {
    const [a, b] = [indicatorId, co.indicator_id].sort();
    const exists = db
      .prepare(
        "SELECT id FROM indicator_relationships WHERE source_indicator_id = ? AND target_indicator_id = ? AND relationship_type = 'complaint_co_occurrence'"
      )
      .get(a, b);
    if (!exists) {
      db.prepare(`
        INSERT INTO indicator_relationships (
          id, source_indicator_id, target_indicator_id, relationship_type, match_basis,
          evidence_reference, confidence, observed_at, explanation, match_kind, source_type, human_status
        ) VALUES (?, ?, ?, 'complaint_co_occurrence', 'exact_complaint_link', ?, 0.95, ?, ?, 'exact', 'ncrp_complaint', 'pending')
      `).run(
        crypto.randomUUID(),
        a,
        b,
        co.complaint_id_external,
        now,
        `Both indicators extracted from complaint ${co.complaint_id_external}.`
      );
      relationshipsCreated += 1;
    }
  }

  // 5. Shared domain/URL link
  if (indicator.indicator_type === 'url') {
    try {
      const host = new URL(indicator.normalized_value).hostname.toLowerCase().replace(/^www\./, '');
      const domRow = db
        .prepare("SELECT id FROM indicators WHERE indicator_type = 'domain' AND normalized_value = ?")
        .get(host) as { id: string } | undefined;
      if (domRow) {
        const exists = db
          .prepare(
            "SELECT id FROM indicator_relationships WHERE source_indicator_id = ? AND target_indicator_id = ? AND relationship_type = 'hosts_url'"
          )
          .get(domRow.id, indicatorId);
        if (!exists) {
          db.prepare(`
            INSERT INTO indicator_relationships (
              id, source_indicator_id, target_indicator_id, relationship_type, match_basis,
              evidence_reference, confidence, observed_at, explanation, match_kind, source_type, human_status
            ) VALUES (?, ?, ?, 'hosts_url', 'exact_hostname', ?, 1.0, ?, ?, 'deterministic', 'url_parser', 'pending')
          `).run(
            crypto.randomUUID(),
            domRow.id,
            indicatorId,
            host,
            now,
            `URL resolves under domain ${host}.`
          );
          relationshipsCreated += 1;
        }
      }
    } catch {
      // ignore
    }
  }

  db.prepare('UPDATE indicators SET intel_status = ?, last_seen_at = ? WHERE id = ?').run(intelStatus, now, indicatorId);
  return { matchesCreated, relationshipsCreated, intelStatus };
}

export function correlateSharedInfrastructure(indicatorId: string): number {
  const db = getDb();
  const now = new Date().toISOString();
  const latestObs = db
    .prepare('SELECT * FROM domain_observations WHERE indicator_id = ? ORDER BY observed_at DESC LIMIT 1')
    .get(indicatorId) as
    | {
        ip_addresses_json: string | null;
        nameservers_json: string | null;
        tls_json: string | null;
      }
    | undefined;

  if (!latestObs) return 0;

  const myIps: string[] = latestObs.ip_addresses_json ? JSON.parse(latestObs.ip_addresses_json) : [];
  const myNs: string[] = latestObs.nameservers_json ? JSON.parse(latestObs.nameservers_json) : [];
  let created = 0;

  const others = db
    .prepare('SELECT indicator_id, ip_addresses_json, nameservers_json FROM domain_observations WHERE indicator_id != ?')
    .all(indicatorId) as Array<{
    indicator_id: string;
    ip_addresses_json: string | null;
    nameservers_json: string | null;
  }>;

  for (const other of others) {
    const otherIps: string[] = other.ip_addresses_json ? JSON.parse(other.ip_addresses_json) : [];
    const otherNs: string[] = other.nameservers_json ? JSON.parse(other.nameservers_json) : [];

    const sharedIp = myIps.find((ip) => otherIps.includes(ip));
    if (sharedIp) {
      const [a, b] = [indicatorId, other.indicator_id].sort();
      const exists = db
        .prepare(
          "SELECT id FROM indicator_relationships WHERE source_indicator_id = ? AND target_indicator_id = ? AND relationship_type = 'shared_ip'"
        )
        .get(a, b);
      if (!exists) {
        db.prepare(`
          INSERT INTO indicator_relationships (
            id, source_indicator_id, target_indicator_id, relationship_type, match_basis,
            evidence_reference, confidence, observed_at, explanation, match_kind, source_type, human_status
          ) VALUES (?, ?, ?, 'shared_ip', 'dns_a_record', ?, 0.72, ?, ?, 'inferred', 'dns_enrichment', 'pending')
        `).run(
          crypto.randomUUID(),
          a,
          b,
          sharedIp,
          now,
          `Both domains resolved to IP ${sharedIp}. Shared hosting IP is an investigative lead, not proof of common ownership.`
        );
        created += 1;
      }
    }

    const sharedNs = myNs.find((ns) => otherNs.includes(ns));
    if (sharedNs) {
      const [a, b] = [indicatorId, other.indicator_id].sort();
      const exists = db
        .prepare(
          "SELECT id FROM indicator_relationships WHERE source_indicator_id = ? AND target_indicator_id = ? AND relationship_type = 'shared_nameserver'"
        )
        .get(a, b);
      if (!exists) {
        db.prepare(`
          INSERT INTO indicator_relationships (
            id, source_indicator_id, target_indicator_id, relationship_type, match_basis,
            evidence_reference, confidence, observed_at, explanation, match_kind, source_type, human_status
          ) VALUES (?, ?, ?, 'shared_nameserver', 'dns_ns_record', ?, 0.65, ?, ?, 'inferred', 'dns_enrichment', 'pending')
        `).run(
          crypto.randomUUID(),
          a,
          b,
          sharedNs,
          now,
          `Both domains use nameserver ${sharedNs}. Shared DNS infrastructure is a contextual lead only.`
        );
        created += 1;
      }
    }
  }

  return created;
}

export interface CrossCaseMatch {
  identifier: string;
  matchedCaseId: string;
  matchedCrimeNumber: string;
  recordType: string;
  filename: string;
  rowNumber: number;
}

export function findCrossCaseConnections(caseId: string): CrossCaseMatch[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT DISTINCT
        r1.primary_identifier AS identifier,
        c2.id AS matchedCaseId,
        c2.crime_number AS matchedCrimeNumber,
        r2.record_type AS recordType,
        f2.filename AS filename,
        r2.row_number AS rowNumber
      FROM case_records r1
      JOIN case_records r2
        ON r1.primary_identifier IS NOT NULL
        AND r1.primary_identifier != ''
        AND (r1.primary_identifier = r2.primary_identifier OR r1.primary_identifier = r2.secondary_identifier)
      JOIN cases c2 ON c2.id = r2.case_id
      JOIN case_files f2 ON f2.id = r2.case_file_id
      WHERE r1.case_id = ? AND r2.case_id != ?
      LIMIT 50
    `)
    .all(caseId, caseId) as CrossCaseMatch[];
  return rows;
}

export function getGraphNeighborhood(params: {
  entityId?: string;
  depth?: number;
  relationshipTypes?: string[];
  minConfidence?: number;
  humanStatus?: string;
}): {
  nodes: Array<Record<string, unknown>>;
  edges: Array<Record<string, unknown>>;
  fuzzyMatches: Array<Record<string, unknown>>;
} {
  const db = getDb();
  const depth = Math.min(3, Math.max(1, params.depth || 2));
  const minConf = params.minConfidence ?? 0;

  let allEdges = db
    .prepare(`
      SELECT id, source_indicator_id, target_indicator_id, relationship_type, match_basis,
             evidence_reference, confidence, observed_at, explanation,
             COALESCE(match_kind, 'deterministic') as match_kind,
             COALESCE(source_type, 'correlation_engine') as source_type,
             COALESCE(human_status, 'pending') as human_status,
             reviewed_by, reviewed_at
      FROM indicator_relationships
      WHERE confidence >= ?
      ORDER BY observed_at DESC
      LIMIT 400
    `)
    .all(minConf) as Array<{
    id: string;
    source_indicator_id: string;
    target_indicator_id: string;
    relationship_type: string;
    human_status: string;
  }>;

  if (params.relationshipTypes && params.relationshipTypes.length > 0) {
    const allowed = new Set(params.relationshipTypes);
    allEdges = allEdges.filter((e) => allowed.has(e.relationship_type));
  }
  if (params.humanStatus && params.humanStatus !== 'all') {
    allEdges = allEdges.filter((e) => e.human_status === params.humanStatus);
  }

  let selectedEdges = allEdges;
  const nodeIds = new Set<string>();

  if (params.entityId) {
    nodeIds.add(params.entityId);
    for (let hop = 0; hop < depth; hop += 1) {
      for (const e of allEdges) {
        if (nodeIds.has(e.source_indicator_id) || nodeIds.has(e.target_indicator_id)) {
          nodeIds.add(e.source_indicator_id);
          nodeIds.add(e.target_indicator_id);
        }
      }
    }
    selectedEdges = allEdges.filter(
      (e) => nodeIds.has(e.source_indicator_id) && nodeIds.has(e.target_indicator_id)
    );
  }

  const allNodes = db
    .prepare(`
      SELECT i.id, i.indicator_type, i.normalized_value, i.intel_status,
        (SELECT risk_level FROM risk_assessments ra WHERE ra.indicator_id = i.id AND ra.assessment_type = 'website' ORDER BY assessed_at DESC LIMIT 1) as risk_level,
        (SELECT COUNT(DISTINCT complaint_id) FROM complaint_indicators ci WHERE ci.indicator_id = i.id) as complaint_count,
        (SELECT COUNT(*) FROM campaign_memberships cm WHERE cm.indicator_id = i.id) as campaign_count
      FROM indicators i
      ORDER BY i.last_seen_at DESC
      LIMIT 150
    `)
    .all() as Array<{ id: string }>;

  const nodes = params.entityId ? allNodes.filter((n) => nodeIds.has(n.id)) : allNodes;

  const fuzzyMatches = db
    .prepare(`
      SELECT im.id, im.indicator_id, i.normalized_value as source_value, im.matched_value as target_label,
             im.match_type, im.confidence, im.reason, im.observed_at
      FROM intelligence_matches im
      JOIN indicators i ON i.id = im.indicator_id
      WHERE im.match_type = 'fuzzy_lookalike'
    `)
    .all() as Array<Record<string, unknown>>;

  return { nodes, edges: selectedEdges, fuzzyMatches };
}

export function reviewGraphRelationship(params: {
  relationshipId: string;
  humanStatus: 'analyst_confirmed' | 'rejected' | 'pending';
  actorUserId: string;
  actorUsername: string;
}): { ok: boolean } {
  const db = getDb();
  const rel = db.prepare('SELECT id FROM indicator_relationships WHERE id = ?').get(params.relationshipId);
  if (!rel) throw new Error('Graph relationship not found.');
  const now = new Date().toISOString();
  db.prepare('UPDATE indicator_relationships SET human_status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?').run(
    params.humanStatus,
    params.actorUsername,
    now,
    params.relationshipId
  );
  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'GRAPH_RELATIONSHIP_REVIEWED',
    entityType: 'indicator_relationship',
    entityId: params.relationshipId,
    details: { humanStatus: params.humanStatus },
  });
  return { ok: true };
}

