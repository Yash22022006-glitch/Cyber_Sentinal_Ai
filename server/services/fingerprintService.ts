import crypto from 'node:crypto';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';
import { recordTimelineEvent } from './custodyTimelineService.ts';
import { enrichDomainIndicator } from './domainIntelService.ts';

export interface NormalizedFingerprint {
  domain: string;
  ipSet: string[];
  asnOrg: string | null;
  cdnHint: string | null;
  nameservers: string[];
  mxHosts: string[];
  tlsIssuer: string | null;
  tlsFingerprint256: string | null;
  tlsSubjectCn: string | null;
  registrar: string | null;
  httpStatus: number | null;
  redirectTargets: string[];
  pageLayoutHash: string | null;
  sourceStatuses: {
    dns: string;
    rdap: string;
    tls: string;
    passiveDnsHistorical: string;
  };
}

function stableHash(obj: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

export async function captureInfrastructureFingerprint(params: {
  indicatorId: string;
  actorUserId: string;
  actorUsername: string;
  refreshEnrichment?: boolean;
}): Promise<Record<string, unknown>> {
  const db = getDb();
  const indicator = db.prepare('SELECT id, indicator_type, normalized_value FROM indicators WHERE id = ?').get(params.indicatorId) as
    | { id: string; indicator_type: string; normalized_value: string }
    | undefined;
  if (!indicator) throw new Error('Indicator not found.');

  let domain = indicator.normalized_value;
  if (indicator.indicator_type === 'url') {
    domain = new URL(indicator.normalized_value).hostname.toLowerCase().replace(/^www\./, '');
  } else if (indicator.indicator_type !== 'domain') {
    throw new Error('Infrastructure fingerprinting applies only to domain or URL indicators.');
  }

  if (params.refreshEnrichment) {
    try {
      await enrichDomainIndicator({
        indicatorId: indicator.id,
        actorUserId: params.actorUserId,
        actorUsername: params.actorUsername,
      });
    } catch {
      // Latest cached or unavailable state is recorded in domain_observations
    }
  }

  const domObs = db
    .prepare('SELECT * FROM domain_observations WHERE indicator_id = ? ORDER BY observed_at DESC LIMIT 1')
    .get(indicator.id) as
    | {
        id: string;
        observed_at: string;
        lookup_status: string;
        rdap_json: string | null;
        dns_json: string | null;
        ip_addresses_json: string | null;
        nameservers_json: string | null;
        mx_json: string | null;
        asn_json: string | null;
        hosting_json: string | null;
        tls_json: string | null;
      }
    | undefined;

  const webObs = db
    .prepare('SELECT * FROM website_inspections WHERE indicator_id = ? ORDER BY inspected_at DESC LIMIT 1')
    .get(indicator.id) as
    | {
        id: string;
        final_url: string | null;
        redirect_chain_json: string;
        http_status: number | null;
        detected_elements_json: string;
      }
    | undefined;

  const rdapParsed = domObs?.rdap_json ? JSON.parse(domObs.rdap_json) : null;
  const dnsParsed = domObs?.dns_json ? JSON.parse(domObs.dns_json) : null;
  const ips: string[] = (domObs?.ip_addresses_json ? JSON.parse(domObs.ip_addresses_json) : []).slice().sort();
  const nameservers: string[] = (domObs?.nameservers_json ? JSON.parse(domObs.nameservers_json) : []).slice().sort();
  const mxParsed: Array<{ exchange?: string }> = domObs?.mx_json ? JSON.parse(domObs.mx_json) : [];
  const mxHosts = mxParsed.map((m) => String(m.exchange || '').toLowerCase()).filter(Boolean).sort();
  const hostingParsed = domObs?.hosting_json ? JSON.parse(domObs.hosting_json) : null;
  const asnParsed = domObs?.asn_json ? JSON.parse(domObs.asn_json) : null;
  const tlsParsed = domObs?.tls_json ? JSON.parse(domObs.tls_json) : null;
  const redirects: string[] = webObs?.redirect_chain_json ? JSON.parse(webObs.redirect_chain_json) : [];
  const webElems = webObs?.detected_elements_json ? JSON.parse(webObs.detected_elements_json) : null;

  const normalized: NormalizedFingerprint = {
    domain,
    ipSet: ips,
    asnOrg: asnParsed?.org || null,
    cdnHint: hostingParsed?.cdnHint || null,
    nameservers,
    mxHosts,
    tlsIssuer: tlsParsed?.issuer || null,
    tlsFingerprint256: tlsParsed?.fingerprint256 || null,
    tlsSubjectCn: tlsParsed?.subject || null,
    registrar: rdapParsed?.data?.registrar || null,
    httpStatus: webObs?.http_status ?? null,
    redirectTargets: redirects,
    pageLayoutHash: webElems ? stableHash({ login: webElems.hasLoginForm, pay: webElems.hasPaymentForm, reg: webElems.hasRegistrationForm }).slice(0, 16) : null,
    sourceStatuses: {
      dns: dnsParsed?.status || 'not_checked',
      rdap: rdapParsed?.status || 'not_checked',
      tls: tlsParsed?.status || 'not_checked',
      passiveDnsHistorical: 'not_configured',
    },
  };

  const now = new Date().toISOString();
  const validUntil = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const fpId = crypto.randomUUID();
  const fpHash = stableHash(normalized);
  const rawObservation = {
    domainObservationId: domObs?.id || null,
    websiteInspectionId: webObs?.id || null,
    rdapRaw: rdapParsed,
    dnsRaw: dnsParsed,
    tlsRaw: tlsParsed,
  };

  const sourceConfidence = domObs?.lookup_status === 'observed' ? 0.85 : 0.45;

  db.prepare(`
    INSERT INTO infrastructure_fingerprints (
      id, indicator_id, domain, provider, retrieval_time, validity_period,
      source_confidence, raw_observation_json, normalized_fingerprint_json, fingerprint_hash, created_at
    ) VALUES (?, ?, ?, 'Local DNS/TLS/RDAP/HTTP Snapshotter', ?, ?, ?, ?, ?, ?, ?)
  `).run(
    fpId,
    indicator.id,
    domain,
    domObs?.observed_at || now,
    `${now}/${validUntil}`,
    sourceConfidence,
    JSON.stringify(rawObservation),
    JSON.stringify(normalized),
    fpHash,
    now
  );

  const auditId = recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'INFRASTRUCTURE_FINGERPRINT_CAPTURED',
    entityType: 'infrastructure_fingerprint',
    entityId: fpId,
    details: { indicatorId: indicator.id, domain, fingerprintHash: fpHash },
  });

  recordTimelineEvent({
    indicatorId: indicator.id,
    eventType: 'fingerprint_captured',
    eventTime: domObs?.observed_at || now,
    actorType: 'analyst',
    actorId: params.actorUsername,
    objectType: 'infrastructure_fingerprint',
    objectId: fpId,
    sourceRef: domain,
    summary: `Infrastructure fingerprint snapshot captured for ${domain} (hash ${fpHash.slice(0, 12)}).`,
    details: { ipCount: ips.length, nsCount: nameservers.length, tlsStatus: normalized.sourceStatuses.tls },
    auditEventId: auditId,
  });

  return {
    id: fpId,
    indicatorId: indicator.id,
    domain,
    retrievalTime: domObs?.observed_at || now,
    validityPeriod: `${now}/${validUntil}`,
    sourceConfidence,
    fingerprintHash: fpHash,
    normalized,
  };
}

