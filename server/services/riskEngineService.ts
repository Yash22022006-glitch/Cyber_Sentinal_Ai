import crypto from 'node:crypto';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';
import { recordTimelineEvent } from './custodyTimelineService.ts';

export interface RiskAssessmentResult {
  id: string;
  indicatorId: string;
  assessmentType: 'website' | 'payment';
  rulesetVersion: string;
  rawScore: number;
  maxApplicableScore: number;
  normalizedScore: number;
  redFlagCount: number;
  applicableCriteriaCount: number;
  riskLevel: 'Low' | 'Medium' | 'High' | 'Critical';
  assessedAt: string;
  flags: Array<{
    id: string;
    ruleKey: string;
    name: string;
    category: string;
    severity: string;
    weight: number;
    detected: boolean;
    confidence: number;
    explanation: string;
    reviewerStatus: string;
  }>;
}

function computeRiskLevel(score: number, thresholds: { low: number; medium: number; high: number }): 'Low' | 'Medium' | 'High' | 'Critical' {
  if (score >= thresholds.high) return 'Critical';
  if (score >= thresholds.medium) return 'High';
  if (score >= thresholds.low) return 'Medium';
  return 'Low';
}

export function runRiskAssessment(params: {
  indicatorId: string;
  actorUserId: string;
  actorUsername: string;
}): { website: RiskAssessmentResult; payment: RiskAssessmentResult } {
  const db = getDb();
  const now = new Date().toISOString();

  const indicator = db.prepare('SELECT * FROM indicators WHERE id = ?').get(params.indicatorId) as
    | { id: string; indicator_type: string; normalized_value: string; intel_status: string }
    | undefined;
  if (!indicator) throw new Error('Indicator not found.');

  const thresholdsRow = db.prepare("SELECT value_json FROM system_settings WHERE key = 'risk_thresholds'").get() as
    | { value_json: string }
    | undefined;
  const thresholds = thresholdsRow ? JSON.parse(thresholdsRow.value_json) : { low: 25, medium: 50, high: 75 };

  const rulesetRow = db.prepare("SELECT value_json FROM system_settings WHERE key = 'ruleset_version'").get() as
    | { value_json: string }
    | undefined;
  const rulesetVersion = rulesetRow ? JSON.parse(rulesetRow.value_json) : '2026.1.0';

  const latestDomain = db
    .prepare('SELECT * FROM domain_observations WHERE indicator_id = ? ORDER BY observed_at DESC LIMIT 1')
    .get(indicator.id) as { rdap_json: string | null; lookup_status: string } | undefined;

  const latestInspection = db
    .prepare('SELECT * FROM website_inspections WHERE indicator_id = ? ORDER BY inspected_at DESC LIMIT 1')
    .get(indicator.id) as
    | {
        id: string;
        redirect_chain_json: string;
        visible_text_excerpt: string | null;
        detected_elements_json: string;
        final_url: string | null;
        requested_url: string;
      }
    | undefined;

  const matches = db.prepare('SELECT * FROM intelligence_matches WHERE indicator_id = ?').all(indicator.id) as Array<{
    match_status: string;
    match_type: string;
    reason: string;
  }>;

  const relationships = db
    .prepare('SELECT * FROM indicator_relationships WHERE source_indicator_id = ? OR target_indicator_id = ?')
    .all(indicator.id, indicator.id) as Array<{ relationship_type: string }>;

  const complaintCount = (
    db.prepare('SELECT COUNT(DISTINCT complaint_id) as c FROM complaint_indicators WHERE indicator_id = ?').get(indicator.id) as {
      c: number;
    }
  ).c;

  const narratives = (
    db
      .prepare(`
        SELECT c.crime_additional_information, c.suspect_details
        FROM complaints c
        JOIN complaint_indicators ci ON ci.complaint_id = c.id
        WHERE ci.indicator_id = ?
      `)
      .all(indicator.id) as Array<{ crime_additional_information: string; suspect_details: string | null }>
  )
    .map((r) => `${r.crime_additional_information} ${r.suspect_details || ''}`)
    .join('\n');

  const payments = db.prepare('SELECT * FROM payment_observations WHERE indicator_id = ?').all(indicator.id) as Array<{
    payment_mode: string;
    gateway_name: string | null;
    gateway_domain: string | null;
    public_identifier: string | null;
    beneficiary_visibility: string;
    gateway_authorized_state: string;
  }>;

  const rdapParsed = latestDomain?.rdap_json ? JSON.parse(latestDomain.rdap_json) : null;
  const domainAgeDays = rdapParsed?.data?.domainAgeDays ?? null;
  const elems = latestInspection ? JSON.parse(latestInspection.detected_elements_json) : {};
  const redirectChain: string[] = latestInspection ? JSON.parse(latestInspection.redirect_chain_json) : [];
  const fullText = `${narratives}\n${latestInspection?.visible_text_excerpt || ''}`;

  const evaluateRule = (ruleKey: string): { applicable: boolean; detected: boolean; confidence: number; explanation: string } => {
    switch (ruleKey) {
      case 'DOM_RECENT_REG':
        if (domainAgeDays === null) {
          return { applicable: false, detected: false, confidence: 0, explanation: 'Domain age unavailable from RDAP (not counted as safe).' };
        }
        return domainAgeDays < 90
          ? { applicable: true, detected: true, confidence: 0.95, explanation: `Domain registered ${domainAgeDays} days ago (< 90 days threshold).` }
          : { applicable: true, detected: false, confidence: 0.95, explanation: `Domain age is ${domainAgeDays} days.` };

      case 'DOM_RDAP_PRIVACY':
        if (!latestDomain) return { applicable: false, detected: false, confidence: 0, explanation: 'Domain enrichment not yet run.' };
        return rdapParsed?.status !== 'observed' || String(rdapParsed?.data?.registrar || '').toLowerCase().includes('redacted')
          ? { applicable: true, detected: true, confidence: 0.7, explanation: 'RDAP registration data unavailable or privacy-redacted (contextual indicator only).' }
          : { applicable: true, detected: false, confidence: 0.9, explanation: 'RDAP registration data observed.' };

      case 'DOM_LOOKALIKE': {
        const hit = matches.find((m) => m.match_type === 'fuzzy_lookalike');
        return hit
          ? { applicable: true, detected: true, confidence: 0.85, explanation: hit.reason }
          : { applicable: true, detected: false, confidence: 0.8, explanation: 'No look-alike similarity match against reference list.' };
      }

      case 'DOM_SHARED_INFRA': {
        const infra = relationships.some((r) => r.relationship_type === 'shared_ip' || r.relationship_type === 'shared_nameserver');
        return {
          applicable: Boolean(latestDomain),
          detected: infra,
          confidence: infra ? 0.75 : 0.7,
          explanation: infra
            ? 'Shares resolved IP or nameserver with another indicator in local DB (investigative lead only).'
            : 'No shared IP/nameserver cluster observed.',
        };
      }

      case 'DOM_BLACKLIST_MATCH': {
        const bl = matches.find((m) => m.match_status === 'Confirmed Blacklisted');
        return {
          applicable: true,
          detected: Boolean(bl),
          confidence: bl ? 0.98 : 0.85,
          explanation: bl ? bl.reason : 'Not matched on local configured watchlists.',
        };
      }

      case 'WEB_IMPERSONATION': {
        const hit =
          (Array.isArray(elems.suspiciousClaims) && elems.suspiciousClaims.includes('Government / Regulatory Reference')) ||
          /\b(rbi|sbi|hdfc|icici|police|cyber cell|customs|trai|uidai|kyc update)\b/i.test(fullText);
        return {
          applicable: true,
          detected: hit,
          confidence: hit ? 0.88 : 0.8,
          explanation: hit
            ? 'Public content or complaint narrative contains regulatory, banking, or government impersonation keywords.'
            : 'No government/bank impersonation claims detected.',
        };
      }

      case 'WEB_UNREALISTIC_OFFERS': {
        const hit =
          (Array.isArray(elems.suspiciousClaims) &&
            (elems.suspiciousClaims.includes('Unrealistic Financial Offer') || elems.suspiciousClaims.includes('Urgent Coercive Demand'))) ||
          /\b(guaranteed profit|double|200%|daily return|instant loan|urgent kyc|account blocked)\b/i.test(fullText);
        return {
          applicable: true,
          detected: hit,
          confidence: hit ? 0.86 : 0.8,
          explanation: hit
            ? 'Contains unrealistic financial return promises or urgent coercive payment demands.'
            : 'No unrealistic offers or urgent coercive demands detected.',
        };
      }

      case 'WEB_CREDENTIAL_HARVEST': {
        const hit = Boolean(elems.hasPasswordField) || Boolean(elems.hasLoginForm) || /\b(enter otp|mpin|cvv|atm pin)\b/i.test(fullText);
        return {
          applicable: Boolean(latestInspection) || hit,
          detected: hit,
          confidence: hit ? 0.85 : 0.75,
          explanation: hit ? 'Login, password, or sensitive OTP/PIN prompt detected.' : 'No credential collection form detected.',
        };
      }

      case 'WEB_SUSPICIOUS_REDIRECT': {
        const hit = redirectChain.length > 2;
        return {
          applicable: Boolean(latestInspection),
          detected: hit,
          confidence: hit ? 0.82 : 0.85,
          explanation: hit ? `Multi-hop redirect chain observed (${redirectChain.length} hops).` : 'No suspicious redirect chain.',
        };
      }

      case 'INTEL_REPEATED_COMPLAINT':
        return {
          applicable: true,
          detected: complaintCount > 1,
          confidence: 0.99,
          explanation:
            complaintCount > 1
              ? `Appears across ${complaintCount} distinct NCRP complaints.`
              : 'Observed in 1 complaint so far.',
        };

      // Payment rules
      case 'PAY_01_ANONYMOUS': {
        const hit = payments.some((p) => p.payment_mode.includes('Gift Card') || p.payment_mode.includes('Crypto'));
        return {
          applicable: payments.length > 0,
          detected: hit,
          confidence: hit ? 0.9 : 0.8,
          explanation: hit ? 'Anonymous or difficult-to-trace transfer mechanism detected.' : 'No anonymous transfer mechanism detected.',
        };
      }

      case 'PAY_02_PERSONAL_FOR_BIZ': {
        const hit =
          /\b(personal account|savings account|individual upi)\b/i.test(fullText) &&
          /\b(company|ltd|pvt|enterprise|store|portal|bank|official)\b/i.test(fullText);
        return {
          applicable: payments.length > 0 || hit,
          detected: hit,
          confidence: hit ? 0.84 : 0.7,
          explanation: hit ? 'Commercial claim paired with personal/savings account indicator.' : 'Not observed.',
        };
      }

      case 'PAY_03_THIRD_PARTY_ACCT': {
        const hit = /\b(third[- ]party|another person|friend account|mule)\b/i.test(fullText);
        return {
          applicable: payments.length > 0 || hit,
          detected: hit,
          confidence: hit ? 0.8 : 0.7,
          explanation: hit ? 'Narrative references third-party beneficiary account.' : 'Not observed.',
        };
      }

      case 'PAY_04_UPI_MISMATCH': {
        const upiObs = payments.filter((p) => p.payment_mode === 'UPI' && p.public_identifier);
        const mismatch =
          upiObs.length > 0 &&
          /\b(sbi|hdfc|icici|rbi|police|customs|amazon|flipkart)\b/i.test(fullText) &&
          upiObs.some((u) => !/(sbi|hdfc|icici|rbi|amazon|flipkart)/i.test(u.public_identifier || ''));
        return {
          applicable: upiObs.length > 0,
          detected: mismatch,
          confidence: mismatch ? 0.85 : 0.75,
          explanation: mismatch
            ? 'Public UPI handle prefix does not align with claimed brand/institution.'
            : 'No clear UPI-to-brand naming mismatch observed.',
        };
      }

      case 'PAY_05_MULTIPLE_UPI': {
        const upis = new Set(payments.filter((p) => p.payment_mode === 'UPI' && p.public_identifier).map((p) => p.public_identifier));
        return {
          applicable: upis.size > 0,
          detected: upis.size >= 2,
          confidence: 0.94,
          explanation: upis.size >= 2 ? `${upis.size} distinct UPI identifiers linked to this indicator.` : 'Single or no UPI identifier observed.',
        };
      }

      case 'PAY_06_UNKNOWN_PAY_LINK': {
        const links: string[] = Array.isArray(elems.externalLinks) ? elems.externalLinks : [];
        const offPay = links.some((l) => /\b(pay|upi|checkout|razorpay|cashfree)\b/i.test(l));
        return {
          applicable: Boolean(latestInspection),
          detected: offPay,
          confidence: offPay ? 0.78 : 0.7,
          explanation: offPay ? 'External payment-related link detected on page.' : 'No external payment link observed.',
        };
      }

      case 'PAY_07_UNIDENTIFIED_GW': {
        const hasPayForm = Boolean(elems.hasPaymentForm);
        const hasKnownGw = payments.some((p) => p.payment_mode === 'Payment Gateway');
        const hit = hasPayForm && !hasKnownGw;
        return {
          applicable: Boolean(latestInspection) && hasPayForm,
          detected: hit,
          confidence: hit ? 0.76 : 0.8,
          explanation: hit ? 'Payment interface present without identifiable regulated gateway.' : 'Not detected.',
        };
      }

      case 'PAY_08_UNAUTH_GW_VERIFY': {
        const needsVerify = payments.some((p) => p.gateway_authorized_state === 'Requires Verification');
        return {
          applicable: payments.length > 0,
          detected: needsVerify,
          confidence: 0.75,
          explanation: needsVerify
            ? 'Payment gateway / beneficiary authorization requires manual verification against RBI/NPCI records.'
            : 'No gateway verification pending.',
        };
      }

      case 'PAY_09_GW_DOMAIN_MISMATCH': {
        const gw = payments.find((p) => p.gateway_domain);
        const mismatch = Boolean(gw && gw.gateway_domain && !indicator.normalized_value.includes(gw.gateway_domain));
        return {
          applicable: Boolean(gw),
          detected: mismatch,
          confidence: 0.72,
          explanation: mismatch ? `Gateway domain (${gw?.gateway_domain}) differs from inspected site domain.` : 'Not applicable.',
        };
      }

      case 'PAY_10_OFFSITE_PAY_PAGE': {
        const hit = /\b(payment link|pay here|telegram.*pay|whatsapp.*pay)\b/i.test(fullText);
        return {
          applicable: payments.length > 0 || hit,
          detected: hit,
          confidence: 0.78,
          explanation: hit ? 'Payment directed off-site via messaging or external payment link.' : 'Not observed.',
        };
      }

      case 'PAY_11_CRYPTO_ONLY': {
        const hasCrypto = payments.some((p) => p.payment_mode.includes('Crypto'));
        const onlyCrypto = hasCrypto && payments.length === 1;
        return {
          applicable: hasCrypto,
          detected: onlyCrypto,
          confidence: 0.92,
          explanation: onlyCrypto ? 'Only cryptocurrency transfer mechanism observed.' : 'Not crypto-only.',
        };
      }

      case 'PAY_12_GIFTCARD': {
        const hit = payments.some((p) => p.payment_mode.includes('Gift Card'));
        return {
          applicable: payments.length > 0 || hit,
          detected: hit,
          confidence: 0.92,
          explanation: hit ? 'Gift card or prepaid voucher payment requested.' : 'No gift-card request observed.',
        };
      }

      case 'PAY_13_OPAQUE_QR': {
        const hit = payments.some((p) => p.payment_mode === 'QR Payment' || p.payment_mode === 'UPI');
        return {
          applicable: hit,
          detected: hit,
          confidence: 0.85,
          explanation: hit ? 'Beneficiary identity cannot be verified from public UPI/QR identifier alone.' : 'Not observed.',
        };
      }

      case 'PAY_14_MODE_MISMATCH': {
        const claimsBankOrGov = /\b(rbi|sbi|government|police|customs|court)\b/i.test(fullText);
        const asksPeerPay = payments.some((p) => p.payment_mode === 'UPI' || p.payment_mode.includes('Gift Card') || p.payment_mode.includes('Crypto'));
        const hit = claimsBankOrGov && asksPeerPay;
        return {
          applicable: claimsBankOrGov && payments.length > 0,
          detected: hit,
          confidence: hit ? 0.9 : 0.7,
          explanation: hit ? 'Claimed government/bank authority requesting peer UPI/crypto/gift-card payment.' : 'Not observed.',
        };
      }

      case 'PAY_15_ROTATING_IDS': {
        const hit = complaintCount > 1 && payments.length > 1;
        return {
          applicable: complaintCount > 1,
          detected: hit,
          confidence: 0.82,
          explanation: hit ? 'Multiple payment identifiers associated across repeated complaint records.' : 'Not observed.',
        };
      }

      case 'PAY_16_EMBEDDED_IMAGE_PAY': {
        const hit = /\b(upi id|account number|scan qr|send screenshot)\b/i.test(fullText) && !payments.some((p) => p.payment_mode === 'Payment Gateway');
        return {
          applicable: payments.length > 0 || hit,
          detected: hit,
          confidence: 0.8,
          explanation: hit ? 'Payment details embedded in plain text/instructions rather than standard gateway checkout.' : 'Not observed.',
        };
      }

      default:
        return { applicable: false, detected: false, confidence: 0, explanation: 'Custom rule not triggered.' };
    }
  };

  const buildAssessment = (assessmentType: 'website' | 'payment'): RiskAssessmentResult => {
    const rules = db
      .prepare('SELECT * FROM risk_rules WHERE assessment_type = ? AND enabled = 1 ORDER BY rule_key ASC')
      .all(assessmentType) as Array<{
      id: string;
      rule_key: string;
      name: string;
      category: string;
      weight: number;
      severity: string;
    }>;

    let rawScore = 0;
    let maxApplicable = 0;
    let redFlagCount = 0;
    let applicableCount = 0;

    const evaluatedFlags = rules.map((r) => {
      const ev = evaluateRule(r.rule_key);
      if (ev.applicable) {
        applicableCount += 1;
        maxApplicable += r.weight;
        if (ev.detected) {
          rawScore += r.weight;
          redFlagCount += 1;
        }
      }
      return {
        id: crypto.randomUUID(),
        ruleId: r.id,
        ruleKey: r.rule_key,
        name: r.name,
        category: r.category,
        severity: r.severity,
        weight: r.weight,
        detected: ev.detected,
        confidence: ev.confidence,
        explanation: ev.explanation,
        reviewerStatus: 'Pending',
      };
    });

    const normalizedScore = maxApplicable > 0 ? Math.min(100, Math.round((100 * rawScore) / maxApplicable)) : 0;
    const riskLevel = computeRiskLevel(normalizedScore, thresholds);
    const assessmentId = crypto.randomUUID();

    db.prepare(`
      INSERT INTO risk_assessments (
        id, indicator_id, assessment_type, ruleset_version, raw_score, normalized_score,
        red_flag_count, applicable_criteria_count, risk_level, explanation_json, assessed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      assessmentId,
      indicator.id,
      assessmentType,
      rulesetVersion,
      rawScore,
      normalizedScore,
      redFlagCount,
      applicableCount,
      riskLevel,
      JSON.stringify({ formula: '100 * raw_score / max_applicable_score', thresholds }),
      now
    );

    const insertFlag = db.prepare(`
      INSERT INTO risk_flags (id, assessment_id, rule_id, evidence_item_id, detected, confidence, explanation, reviewer_status)
      VALUES (?, ?, ?, NULL, ?, ?, ?, 'Pending')
    `);

    for (const f of evaluatedFlags) {
      insertFlag.run(f.id, assessmentId, f.ruleId, f.detected ? 1 : 0, f.confidence, f.explanation);
    }

    return {
      id: assessmentId,
      indicatorId: indicator.id,
      assessmentType,
      rulesetVersion,
      rawScore,
      maxApplicableScore: maxApplicable,
      normalizedScore,
      redFlagCount,
      applicableCriteriaCount: applicableCount,
      riskLevel,
      assessedAt: now,
      flags: evaluatedFlags.map(({ ruleId: _r, ...rest }) => rest),
    };
  };

  const website = buildAssessment('website');
  const payment = buildAssessment('payment');

  const auditId = recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'RISK_ASSESSMENT_COMPUTED',
    entityType: 'indicator',
    entityId: indicator.id,
    details: {
      rulesetVersion,
      websiteScore: website.normalizedScore,
      websiteLevel: website.riskLevel,
      paymentScore: payment.normalizedScore,
      paymentLevel: payment.riskLevel,
    },
  });

  recordTimelineEvent({
    indicatorId: indicator.id,
    eventType: 'risk_scored',
    eventTime: now,
    actorType: 'system',
    actorId: params.actorUsername,
    objectType: 'risk_assessment',
    objectId: website.id,
    sourceRef: `Ruleset v${rulesetVersion}`,
    summary: `Deterministic risk scored: Website ${website.normalizedScore}/100 (${website.riskLevel}), Payment ${payment.normalizedScore}/100 (${payment.riskLevel}).`,
    details: { websiteScore: website.normalizedScore, paymentScore: payment.normalizedScore },
    auditEventId: auditId,
  });

  return { website, payment };
}
