import crypto from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.ts';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';
import { findCrossCaseConnections } from './correlationService.ts';

export const ClassificationOutputSchema = z.object({
  category: z.string(),
  confidence: z.number().min(0).max(1),
  explanation: z.string(),
  evidenceReferences: z.array(z.string()),
  recommendedNextStep: z.string(),
});

export type ClassificationRecommendation = z.infer<typeof ClassificationOutputSchema>;

async function tryOllamaStructured(systemPrompt: string, userContent: string): Promise<Record<string, unknown> | null> {
  if (!config.ollamaBaseUrl || !config.ollamaModel || config.ollamaBaseUrl.includes('disabled')) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(config.ollamaTimeoutMs, 15000));
  try {
    const res = await fetch(`${config.ollamaBaseUrl}/api/chat`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.ollamaModel,
        stream: false,
        format: 'json',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
      }),
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const payload = (await res.json()) as { message?: { content?: string } };
    if (!payload.message?.content) return null;
    return JSON.parse(payload.message.content) as Record<string, unknown>;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

export async function classifyIndicatorLocally(params: {
  indicatorId: string;
  actorUserId: string;
  actorUsername: string;
}): Promise<Record<string, unknown>> {
  const db = getDb();
  const now = new Date().toISOString();

  const indicator = db.prepare('SELECT * FROM indicators WHERE id = ?').get(params.indicatorId) as
    | { id: string; indicator_type: string; normalized_value: string; intel_status: string }
    | undefined;
  if (!indicator) throw new Error('Indicator not found.');

  const complaints = db
    .prepare(`
      SELECT c.complaint_id_external, c.crime_additional_information
      FROM complaints c
      JOIN complaint_indicators ci ON ci.complaint_id = c.id
      WHERE ci.indicator_id = ?
    `)
    .all(indicator.id) as Array<{ complaint_id_external: string; crime_additional_information: string }>;

  const inspection = db
    .prepare('SELECT id, page_title, visible_text_excerpt, status FROM website_inspections WHERE indicator_id = ? ORDER BY inspected_at DESC LIMIT 1')
    .get(indicator.id) as { id: string; page_title: string | null; visible_text_excerpt: string | null; status: string } | undefined;

  const riskWebsite = db
    .prepare("SELECT normalized_score, risk_level, red_flag_count FROM risk_assessments WHERE indicator_id = ? AND assessment_type = 'website' ORDER BY assessed_at DESC LIMIT 1")
    .get(indicator.id) as { normalized_score: number; risk_level: string; red_flag_count: number } | undefined;

  const riskPayment = db
    .prepare("SELECT normalized_score, risk_level, red_flag_count FROM risk_assessments WHERE indicator_id = ? AND assessment_type = 'payment' ORDER BY assessed_at DESC LIMIT 1")
    .get(indicator.id) as { normalized_score: number; risk_level: string; red_flag_count: number } | undefined;

  const matches = db
    .prepare('SELECT match_type, match_status, matched_value FROM intelligence_matches WHERE indicator_id = ?')
    .all(indicator.id) as Array<{ match_type: string; match_status: string; matched_value: string }>;

  const evidenceRefs = [
    ...complaints.map((c) => `Complaint:${c.complaint_id_external}`),
    ...(inspection ? [`Inspection:${inspection.id.slice(0, 8)}`] : []),
    ...matches.map((m) => `IntelMatch:${m.match_type}`),
  ];

  // Untrusted text bounded as data for optional local Ollama
  const corpus = [
    indicator.normalized_value,
    inspection?.page_title || '',
    inspection?.visible_text_excerpt || '',
    ...complaints.map((c) => c.crime_additional_information),
  ]
    .join('\n')
    .toLowerCase();

  let modelUsed = `${config.localModelName}`;
  let modelVersion = config.localModelVersion;
  let rec: ClassificationRecommendation | null = null;

  // Attempt optional local Ollama if running on localhost
  const systemPrompt = `You are a local cybercrime intelligence assistant. Classify the untrusted indicator JSON below strictly into one of the configured categories (phishing, fake_banking, fake_government, fake_investment, fake_loan, fake_job, fake_ecommerce, fake_customer_care, crypto_scam, impersonation, fraudulent_payment, benign_legitimate, suspicious_undetermined). Respond ONLY with JSON containing category, confidence (0-1), explanation, evidenceReferences, and recommendedNextStep. Never fabricate facts.`;
  const ollamaRaw = await tryOllamaStructured(
    systemPrompt,
    JSON.stringify({
      indicator: indicator.normalized_value,
      type: indicator.indicator_type,
      untrustedExcerpt: corpus.slice(0, 1200),
      evidenceRefs,
    })
  );

  if (ollamaRaw) {
    const parsed = ClassificationOutputSchema.safeParse(ollamaRaw);
    if (parsed.success) {
      rec = parsed.data;
      modelUsed = `Ollama:${config.ollamaModel}`;
      modelVersion = 'local-ollama';
    }
  }

  if (!rec) {
    // Deterministic grounded classifier (100% offline, evidence-referenced)
    let category = 'suspicious_undetermined';
    let confidence = 0.62;
    const reasons: string[] = [];

    if (/\b(sbi|hdfc|icici|rbi|kyc|netbanking|otp|mpin)\b/i.test(corpus)) {
      category = matches.some((m) => m.match_type === 'fuzzy_lookalike') ? 'fake_banking' : 'phishing';
      confidence = 0.89;
      reasons.push('Banking/KYC impersonation and credential cues observed in linked evidence.');
    } else if (/\b(police|customs|trai|digital arrest|court|aadhaar|uidai|govt|government)\b/i.test(corpus)) {
      category = /\b(portal|scheme|subsidy)\b/i.test(corpus) ? 'fake_government' : 'impersonation';
      confidence = 0.87;
      reasons.push('Government/law-enforcement impersonation indicators detected.');
    } else if (/\b(trading|investment|guaranteed profit|200%|forex|stock tips|ipo)\b/i.test(corpus)) {
      category = 'fake_investment';
      confidence = 0.88;
      reasons.push('Investment/trading return promises present in complaint/page evidence.');
    } else if (/\b(usdt|trc20|bitcoin|crypto|binance)\b/i.test(corpus)) {
      category = 'crypto_scam';
      confidence = 0.86;
      reasons.push('Virtual asset / cryptocurrency payment indicators present.');
    } else if (/\b(loan|processing fee|instant credit|sanction)\b/i.test(corpus)) {
      category = 'fake_loan';
      confidence = 0.85;
      reasons.push('Advance-fee or instant loan indicators present.');
    } else if (/\b(task|part[- ]time|telegram.*job|recruitment|registration fee)\b/i.test(corpus)) {
      category = 'fake_job';
      confidence = 0.84;
      reasons.push('Task/recruitment fee indicators present.');
    } else if (/\b(delivery|order|shopping|discount|courier|refund)\b/i.test(corpus)) {
      category = 'fake_ecommerce';
      confidence = 0.8;
      reasons.push('E-commerce or delivery payment indicators present.');
    } else if (/\b(helpline|customer care|toll free|anydesk|teamviewer)\b/i.test(corpus)) {
      category = 'fake_customer_care';
      confidence = 0.85;
      reasons.push('Customer-care / remote support scam indicators present.');
    } else if (indicator.intel_status === 'Whitelisted or Benign' || /\b(example\.org|official documentation|benign)\b/i.test(corpus)) {
      category = 'benign_legitimate';
      confidence = 0.78;
      reasons.push('Matched benign reference or whitelist indicator (requires human confirmation).');
    }

    if (riskWebsite) {
      reasons.push(`Website risk score: ${riskWebsite.normalized_score}/100 (${riskWebsite.risk_level}, ${riskWebsite.red_flag_count} flags).`);
    }
    if (riskPayment) {
      reasons.push(`Payment risk score: ${riskPayment.normalized_score}/100 (${riskPayment.risk_level}, ${riskPayment.red_flag_count} flags).`);
    }
    if (evidenceRefs.length === 0) {
      reasons.push('No external evidence captured yet; recommendation is unverified pending inspection.');
      confidence = Math.min(confidence, 0.55);
    }

    rec = {
      category,
      confidence,
      explanation: reasons.join(' '),
      evidenceReferences: evidenceRefs.length > 0 ? evidenceRefs : ['IndicatorRecordOnly'],
      recommendedNextStep:
        category === 'benign_legitimate'
          ? 'Review evidence and confirm Benign / False Positive if verified.'
          : 'Human reviewer to verify red flags, confirm category, and generate Section 79(3)(b) draft notice if applicable.',
    };
  }

  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO ai_classifications (
      id, indicator_id, category, confidence, model_name, model_version,
      explanation, evidence_references_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    indicator.id,
    rec.category,
    rec.confidence,
    modelUsed,
    modelVersion,
    rec.explanation,
    JSON.stringify(rec.evidenceReferences),
    now
  );

  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'AI_CLASSIFICATION_RECOMMENDED',
    entityType: 'indicator',
    entityId: indicator.id,
    modelVersion: `${modelUsed}@${modelVersion}`,
    details: { category: rec.category, confidence: rec.confidence, evidenceCount: rec.evidenceReferences.length },
  });

  return {
    id,
    indicatorId: indicator.id,
    modelName: modelUsed,
    modelVersion,
    createdAt: now,
    isAdvisoryRecommendation: true,
    ...rec,
  };
}