function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const item of setA) {
    if (setB.has(item)) inter += 1;
  }
  const union = new Set([...a, ...b]).size;
  return union > 0 ? inter / union : 0;
}

export function compareInfrastructureFingerprints(leftId: string, rightId: string): Record<string, unknown> {
  const db = getDb();
  const left = db.prepare('SELECT * FROM infrastructure_fingerprints WHERE id = ?').get(leftId) as
    | { id: string; domain: string; normalized_fingerprint_json: string; retrieval_time: string }
    | undefined;
  const right = db.prepare('SELECT * FROM infrastructure_fingerprints WHERE id = ?').get(rightId) as
    | { id: string; domain: string; normalized_fingerprint_json: string; retrieval_time: string }
    | undefined;

  if (!left || !right) {
    throw new Error('Both infrastructure fingerprint IDs must exist to run a comparison.');
  }

  const fpL = JSON.parse(left.normalized_fingerprint_json) as NormalizedFingerprint;
  const fpR = JSON.parse(right.normalized_fingerprint_json) as NormalizedFingerprint;

  const ipOverlap = jaccard(fpL.ipSet, fpR.ipSet);
  const nsOverlap = jaccard(fpL.nameservers, fpR.nameservers);
  const mxOverlap = jaccard(fpL.mxHosts, fpR.mxHosts);
  const tlsSameCert =
    fpL.tlsFingerprint256 && fpR.tlsFingerprint256 ? (fpL.tlsFingerprint256 === fpR.tlsFingerprint256 ? 1 : 0) : 0;
  const tlsSameIssuer = fpL.tlsIssuer && fpR.tlsIssuer && fpL.tlsIssuer === fpR.tlsIssuer ? 1 : 0;
  const sameRegistrar =
    fpL.registrar && fpR.registrar && !fpL.registrar.includes('Unavailable') && fpL.registrar === fpR.registrar ? 1 : 0;
  const sameLayout = fpL.pageLayoutHash && fpR.pageLayoutHash && fpL.pageLayoutHash === fpR.pageLayoutHash ? 1 : 0;

  const weightedSimilarity = Number(
    (ipOverlap * 0.3 + nsOverlap * 0.2 + mxOverlap * 0.1 + tlsSameCert * 0.25 + sameRegistrar * 0.05 + sameLayout * 0.1).toFixed(3)
  );

  let linkageStrength: 'strong' | 'medium' | 'weak' | 'none' = 'none';
  if (weightedSimilarity >= 0.65 || (ipOverlap > 0 && tlsSameCert === 1)) {
    linkageStrength = 'strong';
  } else if (weightedSimilarity >= 0.35 || ipOverlap > 0 || nsOverlap >= 0.5) {
    linkageStrength = 'medium';
  } else if (weightedSimilarity > 0 || tlsSameIssuer === 1 || sameRegistrar === 1) {
    linkageStrength = 'weak';
  }

  const featureBreakdown = [
    { feature: 'Resolved IP Set Overlap', score: ipOverlap, left: fpL.ipSet, right: fpR.ipSet },
    { feature: 'Nameserver Set Overlap', score: nsOverlap, left: fpL.nameservers, right: fpR.nameservers },
    { feature: 'MX Host Overlap', score: mxOverlap, left: fpL.mxHosts, right: fpR.mxHosts },
    { feature: 'Exact TLS Cert Fingerprint', score: tlsSameCert, left: fpL.tlsFingerprint256, right: fpR.tlsFingerprint256 },
    { feature: 'TLS Issuer Match', score: tlsSameIssuer, left: fpL.tlsIssuer, right: fpR.tlsIssuer },
    { feature: 'Registrar Match', score: sameRegistrar, left: fpL.registrar, right: fpR.registrar },
    { feature: 'Page Layout Structural Hash', score: sameLayout, left: fpL.pageLayoutHash, right: fpR.pageLayoutHash },
  ];

  return {
    left: { id: left.id, domain: left.domain, retrievalTime: left.retrieval_time },
    right: { id: right.id, domain: right.domain, retrievalTime: right.retrieval_time },
    weightedSimilarity,
    linkageStrength,
    featureBreakdown,
    caveat:
      'Shared hosting IP, nameservers, TLS issuer, or CDN infrastructure is a technical correlation lead only — never proof of common ownership or criminal attribution.',
  };
}
