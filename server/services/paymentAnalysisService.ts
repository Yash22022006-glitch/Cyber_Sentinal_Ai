import crypto from 'node:crypto';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';

const KNOWN_GATEWAYS: Array<{ name: string; domain: string; pattern: RegExp }> = [
  { name: 'Razorpay', domain: 'razorpay.com', pattern: /\brazorpay\b|rzp\.io/i },
  { name: 'Cashfree', domain: 'cashfree.com', pattern: /\bcashfree\b/i },
  { name: 'PayU', domain: 'payu.in', pattern: /\bpayu\b|payubiz/i },
  { name: 'PhonePe Gateway', domain: 'phonepe.com', pattern: /\bphonepe\b/i },
  { name: 'Paytm Gateway', domain: 'paytm.com', pattern: /\bpaytm\b/i },
  { name: 'Stripe', domain: 'stripe.com', pattern: /\bstripe\b/i },
  { name: 'BillDesk', domain: 'billdesk.com', pattern: /\bbilldesk\b/i },
  { name: 'CCAvenue', domain: 'ccavenue.com', pattern: /\bccavenue\b/i },
];

export function analyzePaymentForIndicator(params: {
  indicatorId: string;
  actorUserId: string;
  actorUsername: string;
}): Array<Record<string, unknown>> {
  const db = getDb();
  const now = new Date().toISOString();

  const indicator = db.prepare('SELECT * FROM indicators WHERE id = ?').get(params.indicatorId) as
    | { id: string; indicator_type: string; normalized_value: string }
    | undefined;

  if (!indicator) {
    throw new Error('Indicator not found.');
  }

  const latestInspection = db
    .prepare('SELECT * FROM website_inspections WHERE indicator_id = ? ORDER BY inspected_at DESC LIMIT 1')
    .get(indicator.id) as
    | {
        id: string;
        requested_url: string;
        final_url: string | null;
        visible_text_excerpt: string | null;
        detected_elements_json: string;
      }
    | undefined;

  const linkedNarratives = db
    .prepare(`
      SELECT c.crime_additional_information, c.suspect_details, c.complaint_id_external
      FROM complaints c
      JOIN complaint_indicators ci ON ci.complaint_id = c.id
      WHERE ci.indicator_id = ?
    `)
    .all(indicator.id) as Array<{
    crime_additional_information: string;
    suspect_details: string | null;
    complaint_id_external: string;
  }>;

  const coPaymentIndicators = db
    .prepare(`
      SELECT DISTINCT i2.indicator_type, i2.normalized_value
      FROM complaint_indicators ci1
      JOIN complaint_indicators ci2 ON ci1.complaint_id = ci2.complaint_id
      JOIN indicators i2 ON i2.id = ci2.indicator_id
      WHERE ci1.indicator_id = ? AND i2.indicator_type IN ('upi_id', 'crypto_wallet', 'payment_ref')
    `)
    .all(indicator.id) as Array<{ indicator_type: string; normalized_value: string }>;

  const corpus = [
    indicator.normalized_value,
    latestInspection?.visible_text_excerpt || '',
    ...linkedNarratives.map((c) => `${c.crime_additional_information} ${c.suspect_details || ''}`),
  ].join('\n');

  const observations: Array<{
    paymentMode: string;
    gatewayName: string | null;
    gatewayDomain: string | null;
    publicIdentifier: string | null;
    beneficiaryVisibility: string;
    gatewayAuthorizedState: 'Yes' | 'No' | 'Requires Verification';
    extractionSource: string;
    confidence: number;
    details: Record<string, unknown>;
  }> = [];

  // Detect UPI IDs
  const upis = new Set<string>();
  if (indicator.indicator_type === 'upi_id') upis.add(indicator.normalized_value);
  for (const co of coPaymentIndicators) {
    if (co.indicator_type === 'upi_id') upis.add(co.normalized_value);
  }
  const corpusUpis =
    corpus.match(/\b[a-zA-Z0-9._-]{2,64}@(?:okaxis|okhdfcbank|okicici|oksbi|ybl|ibl|axl|paytm|upi|sbi|hdfcbank|icici)\b/gi) || [];
  for (const u of corpusUpis) upis.add(u.toLowerCase());

  for (const upi of upis) {
    observations.push({
      paymentMode: 'UPI',
      gatewayName: null,
      gatewayDomain: null,
      publicIdentifier: upi,
      beneficiaryVisibility: 'Opaque UPI VPA (Beneficiary identity cannot be inferred without NPCI/Bank verification)',
      gatewayAuthorizedState: 'Requires Verification',
      extractionSource: latestInspection ? 'website_and_complaint' : 'complaint_text',
      confidence: 0.94,
      details: { upiCountInCorpus: upis.size },
    });
  }

  // Detect Crypto
  const hasCrypto =
    indicator.indicator_type === 'crypto_wallet' ||
    coPaymentIndicators.some((c) => c.indicator_type === 'crypto_wallet') ||
    /\b(usdt|trc20|erc20|bitcoin|btc|eth|crypto wallet|binance pay)\b/i.test(corpus);
  if (hasCrypto) {
    const wallet = coPaymentIndicators.find((c) => c.indicator_type === 'crypto_wallet')?.normalized_value || null;
    observations.push({
      paymentMode: 'Cryptocurrency / Virtual Asset',
      gatewayName: null,
      gatewayDomain: null,
      publicIdentifier: wallet,
      beneficiaryVisibility: 'Pseudonymous on-chain address',
      gatewayAuthorizedState: 'Requires Verification',
      extractionSource: 'corpus_analysis',
      confidence: 0.9,
      details: { cryptoOnlyIndicator: upis.size === 0 && !/\b(imps|neft|rtgs|card|net banking)\b/i.test(corpus) },
    });
  }

  // Detect Gift Cards / Vouchers
  if (/\b(gift card|google play card|amazon pay gift|redeem code|voucher code)\b/i.test(corpus)) {
    observations.push({
      paymentMode: 'Gift Card / Voucher',
      gatewayName: null,
      gatewayDomain: null,
      publicIdentifier: null,
      beneficiaryVisibility: 'Anonymous bearer redemption code',
      gatewayAuthorizedState: 'No',
      extractionSource: 'corpus_analysis',
      confidence: 0.88,
      details: {},
    });
  }

  // Detect Bank Transfer (IMPS/NEFT/RTGS)
  if (/\b(imps|neft|rtgs|ifsc|account no|bank transfer|savings account)\b/i.test(corpus)) {
    observations.push({
      paymentMode: 'Bank Transfer (IMPS/NEFT/RTGS)',
      gatewayName: null,
      gatewayDomain: null,
      publicIdentifier: null,
      beneficiaryVisibility: /\b(personal|savings)\b/i.test(corpus)
        ? 'Individual/Personal account indicator'
        : 'Requires Bank KYC Verification',
      gatewayAuthorizedState: 'Requires Verification',
      extractionSource: 'corpus_analysis',
      confidence: 0.84,
      details: {},
    });
  }

  // Detect QR Payment
  if (/\b(qr code|scan & pay|scan and pay|upi qr)\b/i.test(corpus)) {
    observations.push({
      paymentMode: 'QR Payment',
      gatewayName: null,
      gatewayDomain: null,
      publicIdentifier: upis.size > 0 ? Array.from(upis)[0] : 'Public QR Image / Prompt',
      beneficiaryVisibility: 'QR beneficiary unverified from public page alone',
      gatewayAuthorizedState: 'Requires Verification',
      extractionSource: 'corpus_analysis',
      confidence: 0.82,
      details: {},
    });
  }

  // Detect Gateways
  for (const gw of KNOWN_GATEWAYS) {
    if (gw.pattern.test(corpus)) {
      observations.push({
        paymentMode: 'Payment Gateway',
        gatewayName: gw.name,
        gatewayDomain: gw.domain,
        publicIdentifier: null,
        beneficiaryVisibility: 'Merchant identity requires aggregator verification',
        gatewayAuthorizedState: 'Requires Verification',
        extractionSource: 'corpus_analysis',
        confidence: 0.85,
        details: { aggregatorDomain: gw.domain },
      });
    }
  }

  // Clear previous observations for fresh deterministic re-analysis or insert new snapshot
  db.prepare('DELETE FROM payment_observations WHERE indicator_id = ?').run(indicator.id);
  const insertStmt = db.prepare(`
    INSERT INTO payment_observations (
      id, indicator_id, inspection_id, payment_mode, gateway_name, gateway_domain,
      public_identifier, beneficiary_visibility, gateway_authorized_state,
      extraction_source, confidence, observed_at, details_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const saved: Array<Record<string, unknown>> = [];
  for (const obs of observations) {
    const id = crypto.randomUUID();
    insertStmt.run(
      id,
      indicator.id,
      latestInspection?.id || null,
      obs.paymentMode,
      obs.gatewayName,
      obs.gatewayDomain,
      obs.publicIdentifier,
      obs.beneficiaryVisibility,
      obs.gatewayAuthorizedState,
      obs.extractionSource,
      obs.confidence,
      now,
      JSON.stringify(obs.details)
    );
    saved.push({ id, ...obs, observedAt: now });
  }

  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'PAYMENT_ANALYSIS_EXECUTED',
    entityType: 'indicator',
    entityId: indicator.id,
    details: { observationsCount: saved.length },
  });

  return saved;
}