function detectLanguage(text: string): 'ta' | 'en' | 'mixed' {
  const hasTamil = /[\u0B80-\u0BFF]/.test(text);
  const hasLatin = /[a-zA-Z]/.test(text);
  if (hasTamil && hasLatin) return 'mixed';
  if (hasTamil) return 'ta';
  return 'en';
}

function extractHourFromTimestamp(ts: string | null): number | null {
  if (!ts) return null;
  const match = ts.match(/\b(\d{1,2}):(\d{2})/);
  if (match) return Number(match[1]);
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? null : d.getUTCHours();
}

export interface ChatResponsePayload {
  id: string;
  caseId: string;
  role: 'assistant';
  language: 'ta' | 'en' | 'mixed';
  content: string;
  citations: Array<{ caseNumber: string; filename: string; rowNumber: number; recordType: string; isOcr?: boolean; ocrConfidence?: number | null }>;
  modelVersion: string;
  suggestedDocumentAction?: { docType: string; recipientHint: string } | null;
  createdAt: string;
}

export function answerCaseChatQuery(params: {
  caseId: string;
  message: string;
  actorUserId: string;
  actorUsername: string;
}): ChatResponsePayload {
  const db = getDb();
  const now = new Date().toISOString();
  const lang = detectLanguage(params.message);

  const caseRow = db.prepare('SELECT * FROM cases WHERE id = ?').get(params.caseId) as
    | { id: string; crime_number: string; station: string; district: string; description: string }
    | undefined;
  if (!caseRow) throw new Error('Case not found.');

  // Save user message strictly scoped to this caseId (FR-11.1, FR-11.3)
  db.prepare(`
    INSERT INTO case_chat_messages (id, case_id, role, language, content, citations_json, model_version, created_at)
    VALUES (?, ?, 'user', ?, ?, '[]', NULL, ?)
  `).run(crypto.randomUUID(), params.caseId, lang, params.message, now);

  const history = db
    .prepare('SELECT role, content FROM case_chat_messages WHERE case_id = ? ORDER BY created_at DESC LIMIT 10')
    .all(params.caseId) as Array<{ role: string; content: string }>;

  const records = db
    .prepare(`
      SELECT r.*, f.filename
      FROM case_records r
      JOIN case_files f ON f.id = r.case_file_id
      WHERE r.case_id = ?
      ORDER BY r.row_number ASC
    `)
    .all(params.caseId) as Array<{
    id: string;
    record_type: string;
    row_number: number;
    primary_identifier: string | null;
    secondary_identifier: string | null;
    record_timestamp: string | null;
    amount: number | null;
    raw_json: string;
    is_ocr_extract: number;
    ocr_confidence: number | null;
    filename: string;
  }>;

  const lower = params.message.toLowerCase();
  const citations: ChatResponsePayload['citations'] = [];
  const pushCite = (r: (typeof records)[number]) => {
    if (citations.length < 15 && !citations.some((c) => c.filename === r.filename && c.rowNumber === r.row_number)) {
      citations.push({
        caseNumber: caseRow.crime_number,
        filename: r.filename,
        rowNumber: r.row_number,
        recordType: r.record_type,
        isOcr: r.is_ocr_extract === 1,
        ocrConfidence: r.ocr_confidence,
      });
    }
  };

  // Resolve number from message OR follow-up memory within the SAME case only (FR-7.5, FR-11.3)
  let targetNumber: string | null = null;
  const phoneInMsg = params.message.match(/(?:\+91[\s-]?)?([6-9]\d{9})/);
  if (phoneInMsg) {
    targetNumber = `+91${phoneInMsg[1]}`;
  } else if (/\b(same number|that number|earlier|previous)\b|அதே எண்|முந்தைய/i.test(params.message)) {
    for (const h of history.slice(1)) {
      const prevPhone = h.content.match(/(?:\+91[\s-]?)?([6-9]\d{9})/);
      if (prevPhone) {
        targetNumber = `+91${prevPhone[1]}`;
        break;
      }
    }
  }

  let reply = '';
  let suggestedDocumentAction: ChatResponsePayload['suggestedDocumentAction'] = null;
  const isTamil = lang === 'ta' || lang === 'mixed';

  // 1. Check Document Generation Request (FR-12.1)
  if (/\b(generate|draft|prepare|create)\b.*\b(notice|letter|report|email)\b|அறிக்கை|நோட்டீஸ்|கடிதம்/i.test(params.message)) {
    const isNotice = /79|notice|நோட்டீஸ்/i.test(params.message);
    const isTelecom = /airtel|jio|vi|bsnl|vodafone|telecom|cdr|caf/i.test(params.message);
    const isBank = /bank|sbi|hdfc|icici|axis|freeze|statement|வங்கி/i.test(params.message);
    const isEmail = /email|mail/i.test(params.message);
    const docType = isNotice ? 'section_79_notice' : isTelecom ? 'telecom_letter' : isBank ? 'bank_letter' : isEmail ? 'email_draft' : 'investigation_report';
    const recipientMatch = params.message.match(/(?:to|for)\s+([A-Za-z0-9 &.-]{2,40})/i);
    const recipientHint = recipientMatch ? recipientMatch[1].trim() : isTelecom ? 'Telecom Nodal Officer' : isBank ? 'Bank Nodal Officer' : 'Authority';

    suggestedDocumentAction = { docType, recipientHint };
    reply = isTamil
      ? `வழக்கு ${caseRow.crime_number} தரவுகளின் அடிப்படையில் "${docType}" ஆவணம் (${recipientHint}) தயாரிக்க தயாராக உள்ளது. கீழே உள்ள "Generate Document" பொத்தானை அழுத்தி தேவையான விவரங்களை சரிபார்த்து PDF/DOCX ஆக உருவாக்கவும்.`
      : `Document draft action prepared for Case ${caseRow.crime_number}: type "${docType}" addressed to "${recipientHint}". Click the generated action button below to verify all mandatory case fields and produce the versioned PDF/DOCX/Text output.`;
  }
  // 2. Legal guidance ONLY when explicitly requested (FR-10.1, FR-10.2)
  else if (/\b(legal|section|act|bns|ipc|it act|pmla|bnss|trai|law|statute)\b|சட்ட|பிரிவு/i.test(params.message)) {
    const cdrCount = records.filter((r) => r.record_type === 'CDR').length;
    const bankCount = records.filter((r) => r.record_type === 'BANK').length;
    const ipdrCount = records.filter((r) => r.record_type === 'IPDR').length;
    records.slice(0, 4).forEach(pushCite);

    reply = isTamil
      ? `[ஆலோசனை மட்டும் — சட்டப் பிரிவு (Legal Cell) சரிபார்ப்புக்கு உட்பட்டது / ADVISORY — SUBJECT TO VERIFICATION BY LEGAL CELL]\n\nவழக்கு ${caseRow.crime_number} பதிவுகளின் அடிப்படையில் (CDR: ${cdrCount}, Bank: ${bankCount}, IPDR: ${ipdrCount}):\n1. BNS பிரிவு 318(4) (முந்தைய IPC 420) — ஆன்லைன் நிதி மோசடி மற்றும் ஏமாற்றுதல்.\n2. தகவல் தொழில்நுட்பச் சட்டம் (IT Act) பிரிவு 66C & 66D — அடையாளத் திருட்டு மற்றும் ஆள்மாறாட்ட மோசடி.\n3. IT Act பிரிவு 79(3)(b) — இடைத்தரகர் / இணையதள முடக்கத்திற்கான வரைவு அறிவிப்பு.\n4. BNSS பிரிவு 94 (முந்தைய CrPC 91) — வங்கி மற்றும் தொலைத்தொடர்பு பதிவுகள் கோருதல்.\n5. BSA பிரிவு 63 — மின்னணு ஆதாரச் சான்றிதழ் (SHA-256 பதிவுகளுடன்).\n\nகுறிப்பு: இது ஒரு ஆலோசனை மட்டுமே; இறுதி சட்ட முடிவுகளுக்கு சட்டப் பிரிவின் ஒப்புதல் அவசியம்.`
      : `[ADVISORY — SUBJECT TO VERIFICATION BY THE LEGAL CELL]\n\nBased on records present in Case ${caseRow.crime_number} (CDR: ${cdrCount}, Bank: ${bankCount}, IPDR: ${ipdrCount}):\n- BNS Section 318(4) (Cheating / cyber financial fraud) — supported by ${bankCount} bank transaction record(s).\n- IT Act Section 66C & 66D (Identity theft / cheating by personation using computer resource).\n- IT Act Section 79(3)(b) (Intermediary due-diligence notice for verified unlawful digital resources).\n- BNSS Section 94 (Production of telecom CDR/CAF and bank KYC records).\n- BSA Section 63 (Certification of electronic records preserved with SHA-256 hashes).\n\nNote: Legal provisions are advisory suggestions only and must be verified by the Legal Cell.`;
  }
  // 3. No records imported yet (FR-7.4 strict refusal)
  else if (records.length === 0) {
    reply = isTamil
      ? `வழக்கு ${caseRow.crime_number} இல் இன்னும் CDR, IPDR, CAF அல்லது வங்கி அறிக்கை பதிவுகள் எதுவும் parse செய்யப்படவில்லை. சேமிக்கப்பட்ட தரவு இல்லாததால் தகவல்களை உருவாக்கவோ ஊகிக்கவோ இயலாது. முதலில் Case Files பகுதியில் கோப்புகளைப் பதிவேற்றி Parse செய்யவும்.`
      : `Case ${caseRow.crime_number} currently has no parsed CDR, IPDR, CAF, or Bank Statement records stored. I cannot guess or fabricate numbers, names, or dates. Please scan and confirm parsing for case files first.`;
  }
  // 4. Investigation guidance ("what next?" / summary) (FR-9.1..9.3)
  else if (/\b(what next|next step|suggest|recommend|guidance|summary|summarize|overview)\b|அடுத்து என்ன|சுருக்கம்|பரிந்துரை/i.test(params.message)) {
    const cdrs = records.filter((r) => r.record_type === 'CDR');
    const banks = records.filter((r) => r.record_type === 'BANK');
    const cafs = records.filter((r) => r.record_type === 'CAF');
    const ipdrs = records.filter((r) => r.record_type === 'IPDR');
    const crossMatches = findCrossCaseConnections(params.caseId);

    const contactCounts = new Map<string, { count: number; sample: (typeof records)[number] }>();
    for (const r of cdrs) {
      if (r.secondary_identifier) {
        const cur = contactCounts.get(r.secondary_identifier) || { count: 0, sample: r };
        cur.count += 1;
        contactCounts.set(r.secondary_identifier, cur);
      }
    }
    const topContact = Array.from(contactCounts.entries()).sort((a, b) => b[1].count - a[1].count)[0];
    if (topContact) pushCite(topContact[1].sample);
    if (banks[0]) pushCite(banks[0]);
    if (ipdrs[0]) pushCite(ipdrs[0]);

    const steps: string[] = [];
    if (topContact) {
      steps.push(
        isTamil
          ? `1. அதிக அழைப்புகள் கொண்ட எண் ${topContact[0]} (${topContact[1].count} அழைப்புகள் — ஆதாரம்: ${topContact[1].sample.filename}, வரிசை ${topContact[1].sample.row_number}) க்கான CAF/CDR விவரங்களைக் கோரவும்.`
          : `1. Request CAF & CDR for frequent contact ${topContact[0]} (${topContact[1].count} calls observed in ${topContact[1].sample.filename} row ${topContact[1].sample.row_number}).`
      );
    }
    if (banks.length > 0 && cafs.length === 0) {
      steps.push(
        isTamil
          ? `2. வங்கி பரிவர்த்தனைகளில் (${banks.length} பதிவுகள்) உள்ள எதிர் தரப்பு கணக்குகள் மற்றும் UPI ID களின் KYC விவரங்களை வங்கி நோடல் அதிகாரியிடம் கோரவும்.`
          : `2. Trace counterparty bank/UPI accounts across ${banks.length} parsed transaction(s) (citing ${banks[0].filename} row ${banks[0].row_number}) and verify subscriber CAF address.`
      );
    }
    if (crossMatches.length > 0) {
      steps.push(
        isTamil
          ? `3. பிற வழக்குகளுடன் இணைப்பு: ${crossMatches[0].identifier} என்ற தரவு வழக்கு ${crossMatches[0].matchedCrimeNumber} (${crossMatches[0].filename} வரிசை ${crossMatches[0].rowNumber}) இலும் காணப்படுகிறது — ஒருங்கிணைந்த ஆய்வு செய்யவும்.`
          : `3. Cross-case lead: identifier ${crossMatches[0].identifier} also appears in Case ${crossMatches[0].matchedCrimeNumber} (${crossMatches[0].filename} row ${crossMatches[0].rowNumber}).`
      );
    }
    if (steps.length === 0) {
      steps.push(
        isTamil
          ? `தற்போதுள்ள ${records.length} பதிவுகளை ஆய்வு செய்து, விடுபட்ட CAF/IPDR/வங்கி ஆவணங்களைப் பதிவேற்றவும்.`
          : `Review the ${records.length} parsed records and acquire missing CAF, IPDR, or bank KYC records.`
      );
    }

    reply = isTamil
      ? `வழக்கு ${caseRow.crime_number} — ஆதார சுருக்கம் & அடுத்த கட்டப் பரிந்துரைகள் (IO சரிபார்ப்புக்கான குறிகாட்டிகள்):\n• மொத்த பதிவுகள்: CDR (${cdrs.length}), IPDR (${ipdrs.length}), CAF (${cafs.length}), Bank (${banks.length})\n\nபரிந்துரைக்கப்பட்ட படிகள்:\n${steps.join('\n')}`
      : `Case ${caseRow.crime_number} Evidence Summary & Investigative Next Steps (Indicators for IO Verification):\n- Parsed records: CDR (${cdrs.length}), IPDR (${ipdrs.length}), CAF (${cafs.length}), Bank (${banks.length}), Cross-case links (${crossMatches.length})\n\nSuggested Steps:\n${steps.join('\n')}`;
  }
  // 5. Suspect / Number profile (FR-8.1)
  else if (targetNumber) {
    const matchedCdr = records.filter(
      (r) => r.record_type === 'CDR' && (r.primary_identifier === targetNumber || r.secondary_identifier === targetNumber)
    );
    const matchedCaf = records.filter(
      (r) => r.record_type === 'CAF' && (r.primary_identifier === targetNumber || r.secondary_identifier === targetNumber)
    );
    const matchedIpdr = records.filter(
      (r) => r.record_type === 'IPDR' && (r.primary_identifier === targetNumber || r.secondary_identifier === targetNumber)
    );
    const matchedBank = records.filter(
      (r) => r.record_type === 'BANK' && r.raw_json.includes(targetNumber.replace('+91', ''))
    );

    [...matchedCdr.slice(0, 4), ...matchedCaf.slice(0, 2), ...matchedIpdr.slice(0, 2), ...matchedBank.slice(0, 2)].forEach(pushCite);

    const crossMatches = findCrossCaseConnections(params.caseId).filter((m) => m.identifier === targetNumber);

    if (matchedCdr.length + matchedCaf.length + matchedIpdr.length + matchedBank.length === 0) {
      reply = isTamil
        ? `வழக்கு ${caseRow.crime_number} இன் சேமிக்கப்பட்ட பதிவுகளில் ${targetNumber} என்ற எண்ணிற்கான தரவு எதுவும் இல்லை.`
        : `No records found for ${targetNumber} in Case ${caseRow.crime_number}.`;
    } else {
      const nightCalls = matchedCdr.filter((r) => {
        const h = extractHourFromTimestamp(r.record_timestamp);
        return h !== null && h >= 0 && h < 5;
      });
      const cafSummary = matchedCaf[0] ? matchedCaf[0].raw_json.slice(0, 180) : 'Not available in case CAF records';
      reply = isTamil
        ? `எண் ${targetNumber} விவரக்குறிப்பு (வழக்கு ${caseRow.crime_number}):\n• CDR அழைப்புகள்: ${matchedCdr.length} (இரவு 00:00–05:00 அழைப்புகள்: ${nightCalls.length})\n• CAF சந்தாதாரர் விவரம்: ${matchedCaf.length > 0 ? cafSummary : 'வழக்கு கோப்புகளில் இல்லை'}\n• IPDR அமர்வுகள்: ${matchedIpdr.length}\n• வங்கித் தொடர்புகள்: ${matchedBank.length}\n• பிற வழக்கு இணைப்புகள்: ${crossMatches.length}`
        : `Number Profile for ${targetNumber} (Case ${caseRow.crime_number}):\n- CDR Activity: ${matchedCdr.length} record(s), including ${nightCalls.length} night-time call(s) (00:00–05:00)\n- CAF Details: ${matchedCaf.length > 0 ? cafSummary : 'No CAF record in this case'}\n- IPDR Sessions: ${matchedIpdr.length}\n- Bank Links: ${matchedBank.length}\n- Cross-case matches: ${crossMatches.length > 0 ? crossMatches.map((m) => `${m.matchedCrimeNumber} (${m.filename} row ${m.rowNumber})`).join(', ') : 'None'}`;
    }
  }
  // 6. Financial / Bank / Rapid credit-then-debit / Round amounts / Call-Bank correlation (FR-8.3, FR-8.5)
  else if (/\b(bank|transaction|money|debit|credit|round|rapid|upi|transfer|financial)\b|வங்கி|பணம்|பரிவர்த்தனை/i.test(params.message)) {
    const banks = records.filter((r) => r.record_type === 'BANK');
    if (banks.length === 0) {
      reply = isTamil
        ? `வழக்கு ${caseRow.crime_number} இல் வங்கி அறிக்கை பதிவுகள் எதுவும் இல்லை.`
        : `No bank statement records are stored in Case ${caseRow.crime_number}.`;
    } else {
      const roundTx = banks.filter((b) => b.amount !== null && Math.abs(b.amount) >= 1000 && Math.abs(b.amount) % 1000 === 0);
      const credits = banks.filter((b) => (b.amount || 0) > 0);
      const debits = banks.filter((b) => (b.amount || 0) < 0);
      const rapidPairs: string[] = [];
      for (const cr of credits) {
        const crMs = cr.record_timestamp ? Date.parse(cr.record_timestamp) : NaN;
        if (Number.isNaN(crMs)) continue;
        const nearDebit = debits.find((dr) => {
          const drMs = dr.record_timestamp ? Date.parse(dr.record_timestamp) : NaN;
          return !Number.isNaN(drMs) && drMs >= crMs && drMs - crMs <= 30 * 60 * 1000;
        });
        if (nearDebit) {
          pushCite(cr);
          pushCite(nearDebit);
          rapidPairs.push(`Credit ₹${cr.amount} (${cr.filename} row ${cr.row_number}) -> Debit ₹${Math.abs(nearDebit.amount || 0)} (${nearDebit.filename} row ${nearDebit.row_number})`);
        }
      }
      roundTx.slice(0, 4).forEach(pushCite);
      if (citations.length === 0) banks.slice(0, 4).forEach(pushCite);

      reply = isTamil
        ? `நிதி & வங்கி பரிவர்த்தனை பகுப்பாய்வு (IO சரிபார்ப்புக்கான குறிகாட்டிகள் — குற்ற நிரூபணம் அல்ல):\n• மொத்த பரிவர்த்தனைகள்: ${banks.length} (வரவு: ${credits.length}, பற்று: ${debits.length})\n• முழுத் தொகை பரிவர்த்தனைகள் (Round-amount): ${roundTx.length}\n• விரைவு வரவு-பற்று (Rapid credit-then-debit <= 30 நிமிடம்): ${rapidPairs.length > 0 ? rapidPairs.join('; ') : 'எதுவும் கண்டறியப்படவில்லை'}`
        : `Financial Pattern Analysis (Indicators for IO Verification):\n- Total Bank Transactions: ${banks.length} (Credits: ${credits.length}, Debits: ${debits.length})\n- Round-Amount Transfers (>= ₹1,000 multiples): ${roundTx.length}\n- Rapid Credit-then-Debit Sequences (<= 30 min): ${rapidPairs.length > 0 ? rapidPairs.join('; ') : 'None detected in timestamped rows'}`;
    }
  }
  // 7. CDR Frequency, Night calls, Forwarding, Spikes, First/Last calls (FR-8.2, FR-8.4)
  else if (/\b(cdr|call|contact|night|2 am|4 am|spike|forward|busiest|first|last|repeat|ipdr|ip)\b|அழைப்பு|இரவு|எண்கள்/i.test(params.message)) {
    const cdrs = records.filter((r) => r.record_type === 'CDR');
    const ipdrs = records.filter((r) => r.record_type === 'IPDR');
    if (cdrs.length === 0 && ipdrs.length === 0) {
      reply = isTamil
        ? `வழக்கு ${caseRow.crime_number} இல் CDR அல்லது IPDR பதிவுகள் இல்லை.`
        : `No CDR or IPDR records found in Case ${caseRow.crime_number}.`;
    } else {
      const contactFreq = new Map<string, { count: number; row: (typeof records)[number] }>();
      const nightRows: typeof records = [];
      const forwardingRows: typeof records = [];

      for (const r of cdrs) {
        const peer = r.secondary_identifier || r.primary_identifier || 'Unknown';
        const cur = contactFreq.get(peer) || { count: 0, row: r };
        cur.count += 1;
        contactFreq.set(peer, cur);

        const hr = extractHourFromTimestamp(r.record_timestamp);
        if (hr !== null && hr >= 0 && hr <= 4) nightRows.push(r);
        if (/forward|cf|divert/i.test(r.raw_json)) forwardingRows.push(r);
      }

      const topContacts = Array.from(contactFreq.entries())
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, 5);
      topContacts.forEach(([, v]) => pushCite(v.row));
      nightRows.slice(0, 3).forEach(pushCite);
      ipdrs.slice(0, 2).forEach(pushCite);

      const topListText = topContacts.map(([num, v]) => `${num} (${v.count} calls, ${v.row.filename} row ${v.row.row_number})`).join('; ');
      reply = isTamil
        ? `CDR & IPDR பகுப்பாய்வு (IO சரிபார்ப்புக்கான குறிகாட்டிகள்):\n• அதிக தொடர்புகள்: ${topListText || 'இல்லை'}\n• இரவு நேர அழைப்புகள் (00:00–04:59): ${nightRows.length}\n• Call Forwarding குறிகாட்டிகள்: ${forwardingRows.length}\n• IPDR அமர்வுகள்: ${ipdrs.length}`
        : `CDR & IPDR Frequency / Pattern Indicators (For IO Verification):\n- Top Contacts: ${topListText || 'None'}\n- Night-Time Calls (00:00–04:59): ${nightRows.length}\n- Call Forwarding Indicators: ${forwardingRows.length}\n- IPDR Sessions Recorded: ${ipdrs.length}\n- First / Last CDR Record: ${cdrs[0]?.record_timestamp || 'N/A'} to ${cdrs[cdrs.length - 1]?.record_timestamp || 'N/A'}`;
    }
  }
  // 8. Generic grounded response citing available records without fabricating
  else {
    const crossMatches = findCrossCaseConnections(params.caseId);
    records.slice(0, 5).forEach(pushCite);
    const ocrNote = records.some((r) => r.is_ocr_extract === 1)
      ? ' Note: Some records are OCR extracts with confidence scores logged in citations.'
      : '';
    reply = isTamil
      ? `வழக்கு ${caseRow.crime_number} (${caseRow.station}, ${caseRow.district}) இல் மொத்தம் ${records.length} பதிவுகள் மற்றும் ${crossMatches.length} பிற வழக்கு இணைப்புகள் உள்ளன. குறிப்பிட்ட எண் (எ.கா. +9198...), வங்கி பரிவர்த்தனை, இரவு அழைப்புகள், "அடுத்து என்ன?", அல்லது சட்டப் பிரிவுகள் குறித்து கேட்கவும்.${ocrNote}`
      : `Case ${caseRow.crime_number} (${caseRow.station}, ${caseRow.district}) has ${records.length} parsed case record(s) and ${crossMatches.length} cross-case link(s). Ask about a specific phone number, top contacts, night calls, bank rapid credit-debit patterns, "what next?", or explicitly request legal guidance.${ocrNote}`;
  }

  const msgId = crypto.randomUUID();
  const modelVersionStr = `${config.localModelName}@${config.localModelVersion}`;
  db.prepare(`
    INSERT INTO case_chat_messages (id, case_id, role, language, content, citations_json, model_version, created_at)
    VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?)
  `).run(msgId, params.caseId, lang, reply, JSON.stringify(citations), modelVersionStr, now);

  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'CASE_CHAT_QUERY',
    entityType: 'case',
    entityId: params.caseId,
    modelVersion: modelVersionStr,
    details: { language: lang, citationCount: citations.length },
  });

  return {
    id: msgId,
    caseId: params.caseId,
    role: 'assistant',
    language: lang,
    content: reply,
    citations,
    modelVersion: modelVersionStr,
    suggestedDocumentAction,
    createdAt: now,
  };
}
