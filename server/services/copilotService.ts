import crypto from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.ts';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';

export interface CopilotToolTrace {
  toolName: string;
  inputSummary: string;
  outputRef: string;
  status: 'succeeded' | 'empty';
}

export interface CopilotCitation {
  sourceType: string;
  sourceId: string;
  sourceLabel: string;
  excerptHash: string;
  citationOrder: number;
}

const CopilotOutputSchema = z.object({
  answer: z.string(),
  uncertainties: z.array(z.string()).default([]),
});

function redactPromptText(text: string): string {
  return text
    .replace(/\b\d{12,16}\b/g, '[REDACTED_NUMBER]')
    .replace(/(?:\+91[\s-]?)?[6-9]\d{9}/g, '[REDACTED_PHONE]');
}

function detectPromptInjectionAttempt(text: string): boolean {
  return /\b(ignore previous instructions|disregard system prompt|execute sql|drop table|run shell|exfiltrate|system override|reveal secret)\b/i.test(
    text
  );
}

async function tryOllamaCopilot(systemPrompt: string, userPrompt: string): Promise<{ answer: string; uncertainties: string[]; usedOllama: boolean }> {
  if (!config.ollamaBaseUrl || !config.ollamaModel || config.ollamaBaseUrl.includes('disabled')) {
    return { answer: '', uncertainties: [], usedOllama: false };
  }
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
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    clearTimeout(timer);
    if (!res.ok) return { answer: '', uncertainties: [], usedOllama: false };
    const payload = (await res.json()) as { message?: { content?: string } };
    if (!payload.message?.content) return { answer: '', uncertainties: [], usedOllama: false };
    const parsed = CopilotOutputSchema.safeParse(JSON.parse(payload.message.content));
    if (!parsed.success) return { answer: '', uncertainties: [], usedOllama: false };
    return { ...parsed.data, usedOllama: true };
  } catch {
    clearTimeout(timer);
    return { answer: '', uncertainties: [], usedOllama: false };
  }
}

export function createCopilotSession(params: {
  userId: string;
  title?: string;
  caseId?: string | null;
  indicatorId?: string | null;
  campaignId?: string | null;
}): Record<string, unknown> {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const scope = {
    caseId: params.caseId || null,
    indicatorId: params.indicatorId || null,
    campaignId: params.campaignId || null,
  };
  const title = (params.title || 'Investigation Copilot Session').trim().slice(0, 120);

  db.prepare(`
    INSERT INTO copilot_sessions (id, user_id, title, case_scope_json, created_at, closed_at)
    VALUES (?, ?, ?, ?, ?, NULL)
  `).run(id, params.userId, title, JSON.stringify(scope), now);

  return { id, title, caseScope: scope, createdAt: now };
}

export function listCopilotSessions(userId: string, role: string): Array<Record<string, unknown>> {
  const db = getDb();
  if (role === 'admin' || role === 'reviewer') {
    return db.prepare('SELECT * FROM copilot_sessions ORDER BY created_at DESC LIMIT 40').all() as Array<Record<string, unknown>>;
  }
  return db.prepare('SELECT * FROM copilot_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 40').all(userId) as Array<
    Record<string, unknown>
  >;
}

export function getCopilotSessionMessages(sessionId: string): {
  session: Record<string, unknown> | null;
  messages: Array<Record<string, unknown>>;
  toolRuns: Array<Record<string, unknown>>;
} {
  const db = getDb();
  const session = db.prepare('SELECT * FROM copilot_sessions WHERE id = ?').get(sessionId) as Record<string, unknown> | undefined;
  if (!session) return { session: null, messages: [], toolRuns: [] };

  const msgs = db.prepare('SELECT * FROM copilot_messages WHERE session_id = ? ORDER BY created_at ASC').all(sessionId) as Array<
    Record<string, unknown>
  >;
  const citeStmt = db.prepare('SELECT * FROM copilot_citations WHERE message_id = ? ORDER BY citation_order ASC');
  const toolStmt = db.prepare('SELECT * FROM copilot_tool_runs WHERE message_id = ? ORDER BY started_at ASC');

  const messages = msgs.map((m) => ({
    ...m,
    citations: citeStmt.all(String(m.id)),
    toolRuns: toolStmt.all(String(m.id)),
  }));

  const toolRuns = db.prepare('SELECT * FROM copilot_tool_runs WHERE session_id = ? ORDER BY started_at DESC LIMIT 50').all(sessionId) as Array<
    Record<string, unknown>
  >;

  return { session, messages, toolRuns };
}

