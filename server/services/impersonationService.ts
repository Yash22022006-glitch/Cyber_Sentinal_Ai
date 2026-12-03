import crypto from 'node:crypto';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';
import { recordTimelineEvent } from './custodyTimelineService.ts';

function normalizeHomoglyphs(input: string): string {
  const map: Record<string, string> = {
    '0': 'o',
    '1': 'l',
    '3': 'e',
    '4': 'a',
    '5': 's',
    '7': 't',
    '\u0430': 'a', // Cyrillic a
    '\u0435': 'e', // Cyrillic e
    '\u043e': 'o', // Cyrillic o
    '\u0440': 'p', // Cyrillic p
    '\u0441': 'c', // Cyrillic c
    '\u0443': 'y', // Cyrillic y
    '\u0445': 'x', // Cyrillic x
    '\u0456': 'i', // Cyrillic i
  };
  let out = '';
  for (const ch of input.toLowerCase()) {
    out += map[ch] || ch;
  }
  return out;
}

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

function computeDomainSimilarity(suspectDomain: string, officialDomain: string): {
  score: number;
  homoglyphDetected: boolean;
  subdomainBrandPlacement: boolean;
  brandTokenHit: boolean;
} {
  const cleanSuspect = suspectDomain.toLowerCase().replace(/^www\./, '');
  const cleanOfficial = officialDomain.toLowerCase().replace(/^www\./, '');
  if (cleanSuspect === cleanOfficial) {
    return { score: 0, homoglyphDetected: false, subdomainBrandPlacement: false, brandTokenHit: false };
  }

  const deConfusedSuspect = normalizeHomoglyphs(cleanSuspect);
  const homoglyphDetected = deConfusedSuspect !== cleanSuspect;

  const offSld = cleanOfficial.split('.')[0] || cleanOfficial;
  const susParts = deConfusedSuspect.split('.');
  const susSld = susParts[0] || deConfusedSuspect;

  const dist = levenshtein(deConfusedSuspect, cleanOfficial);
  const maxLen = Math.max(deConfusedSuspect.length, cleanOfficial.length, 1);
  const editSim = Math.max(0, 1 - dist / maxLen);

  const sldDist = levenshtein(susSld, offSld);
  const sldSim = Math.max(0, 1 - sldDist / Math.max(susSld.length, offSld.length, 1));

  const brandTokenHit =
    offSld.length >= 3 && (deConfusedSuspect.includes(`${offSld}-`) || deConfusedSuspect.includes(`-${offSld}`) || deConfusedSuspect.includes(offSld));
  const subdomainBrandPlacement = susParts.length >= 3 && susParts.slice(0, -2).some((part) => part.includes(offSld));

  let score = Math.max(editSim, sldSim * 0.85);
  if (brandTokenHit) score = Math.max(score, 0.78);
  if (homoglyphDetected && sldDist <= 2) score = Math.min(1, score + 0.15);
  if (subdomainBrandPlacement) score = Math.max(score, 0.84);

  return {
    score: Number(Math.min(1, score).toFixed(3)),
    homoglyphDetected,
    subdomainBrandPlacement,
    brandTokenHit,
  };
}

export function createBrandReference(params: {
  brandName: string;
  officialDomain: string;
  referenceUrl: string;
  referenceTitle: string;
  keywords: string[];
  sourceNote: string;
  actorUserId: string;
  actorUsername: string;
}): Record<string, unknown> {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const normDom = params.officialDomain.trim().toLowerCase().replace(/^www\./, '');
  const existing = db.prepare('SELECT id FROM verified_brand_references WHERE official_domain = ?').get(normDom);
  if (existing) {
    throw new Error(`Brand reference for domain '${normDom}' already exists.`);
  }

  db.prepare(`
    INSERT INTO verified_brand_references (
      id, brand_name, official_domain, reference_url, reference_title, reference_keywords_json,
      reference_capture_id, verification_status, verified_by, verified_at, source_note, is_synthetic, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, NULL, 'verified', ?, ?, ?, 0, ?)
  `).run(
    id,
    params.brandName.trim(),
    normDom,
    params.referenceUrl.trim(),
    params.referenceTitle.trim(),
    JSON.stringify(params.keywords.map((k) => k.trim().toLowerCase()).filter(Boolean)),
    params.actorUsername,
    now,
    params.sourceNote.trim(),
    now
  );

  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'BRAND_REFERENCE_CREATED',
    entityType: 'verified_brand_reference',
    entityId: id,
    details: { brandName: params.brandName.trim(), officialDomain: normDom },
  });

  return { id, brandName: params.brandName.trim(), officialDomain: normDom, verifiedAt: now };
}

export function verifyBrandReference(params: {
  referenceId: string;
  status: 'verified' | 'revoked';
  actorUserId: string;
  actorUsername: string;
}): { ok: boolean } {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare('UPDATE verified_brand_references SET verification_status = ?, verified_by = ?, verified_at = ? WHERE id = ?').run(
    params.status,
    params.actorUsername,
    now,
    params.referenceId
  );
  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'BRAND_REFERENCE_VERIFIED',
    entityType: 'verified_brand_reference',
    entityId: params.referenceId,
    details: { status: params.status },
  });
  return { ok: true };
}

