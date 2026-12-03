import * as cheerio from 'cheerio';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';
import { recordEvidenceCustodyEvent, recordTimelineEvent } from './custodyTimelineService.ts';
import { safeFetchPublicPage } from './ssrfGuard.ts';

function buildInspectionSnapshotSvg(params: {
  requestedUrl: string;
  finalUrl: string | null;
  status: string;
  httpStatus: number | null;
  pageTitle: string | null;
  inspectedAt: string;
  elementsSummary: string[];
}): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
  <rect width="960" height="540" fill="#0f172a"/>
  <rect x="24" y="24" width="912" height="492" rx="8" fill="#1e293b" stroke="#334155" stroke-width="1"/>
  <rect x="24" y="24" width="912" height="44" rx="8" fill="#0f172a"/>
  <text x="44" y="52" fill="#94a3b8" font-family="monospace" font-size="13">CyberSentinel Passive Website Capture · ${esc(params.inspectedAt)}</text>
  <text x="44" y="102" fill="#f8fafc" font-family="sans-serif" font-size="20" font-weight="bold">${esc((params.pageTitle || 'No Page Title Captured').slice(0, 72))}</text>
  <text x="44" y="136" fill="#38bdf8" font-family="monospace" font-size="13">Requested: ${esc(params.requestedUrl.slice(0, 95))}</text>
  <text x="44" y="160" fill="#cbd5e1" font-family="monospace" font-size="13">Final URL: ${esc((params.finalUrl || 'None').slice(0, 95))}</text>
  <text x="44" y="190" fill="#fbbf24" font-family="monospace" font-size="14">Outcome: ${esc(params.status)} (HTTP ${params.httpStatus ?? 'N/A'})</text>
  <line x1="44" y1="212" x2="916" y2="212" stroke="#334155" stroke-width="1"/>
  <text x="44" y="242" fill="#94a3b8" font-family="sans-serif" font-size="14" font-weight="bold">Detected Public Page Indicators:</text>
  ${params.elementsSummary
    .slice(0, 8)
    .map(
      (line, idx) =>
        `<text x="44" y="${274 + idx * 28}" fill="#e2e8f0" font-family="monospace" font-size="13">- ${esc(line.slice(0, 95))}</text>`
    )
    .join('\n  ')}