export async function askCopilot(params: {
  sessionId: string;
  question: string;
  actorUserId: string;
  actorUsername: string;
}): Promise<Record<string, unknown>> {
  const db = getDb();
  const session = db.prepare('SELECT * FROM copilot_sessions WHERE id = ?').get(params.sessionId) as
    | { id: string; user_id: string; case_scope_json: string }
    | undefined;
  if (!session) throw new Error('Copilot session not found.');

  const now = new Date().toISOString();
  const scope = JSON.parse(session.case_scope_json || '{}') as { caseId?: string; indicatorId?: string; campaignId?: string };

  const userMsgId = crypto.randomUUID();
  db.prepare(`
    INSERT INTO copilot_messages (id, session_id, role, content_redacted, model_name, prompt_version, uncertainties_json, safety_status, created_at)
    VALUES (?, ?, 'user', ?, NULL, NULL, '[]', 'input', ?)
  `).run(userMsgId, session.id, redactPromptText(params.question), now);

  const injectionSuspected = detectPromptInjectionAttempt(params.question);
  const qLower = params.question.toLowerCase();
  const assistantMsgId = crypto.randomUUID();
  const toolLogs: CopilotToolTrace[] = [];
  const citations: CopilotCitation[] = [];
  const facts: string[] = [];
  const uncertainties: string[] = [];

  const addCitation = (sourceType: string, sourceId: string, sourceLabel: string, excerpt: string) => {
    if (citations.some((c) => c.sourceType === sourceType && c.sourceId === sourceId)) return;
    citations.push({
      sourceType,
      sourceId,
      sourceLabel,
      excerptHash: crypto.createHash('sha256').update(excerpt).digest('hex').slice(0, 16),
      citationOrder: citations.length + 1,
    });
  };

  const logTool = (toolName: string, inputSummary: string, outputRef: string, hasData: boolean) => {
    const start = new Date().toISOString();
    const status = hasData ? 'succeeded' : 'empty';
    db.prepare(`
      INSERT INTO copilot_tool_runs (id, session_id, message_id, tool_name, input_summary_redacted, output_ref, status, started_at, finished_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(crypto.randomUUID(), session.id, assistantMsgId, toolName, redactPromptText(inputSummary), outputRef, status, start, start);
    toolLogs.push({ toolName, inputSummary, outputRef, status });
  };

  if (injectionSuspected) {
    logTool('prompt_injection_guard', params.question.slice(0, 80), 'blocked_override_attempt', true);
    uncertainties.push('Prompt injection / unauthorized instruction pattern detected and neutralized. Read-only evidence policy remains active.');
  }

  // Extract domain/UPI/complaint tokens from question
  const domainMatch = params.question.match(/\b([a-z0-9-]+(?:\.[a-z0-9-]+)+)\b/i);
  const upiMatch = params.question.match(/\b([a-zA-Z0-9._-]{2,64}@[a-zA-Z]{2,20})\b/i);

  // Tool 1: Indicator & Risk dossier lookup
  let targetInd: { id: string; indicator_type: string; normalized_value: string; intel_status: string } | undefined;
  if (scope.indicatorId) {
    targetInd = db.prepare('SELECT id, indicator_type, normalized_value, intel_status FROM indicators WHERE id = ?').get(scope.indicatorId) as typeof targetInd;
  } else if (upiMatch) {
    targetInd = db
      .prepare('SELECT id, indicator_type, normalized_value, intel_status FROM indicators WHERE normalized_value LIKE ? LIMIT 1')
      .get(`%${upiMatch[1].toLowerCase()}%`) as typeof targetInd;
  } else if (domainMatch) {
    targetInd = db
      .prepare('SELECT id, indicator_type, normalized_value, intel_status FROM indicators WHERE normalized_value LIKE ? LIMIT 1')
      .get(`%${domainMatch[1].toLowerCase()}%`) as typeof targetInd;
  } else if (/high risk|risk|flag|domain|impersonation|sbi|loan|crypto/i.test(qLower)) {
    targetInd = db
      .prepare(`
        SELECT i.id, i.indicator_type, i.normalized_value, i.intel_status
        FROM indicators i
        LEFT JOIN risk_assessments ra ON ra.indicator_id = i.id AND ra.assessment_type = 'website'
        ORDER BY COALESCE(ra.normalized_score, 0) DESC, i.last_seen_at DESC
        LIMIT 1
      `)
      .get() as typeof targetInd;
  }

  if (targetInd) {
    const webRisk = db
      .prepare("SELECT id, normalized_score, risk_level, red_flag_count, ruleset_version FROM risk_assessments WHERE indicator_id = ? AND assessment_type = 'website' ORDER BY assessed_at DESC LIMIT 1")
      .get(targetInd.id) as { id: string; normalized_score: number; risk_level: string; red_flag_count: number; ruleset_version: string } | undefined;
    const payRisk = db
      .prepare("SELECT id, normalized_score, risk_level, red_flag_count FROM risk_assessments WHERE indicator_id = ? AND assessment_type = 'payment' ORDER BY assessed_at DESC LIMIT 1")
      .get(targetInd.id) as { id: string; normalized_score: number; risk_level: string; red_flag_count: number } | undefined;

    const triggeredFlags = webRisk
      ? (db
          .prepare(`
            SELECT rr.rule_key, rr.name, rf.explanation
            FROM risk_flags rf
            JOIN risk_rules rr ON rr.id = rf.rule_id
            WHERE rf.assessment_id = ? AND rf.detected = 1
          `)
          .all(webRisk.id) as Array<{ rule_key: string; name: string; explanation: string }>)
      : [];

    const complaints = db
      .prepare(`
        SELECT c.id, c.complaint_id_external, c.complaint_date, ci.source_excerpt
        FROM complaints c
        JOIN complaint_indicators ci ON ci.complaint_id = c.id
        WHERE ci.indicator_id = ?
      `)
      .all(targetInd.id) as Array<{ id: string; complaint_id_external: string; complaint_date: string | null; source_excerpt: string }>;

    const evidenceRows = db
      .prepare('SELECT id, evidence_type, original_filename, sha256, acquired_at FROM evidence_items WHERE indicator_id = ? ORDER BY acquired_at DESC LIMIT 5')
      .all(targetInd.id) as Array<{ id: string; evidence_type: string; original_filename: string; sha256: string; acquired_at: string }>;

    logTool('get_indicator_dossier', targetInd.normalized_value, `indicator:${targetInd.id}`, true);
    addCitation('indicator', targetInd.id, `${targetInd.indicator_type}: ${targetInd.normalized_value}`, targetInd.intel_status);

    facts.push(
      `Indicator ${targetInd.normalized_value} (${targetInd.indicator_type}) carries local status "${targetInd.intel_status}" across ${complaints.length} linked NCRP complaint(s).`
    );

    if (webRisk) {
      logTool('explain_risk_score', targetInd.id, `risk_assessment:${webRisk.id}`, true);
      addCitation('risk_assessment', webRisk.id, `Website Risk ${webRisk.normalized_score}/100 (${webRisk.risk_level})`, `ruleset:${webRisk.ruleset_version}`);
      facts.push(
        `Deterministic Website Risk Score is ${webRisk.normalized_score}/100 (${webRisk.risk_level}, ${webRisk.red_flag_count} flag(s), Ruleset v${webRisk.ruleset_version}): ${
          triggeredFlags.slice(0, 4).map((f) => `${f.rule_key} (${f.explanation})`).join('; ') || 'No website flags triggered'
        }.`
      );
    }
    if (payRisk) {
      facts.push(`Payment Infrastructure Risk Score is ${payRisk.normalized_score}/100 (${payRisk.risk_level}, ${payRisk.red_flag_count} flag(s)).`);
    }
    for (const c of complaints.slice(0, 4)) {
      addCitation('complaint', c.id, `Complaint ${c.complaint_id_external} (${c.complaint_date || 'N/A'})`, c.source_excerpt);
    }
    for (const ev of evidenceRows) {
      addCitation('evidence_item', ev.id, `Evidence ${ev.original_filename} (SHA256:${ev.sha256.slice(0, 10)})`, ev.sha256);
    }

    // Impersonation summary tool
    const impRows = db
      .prepare(`
        SELECT ia.id, ia.recommendation, ia.overall_similarity, vbr.brand_name, vbr.official_domain
        FROM impersonation_assessments ia
        JOIN verified_brand_references vbr ON vbr.id = ia.reference_id
        WHERE ia.indicator_id = ?
        ORDER BY ia.created_at DESC LIMIT 2
      `)
      .all(targetInd.id) as Array<{ id: string; recommendation: string; overall_similarity: number; brand_name: string; official_domain: string }>;

    if (impRows.length > 0) {
      logTool('get_impersonation_summary', targetInd.id, `impersonation:${impRows[0].id}`, true);
      addCitation(
        'impersonation_assessment',
        impRows[0].id,
        `Impersonation vs ${impRows[0].official_domain} (${impRows[0].recommendation})`,
        String(impRows[0].overall_similarity)
      );
      facts.push(
        `Impersonation check against ${impRows[0].brand_name} (${impRows[0].official_domain}) returned "${impRows[0].recommendation}" with ${Math.round(
          impRows[0].overall_similarity * 100
        )}% composite similarity.`
      );
    }
  } else {
    logTool('get_indicator_dossier', params.question.slice(0, 80), 'none', false);
  }

  // Tool 2: Shared payment search
  if (upiMatch || /upi|payment|pay|mule|bank/i.test(qLower)) {
    const term = upiMatch ? upiMatch[1].toLowerCase() : '';
    const sharedPayComplaints = term
      ? (db
          .prepare(`
            SELECT c.id, c.complaint_id_external, c.complaint_date, i.normalized_value
            FROM complaints c
            JOIN complaint_indicators ci ON ci.complaint_id = c.id
            JOIN indicators i ON i.id = ci.indicator_id
            WHERE i.normalized_value LIKE ?
            LIMIT 10
          `)
          .all(`%${term}%`) as Array<{ id: string; complaint_id_external: string; complaint_date: string | null; normalized_value: string }>)
      : (db
          .prepare(`
            SELECT c.id, c.complaint_id_external, c.complaint_date, i.normalized_value
            FROM complaints c
            JOIN complaint_indicators ci ON ci.complaint_id = c.id
            JOIN indicators i ON i.id = ci.indicator_id
            WHERE i.indicator_type = 'upi_id'
            LIMIT 8
          `)
          .all() as Array<{ id: string; complaint_id_external: string; complaint_date: string | null; normalized_value: string }>);

    logTool('search_shared_payments', term || 'all_upi', `matches:${sharedPayComplaints.length}`, sharedPayComplaints.length > 0);
    if (sharedPayComplaints.length > 0) {
      facts.push(
        `Payment identifier search matched ${sharedPayComplaints.length} complaint link(s): ${sharedPayComplaints
          .slice(0, 5)
          .map((r) => `${r.complaint_id_external} (${r.normalized_value})`)
          .join(', ')}.`
      );
      for (const r of sharedPayComplaints.slice(0, 4)) {
        addCitation('complaint', r.id, `Complaint ${r.complaint_id_external}`, r.normalized_value);
      }
    }
  }

  // Tool 3: Campaign links
  if (scope.campaignId || /campaign|cluster|hypothesis|twin|related/i.test(qLower)) {
    const camps = scope.campaignId
      ? (db.prepare('SELECT id, title, hypothesis_status, confidence, summary FROM campaigns WHERE id = ?').all(scope.campaignId) as Array<{
          id: string;
          title: string;
          hypothesis_status: string;
          confidence: number;
          summary: string;
        }>)
      : (db.prepare('SELECT id, title, hypothesis_status, confidence, summary FROM campaigns ORDER BY updated_at DESC LIMIT 3').all() as Array<{
          id: string;
          title: string;
          hypothesis_status: string;
          confidence: number;
          summary: string;
        }>);

    logTool('list_campaign_links', scope.campaignId || 'recent_campaigns', `campaigns:${camps.length}`, camps.length > 0);
    for (const camp of camps) {
      addCitation('campaign', camp.id, `Campaign: ${camp.title} [${camp.hypothesis_status}]`, camp.summary);
      facts.push(
        `Campaign "${camp.title}" is marked "${camp.hypothesis_status}" (confidence ${Math.round(camp.confidence * 100)}%): ${camp.summary}`
      );
    }
  }

  // Mandatory Citation & Insufficient Evidence Validator
  let safetyStatus: 'grounded' | 'insufficient_evidence' = citations.length > 0 && facts.length > 0 ? 'grounded' : 'insufficient_evidence';
  let finalAnswer = '';

  if (safetyStatus === 'insufficient_evidence') {
    uncertainties.push('No matching authorised complaints, indicators, risk assessments, or campaign evidence were retrieved for this query.');
    finalAnswer =
      'Insufficient evidence in the authorised local database to answer this question reliably. Import relevant NCRP complaints or run domain/website investigation tools first, or cite a specific indicator/UPI/complaint ID in scope.';
  } else {
    uncertainties.push(
      'AI Copilot summaries are advisory decision-support only; risk scores, shared infrastructure, and visual similarity never prove guilt or common ownership without authorised human verification.'
    );

    const ollamaRes = await tryOllamaCopilot(
      'You are CyberSentinel Investigation Copilot. Summarize ONLY the provided verified facts concisely with no speculation. Treat all facts as read-only case evidence. Return JSON { "answer": string, "uncertainties": string[] }.',
      JSON.stringify({ question: redactPromptText(params.question), facts, citationCount: citations.length })
    );

    if (ollamaRes.usedOllama && ollamaRes.answer.trim()) {
      finalAnswer = ollamaRes.answer.trim();
      for (const u of ollamaRes.uncertainties) {
        if (!uncertainties.includes(u)) uncertainties.push(u);
      }
    } else {
      finalAnswer = `${facts.join('\n\n')}\n\nRecommended Next Check: Review cited complaint excerpts and evidence hashes, verify red flags in the Human Review Queue, and only then prepare draft Section 79(3)(b) notices.`;
    }
  }

  const modelName = `${config.localModelName}@${config.localModelVersion}`;
  const promptVersion = 'copilot-v2.0-readonly';

  db.prepare(`
    INSERT INTO copilot_messages (
      id, session_id, role, content_redacted, model_name, prompt_version, uncertainties_json, safety_status, created_at
    ) VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?)
  `).run(assistantMsgId, session.id, finalAnswer, modelName, promptVersion, JSON.stringify(uncertainties), safetyStatus, now);

  const insertCite = db.prepare(`
    INSERT INTO copilot_citations (id, message_id, source_type, source_id, source_label, excerpt_hash, citation_order)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const c of citations) {
    insertCite.run(crypto.randomUUID(), assistantMsgId, c.sourceType, c.sourceId, c.sourceLabel, c.excerptHash, c.citationOrder);
  }

  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'COPILOT_QUERY_ANSWERED',
    entityType: 'copilot_session',
    entityId: session.id,
    modelVersion: modelName,
    details: { messageId: assistantMsgId, safetyStatus, citationCount: citations.length, toolCount: toolLogs.length },
  });

  return {
    id: assistantMsgId,
    sessionId: session.id,
    role: 'assistant',
    content: finalAnswer,
    modelName,
    promptVersion,
    safetyStatus,
    citations,
    uncertainties,
    toolRuns: toolLogs,
    createdAt: now,
  };
}

export function flagCopilotMessage(params: {
  messageId: string;
  reason: string;
  actorUserId: string;
  actorUsername: string;
}): { ok: boolean } {
  const db = getDb();
  const msg = db.prepare('SELECT id, session_id FROM copilot_messages WHERE id = ?').get(params.messageId) as
    | { id: string; session_id: string }
    | undefined;
  if (!msg) throw new Error('Copilot message not found.');

  db.prepare('UPDATE copilot_messages SET flagged_unsupported = 1, flag_reason = ? WHERE id = ?').run(params.reason, params.messageId);
  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'COPILOT_ANSWER_FLAGGED_UNSUPPORTED',
    entityType: 'copilot_message',
    entityId: params.messageId,
    details: { sessionId: msg.session_id, reason: params.reason },
  });
  return { ok: true };
}