export function assessWebsiteImpersonation(params: {
  indicatorId: string;
  referenceId?: string;
  actorUserId: string;
  actorUsername: string;
}): Record<string, unknown> {
  const db = getDb();
  const now = new Date().toISOString();

  const indicator = db.prepare('SELECT id, indicator_type, normalized_value FROM indicators WHERE id = ?').get(params.indicatorId) as
    | { id: string; indicator_type: string; normalized_value: string }
    | undefined;
  if (!indicator) throw new Error('Indicator not found.');

  let suspectDomain = indicator.normalized_value;
  if (indicator.indicator_type === 'url') {
    suspectDomain = new URL(indicator.normalized_value).hostname.toLowerCase().replace(/^www\./, '');
  } else if (indicator.indicator_type !== 'domain') {
    throw new Error('Impersonation analysis applies only to domain or URL indicators.');
  }

  const references = (
    params.referenceId
      ? db.prepare('SELECT * FROM verified_brand_references WHERE id = ?').all(params.referenceId)
      : db.prepare("SELECT * FROM verified_brand_references WHERE verification_status = 'verified'").all()
  ) as Array<{
    id: string;
    brand_name: string;
    official_domain: string;
    reference_url: string;
    reference_title: string;
    reference_keywords_json: string;
    verified_at: string;
    source_note: string;
    is_synthetic: number;
  }>;

  if (references.length === 0) {
    throw new Error('No verified brand references are registered for comparison.');
  }

  const webObs = db
    .prepare('SELECT * FROM website_inspections WHERE indicator_id = ? ORDER BY inspected_at DESC LIMIT 1')
    .get(indicator.id) as
    | {
        id: string;
        page_title: string | null;
        visible_text_excerpt: string | null;
        detected_elements_json: string;
        status: string;
      }
    | undefined;

  const complaints = db
    .prepare(`
      SELECT c.complaint_id_external, c.crime_additional_information
      FROM complaints c
      JOIN complaint_indicators ci ON ci.complaint_id = c.id
      WHERE ci.indicator_id = ?
    `)
    .all(indicator.id) as Array<{ complaint_id_external: string; crime_additional_information: string }>;

  const corpus = [
    suspectDomain,
    webObs?.page_title || '',
    webObs?.visible_text_excerpt || '',
    ...complaints.map((c) => c.crime_additional_information),
  ]
    .join(' ')
    .toLowerCase();

  const webElems = webObs?.detected_elements_json ? JSON.parse(webObs.detected_elements_json) : null;
  const hasSnapshot = Boolean(
    db.prepare("SELECT id FROM evidence_items WHERE indicator_id = ? AND evidence_type = 'website_snapshot' LIMIT 1").get(indicator.id)
  );

  let bestScore = -1;
  let bestCandidate: Record<string, unknown> | null = null;

  for (const ref of references) {
    const domSim = computeDomainSimilarity(suspectDomain, ref.official_domain);
    const refKeywords: string[] = JSON.parse(ref.reference_keywords_json || '[]');
    const matchedKeywords = refKeywords.filter((kw) => corpus.includes(kw.toLowerCase()));
    const textSimilarity = refKeywords.length > 0 ? Number((matchedKeywords.length / refKeywords.length).toFixed(3)) : 0;

    // Layout similarity: official banking/gov portals have login/form patterns when impersonated for phishing
    const layoutSimilarity = webElems
      ? webElems.hasLoginForm || webElems.hasPasswordField || webElems.hasRegistrationForm
        ? 0.72
        : 0.25
      : 0;

    // Visual perceptual baseline: deterministic structural comparison only when snapshot exists (no fabricated pHash match)
    const visualSimilarity =
      hasSnapshot && (domSim.brandTokenHit || matchedKeywords.length >= 2)
        ? Number(Math.min(0.82, domSim.score * 0.6 + textSimilarity * 0.4).toFixed(3))
        : 0;

    const overall = Number(
      (domSim.score * 0.45 + textSimilarity * 0.35 + layoutSimilarity * 0.1 + visualSimilarity * 0.1).toFixed(3)
    );

    if (overall > bestScore) {
      bestScore = overall;
      let recommendation: 'Possible impersonation' | 'Similarity inconclusive' | 'No match found' = 'No match found';
      if (overall >= 0.55 || (domSim.score >= 0.7 && matchedKeywords.length >= 1)) {
        recommendation = 'Possible impersonation';
      } else if (overall >= 0.3 || domSim.brandTokenHit || matchedKeywords.length >= 2) {
        recommendation = 'Similarity inconclusive';
      }

      const uncertainties: string[] = [
        'Lexical or structural similarity is an investigative indicator only, never proof of malicious impersonation.',
      ];
      if (!webObs) {
        uncertainties.push('Website inspection has not captured live public page text/layout yet; assessment relies on domain and complaint cues.');
      }
      if (!hasSnapshot) {
        uncertainties.push('Visual perceptual comparison is unavailable because no local page snapshot was captured.');
      }

      bestCandidate = {
        ref,
        domainSimilarity: domSim.score,
        textSimilarity,
        visualSimilarity,
        layoutSimilarity,
        overallSimilarity: overall,
        signals: {
          homoglyphDetected: domSim.homoglyphDetected,
          subdomainBrandPlacement: domSim.subdomainBrandPlacement,
          brandTokenHit: domSim.brandTokenHit,
          matchedKeywords,
          hasWebsiteInspection: Boolean(webObs),
          hasPageSnapshot: hasSnapshot,
        },
        excerpts: [
          ...(webObs?.page_title ? [`Captured Page Title: "${webObs.page_title}"`] : []),
          ...(matchedKeywords.length ? [`Matched Reference Terms: ${matchedKeywords.join(', ')}`] : []),
          ...complaints.slice(0, 2).map((c) => `Complaint ${c.complaint_id_external}: "${c.crime_additional_information.slice(0, 140)}"`),
        ],
        uncertainties,
        recommendation,
      };
    }
  }

  const chosen = bestCandidate!;
  const chosenRef = chosen.ref as {
    id: string;
    brand_name: string;
    official_domain: string;
    reference_url: string;
    verified_at: string;
    source_note: string;
    is_synthetic: number;
  };

  const assessmentId = crypto.randomUUID();
  db.prepare(`
    INSERT INTO impersonation_assessments (
      id, indicator_id, website_observation_id, reference_id,
      domain_similarity, text_similarity, visual_similarity, layout_similarity, overall_similarity,
      signals_json, evidence_excerpts_json, uncertainties_json, recommendation,
      human_status, model_version, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'CyberSentinel-Impersonation/2.0', ?)
  `).run(
    assessmentId,
    indicator.id,
    webObs?.id || null,
    chosenRef.id,
    chosen.domainSimilarity,
    chosen.textSimilarity,
    chosen.visualSimilarity,
    chosen.layoutSimilarity,
    chosen.overallSimilarity,
    JSON.stringify(chosen.signals),
    JSON.stringify(chosen.excerpts),
    JSON.stringify(chosen.uncertainties),
    chosen.recommendation,
    now
  );

  const auditId = recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'IMPERSONATION_ASSESSMENT_RUN',
    entityType: 'impersonation_assessment',
    entityId: assessmentId,
    details: {
      indicatorId: indicator.id,
      referenceDomain: chosenRef.official_domain,
      overallSimilarity: chosen.overallSimilarity,
      recommendation: chosen.recommendation,
    },
  });

  recordTimelineEvent({
    indicatorId: indicator.id,
    eventType: 'impersonation_assessed',
    eventTime: now,
    actorType: 'analyst',
    actorId: params.actorUsername,
    objectType: 'impersonation_assessment',
    objectId: assessmentId,
    sourceRef: chosenRef.official_domain,
    summary: `Impersonation check against ${chosenRef.brand_name}: ${chosen.recommendation} (${Math.round(Number(chosen.overallSimilarity) * 100)}% composite similarity).`,
    details: { recommendation: chosen.recommendation, overallSimilarity: chosen.overallSimilarity },
    auditEventId: auditId,
  });

  return {
    id: assessmentId,
    indicatorId: indicator.id,
    suspectDomain,
    reference: {
      id: chosenRef.id,
      brandName: chosenRef.brand_name,
      officialDomain: chosenRef.official_domain,
      referenceUrl: chosenRef.reference_url,
      verifiedAt: chosenRef.verified_at,
      sourceNote: chosenRef.source_note,
      isSynthetic: chosenRef.is_synthetic === 1,
    },
    domainSimilarity: chosen.domainSimilarity,
    textSimilarity: chosen.textSimilarity,
    visualSimilarity: chosen.visualSimilarity,
    layoutSimilarity: chosen.layoutSimilarity,
    overallSimilarity: chosen.overallSimilarity,
    signals: chosen.signals,
    excerpts: chosen.excerpts,
    uncertainties: chosen.uncertainties,
    recommendation: chosen.recommendation,
    humanStatus: 'pending',
    createdAt: now,
  };
}

export function reviewImpersonationAssessment(params: {
  assessmentId: string;
  humanStatus: 'confirmed_impersonation' | 'inconclusive' | 'no_impersonation';
  actorUserId: string;
  actorUsername: string;
}): { ok: boolean } {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare('UPDATE impersonation_assessments SET human_status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?').run(
    params.humanStatus,
    params.actorUsername,
    now,
    params.assessmentId
  );
  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'IMPERSONATION_REVIEWED',
    entityType: 'impersonation_assessment',
    entityId: params.assessmentId,
    details: { humanStatus: params.humanStatus },
  });
  return { ok: true };
}