</svg>`;
}

export async function inspectWebsiteIndicator(params: {
  indicatorId: string;
  actorUserId: string;
  actorUsername: string;
}): Promise<Record<string, unknown>> {
  if (!config.websiteInspectionEnabled) {
    throw new Error('FEATURE_DISABLED: Live website inspection is disabled (WEBSITE_INSPECTION_ENABLED=false) until required security controls and integrations are verified.');
  }
  const db = getDb();
  const indicator = db.prepare('SELECT * FROM indicators WHERE id = ?').get(params.indicatorId) as
    | { id: string; indicator_type: string; normalized_value: string }
    | undefined;

  if (!indicator) {
    throw new Error('Indicator not found.');
  }

  let targetUrl = indicator.normalized_value;
  if (indicator.indicator_type === 'domain') {
    targetUrl = `https://${indicator.normalized_value}`;
  } else if (indicator.indicator_type !== 'url') {
    throw new Error('Website inspection applies only to URL or domain indicators.');
  }

  const now = new Date().toISOString();
  const fetchRes = await safeFetchPublicPage(targetUrl, config.inspectionTimeoutMs);

  let status = fetchRes.ok ? 'completed' : fetchRes.failureStatus || 'unavailable';
  let failureReason = fetchRes.failureReason || null;
  let pageTitle: string | null = null;
  let visibleTextExcerpt = '';
  const detectedElements: Record<string, unknown> = {
    hasLoginForm: false,
    hasRegistrationForm: false,
    hasPasswordField: false,
    hasPaymentForm: false,
    hasContactInfo: false,
    captchaDetected: false,
    suspiciousClaims: [] as string[],
    paymentTokensFound: [] as string[],
    externalLinks: [] as string[],
  };

  if (fetchRes.bodyText) {
    const $ = cheerio.load(fetchRes.bodyText);
    $('script, style, noscript').remove();
    pageTitle = $('title').first().text().trim() || null;
    const rawText = $('body').text().replace(/\s+/g, ' ').trim();
    visibleTextExcerpt = rawText.slice(0, 2000);
    const lowerText = rawText.toLowerCase();

    const hasCaptcha =
      lowerText.includes('verify you are human') ||
      lowerText.includes('cf-turnstile') ||
      fetchRes.bodyText.toLowerCase().includes('g-recaptcha') ||
      fetchRes.bodyText.toLowerCase().includes('hcaptcha');

    if (hasCaptcha) {
      detectedElements.captchaDetected = true;
      status = 'captcha_protected';
      failureReason = 'CAPTCHA / bot protection detected; inspection halted per policy (no bypass attempted).';
    }

    const passwordInputs = $('input[type="password"]').length;
    const formText = $('form').text().toLowerCase();
    detectedElements.hasPasswordField = passwordInputs > 0;
    detectedElements.hasLoginForm = passwordInputs > 0 || /\b(login|sign in|log in)\b/i.test(formText);
    detectedElements.hasRegistrationForm = /\b(register|sign up|create account|kyc)\b/i.test(formText);
    detectedElements.hasPaymentForm =
      /\b(upi|pay now|checkout|razorpay|cashfree|payu|card number|cvv|ifsc|wallet|usdt)\b/i.test(lowerText);
    detectedElements.hasContactInfo =
      /\b(contact us|helpline|support@|\+91)\b/i.test(lowerText) || $('a[href^="mailto:"], a[href^="tel:"]').length > 0;

    const claimPatterns: Array<[RegExp, string]> = [
      [/\b(rbi|reserve bank|sebi|trai|police|cyber cell|customs|aadhaar|uidai|income tax)\b/i, 'Government / Regulatory Reference'],
      [/\b(guaranteed profit|double your money|instant loan|zero interest|100% return|daily payout)\b/i, 'Unrealistic Financial Offer'],
      [/\b(urgent|account blocked|kyc suspended|pay within|final warning|arrest warrant)\b/i, 'Urgent Coercive Demand'],
      [/\b(otp|pin|cvv|mpin|aadhaar number|pan number)\b/i, 'Sensitive Credential Prompt'],
    ];
    const claims: string[] = [];
    for (const [pat, label] of claimPatterns) {
      if (pat.test(rawText)) claims.push(label);
    }
    detectedElements.suspiciousClaims = claims;

    const upiMatches = rawText.match(/\b[a-zA-Z0-9._-]{2,64}@(?:okaxis|okhdfcbank|okicici|oksbi|ybl|ibl|axl|paytm|upi|sbi|hdfcbank|icici)\b/gi) || [];
    detectedElements.paymentTokensFound = Array.from(new Set(upiMatches.map((u) => u.toLowerCase())));

    const links: string[] = [];
    $('a[href^="http"]').each((_, el) => {
      const href = $(el).attr('href');
      if (href && links.length < 20) links.push(href);
    });
    detectedElements.externalLinks = links;
  }

  const inspectionId = crypto.randomUUID();
  db.prepare(`
    INSERT INTO website_inspections (
      id, indicator_id, requested_url, final_url, redirect_chain_json, inspected_at,
      status, http_status, page_title, visible_text_excerpt, detected_elements_json,
      failure_reason, ssrf_policy_decision, worker_version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    inspectionId,
    indicator.id,
    targetUrl,
    fetchRes.finalUrl,
    JSON.stringify(fetchRes.redirectChain),
    now,
    status,
    fetchRes.httpStatus,
    pageTitle,
    visibleTextExcerpt,
    JSON.stringify(detectedElements),
    failureReason,
    fetchRes.ssrfPolicyDecision,
    'CyberSentinel-SafeInspector/1.0'
  );

  // Preserve immutable visual snapshot + metadata evidence item with SHA-256
  const summaryLines = [
    `SSRF Policy: ${fetchRes.ssrfPolicyDecision}`,
    `Redirects: ${fetchRes.redirectChain.length} hop(s)`,
    `Login/Password Form: ${detectedElements.hasLoginForm ? 'Yes' : 'No'}`,
    `Payment Elements: ${detectedElements.hasPaymentForm ? 'Yes' : 'No'}`,
    `Claims: ${(detectedElements.suspiciousClaims as string[]).join(', ') || 'None detected'}`,
    ...(failureReason ? [`Failure/Stop Reason: ${failureReason}`] : []),
  ];

  const svgContent = buildInspectionSnapshotSvg({
    requestedUrl: targetUrl,
    finalUrl: fetchRes.finalUrl,
    status,
    httpStatus: fetchRes.httpStatus,
    pageTitle,
    inspectedAt: now,
    elementsSummary: summaryLines,
  });

  const evidenceId = crypto.randomUUID();
  const evidenceFilename = `inspection_${inspectionId.slice(0, 8)}.svg`;
  const storagePath = path.join(config.evidenceDir, evidenceFilename);
  const svgBuffer = Buffer.from(svgContent, 'utf8');
  fs.writeFileSync(storagePath, svgBuffer);
  const sha256 = crypto.createHash('sha256').update(svgBuffer).digest('hex');

  db.prepare(`
    INSERT INTO evidence_items (
      id, case_id, complaint_id, indicator_id, inspection_id, evidence_type,
      original_filename, storage_path, mime_type, size_bytes, sha256,
      acquired_at, source_url, acquisition_method, metadata_json, created_by
    ) VALUES (?, NULL, NULL, ?, ?, 'website_snapshot', ?, ?, 'image/svg+xml', ?, ?, ?, ?, 'safe_http_inspector', ?, ?)
  `).run(
    evidenceId,
    indicator.id,
    inspectionId,
    evidenceFilename,
    storagePath,
    svgBuffer.byteLength,
    sha256,
    now,
    fetchRes.finalUrl || targetUrl,
    JSON.stringify({ status, httpStatus: fetchRes.httpStatus, pageTitle, ssrfPolicyDecision: fetchRes.ssrfPolicyDecision }),
    params.actorUserId
  );

  recordEvidenceCustodyEvent({
    evidenceId,
    eventType: 'created',
    actorId: params.actorUserId,
    actorUsername: params.actorUsername,
    reason: `Safe HTTP website snapshot acquired (${status}).`,
    metadata: { sha256, targetUrl, ssrfPolicyDecision: fetchRes.ssrfPolicyDecision },
  });

  const auditId = recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'WEBSITE_INSPECTION_EXECUTED',
    entityType: 'website_inspection',
    entityId: inspectionId,
    details: {
      indicatorId: indicator.id,
      status,
      httpStatus: fetchRes.httpStatus,
      ssrfPolicyDecision: fetchRes.ssrfPolicyDecision,
      evidenceSha256: sha256,
    },
  });

  recordTimelineEvent({
    indicatorId: indicator.id,
    eventType: 'website_inspected',
    eventTime: now,
    actorType: 'worker',
    actorId: params.actorUsername,
    objectType: 'website_inspection',
    objectId: inspectionId,
    sourceRef: fetchRes.finalUrl || targetUrl,
    summary: `Website inspection ${status} (HTTP ${fetchRes.httpStatus ?? 'N/A'}); evidence SHA-256 ${sha256.slice(0, 12)}.`,
    details: { status, httpStatus: fetchRes.httpStatus, evidenceId },
    auditEventId: auditId,
  });

  return {
    id: inspectionId,
    indicatorId: indicator.id,
    requestedUrl: targetUrl,
    finalUrl: fetchRes.finalUrl,
    redirectChain: fetchRes.redirectChain,
    inspectedAt: now,
    status,
    httpStatus: fetchRes.httpStatus,
    pageTitle,
    visibleTextExcerpt,
    detectedElements,
    failureReason,
    ssrfPolicyDecision: fetchRes.ssrfPolicyDecision,
    evidenceItem: { id: evidenceId, filename: evidenceFilename, sha256, mimeType: 'image/svg+xml' },
  };
}
