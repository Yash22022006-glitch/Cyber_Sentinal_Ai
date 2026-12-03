import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import PDFDocument from 'pdfkit';
import * as XLSX from 'xlsx';
import { config } from '../config.ts';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';
import { recordTimelineEvent } from './custodyTimelineService.ts';

function renderTemplate(template: string, fields: Record<string, string>): { rendered: string; missingFields: string[] } {
  const missing: string[] = [];
  const rendered = template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_match, key: string) => {
    const val = (fields[key] || '').trim();
    if (!val) {
      missing.push(key);
      return '';
    }
    return val;
  });
  return { rendered, missingFields: Array.from(new Set(missing)) };
}

async function writePdfBuffer(title: string, bodyText: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(15).font('Helvetica-Bold').text(title, { align: 'left' });
    doc.moveDown(0.8);
    doc.fontSize(10.5).font('Helvetica').text(bodyText, { align: 'left', lineGap: 4 });
    doc.end();
  });
}

async function writeDocxBuffer(title: string, bodyText: string): Promise<Buffer> {
  const lines = bodyText.split('\n');
  const paragraphs = [
    new Paragraph({
      children: [new TextRun({ text: title, bold: true, size: 28 })],
      spacing: { after: 240 },
    }),
    ...lines.map(
      (line) =>
        new Paragraph({
          children: [new TextRun({ text: line, size: 22 })],
          spacing: { after: 100 },
        })
    ),
  ];

  const doc = new Document({
    sections: [{ children: paragraphs }],
  });
  return Packer.toBuffer(doc);
}

export async function generateInvestigationDocument(params: {
  documentType: 'investigation_report' | 'section_79_notice' | 'telecom_letter' | 'bank_letter' | 'email_draft';
  format: 'pdf' | 'docx' | 'txt';
  templateId?: string;
  caseId?: string | null;
  indicatorId?: string | null;
  fields: Record<string, string>;
  actorUserId: string;
  actorUsername: string;
}): Promise<Record<string, unknown>> {
  const db = getDb();
  const now = new Date().toISOString();

  let caseRow: { id: string; crime_number: string; station: string; district: string; description: string } | undefined;
  if (params.caseId) {
    caseRow = db.prepare('SELECT * FROM cases WHERE id = ?').get(params.caseId) as typeof caseRow;
  }

  let indicatorRow: { id: string; normalized_value: string; indicator_type: string } | undefined;
  let reviewRow: { decision: string; final_category: string; remarks: string; reviewer_name: string } | undefined;
  if (params.indicatorId) {
    indicatorRow = db.prepare('SELECT id, normalized_value, indicator_type FROM indicators WHERE id = ?').get(params.indicatorId) as typeof indicatorRow;
    reviewRow = db
      .prepare('SELECT decision, final_category, remarks, reviewer_name FROM human_reviews WHERE indicator_id = ? ORDER BY reviewed_at DESC LIMIT 1')
      .get(params.indicatorId) as typeof reviewRow;
  }

  if (params.documentType === 'section_79_notice' && (!reviewRow || reviewRow.decision === 'reject')) {
    throw new Error('Section 79(3)(b) draft notices require a human-verified classification before generation.');
  }

  const tpl = params.templateId
    ? (db.prepare('SELECT * FROM document_templates WHERE id = ?').get(params.templateId) as
        | { id: string; name: string; body_template: string; version: string }
        | undefined)
    : (db.prepare('SELECT * FROM document_templates WHERE doc_type = ? ORDER BY created_at DESC LIMIT 1').get(params.documentType) as
        | { id: string; name: string; body_template: string; version: string }
        | undefined);

  const mergedFields: Record<string, string> = {
    case_number: caseRow?.crime_number || params.fields.case_number || '',
    station: caseRow?.station || params.fields.station || '',
    district: caseRow?.district || params.fields.district || '',
    case_description: caseRow?.description || params.fields.case_description || '',
    date: now.slice(0, 10),
    officer_name: params.fields.officer_name || params.actorUsername,
    indicator_value: indicatorRow?.normalized_value || params.fields.indicator_value || '',
    verified_category: reviewRow?.final_category || params.fields.verified_category || '',
    remarks: reviewRow?.remarks || params.fields.remarks || '',
    ...params.fields,
  };

  let bodyText = '';
  let templateVersion = tpl?.version || '1.0';
  let title = '';

  if (params.documentType === 'investigation_report') {
    const sourceFiles = params.caseId
      ? (db.prepare('SELECT filename, sha256 FROM case_files WHERE case_id = ?').all(params.caseId) as Array<{
          filename: string;
          sha256: string;
        }>)
      : (db.prepare('SELECT original_filename as filename, sha256 FROM evidence_items WHERE indicator_id = ?').all(params.indicatorId || '') as Array<{
          filename: string;
          sha256: string;
        }>);

    const fileLines =
      sourceFiles.length > 0
        ? sourceFiles.map((f) => `- ${f.filename} | SHA-256: ${f.sha256}`).join('\n')
        : '- No external source files attached yet';

    title = `Investigation Report — ${mergedFields.case_number || mergedFields.indicator_value || 'Record'}`;
    bodyText = [
      `CYBERSENTINEL AI — INVESTIGATION REPORT`,
      `Case / Reference: ${mergedFields.case_number || 'N/A'}`,
      `Indicator: ${mergedFields.indicator_value || 'N/A'}`,
      `Verified Classification: ${mergedFields.verified_category || 'Pending Human Verification'}`,
      `Generated By: ${params.actorUsername}`,
      `Generated At (UTC): ${now}`,
      ``,
      `Source Files & Integrity Hashes:`,
      fileLines,
      ``,
      `Summary & Remarks:`,
      mergedFields.remarks || 'Compiled from locally verified records.',
      ``,
      `This document is a processed extract. Original files are preserved unaltered.`,
    ].join('\n');
  } else {
    const rawTemplate =
      tpl?.body_template ||
      `Case Number: {{case_number}}\nRecipient: {{recipient_entity}}\nOfficer: {{officer_name}}\nDate: {{date}}\nDetails: {{remarks}}`;

    const rendered = renderTemplate(rawTemplate, mergedFields);
    if (rendered.missingFields.length > 0) {
      throw new Error(`MISSING_MANDATORY_FIELDS:${rendered.missingFields.join(',')}`);
    }
    bodyText = rendered.rendered;

    if (params.documentType === 'section_79_notice') {
      title = `DRAFT Section 79(3)(b) Notice — ${mergedFields.indicator_value || mergedFields.case_number}`;
      if (!bodyText.includes('DRAFT — REQUIRES AUTHORISED LEGAL/OFFICER REVIEW')) {
        bodyText = `DRAFT — REQUIRES AUTHORISED LEGAL/OFFICER REVIEW\n\n${bodyText}`;
      }
    } else if (params.documentType === 'email_draft') {
      title = `Email Draft — ${mergedFields.case_number || mergedFields.recipient_entity}`;
      // FR-4.3: Letters and email drafts include case number, user, timestamp, NO source hashes or extract disclaimer
      bodyText = `${bodyText}\n\n[Case: ${mergedFields.case_number} | Drafted By: ${params.actorUsername} | Timestamp: ${now}]`;
    } else {
      title = `${tpl?.name || params.documentType} — ${mergedFields.case_number}`;
      bodyText = `${bodyText}\n\n[Case: ${mergedFields.case_number} | Generated By: ${params.actorUsername} | Timestamp: ${now}]`;
    }
  }

  // Version increment without overwriting previous versions (FR-4.4)
  const existingCount = (
    db
      .prepare('SELECT COUNT(*) as c FROM generated_documents WHERE document_type = ? AND COALESCE(case_id, \'\') = ? AND COALESCE(indicator_id, \'\') = ?')
      .get(params.documentType, params.caseId || '', params.indicatorId || '') as { c: number }
  ).c;
  const version = existingCount + 1;

  const actualFormat = params.documentType === 'email_draft' ? 'txt' : params.format;
  let buffer: Buffer;
  let mimeType: string;

  if (actualFormat === 'pdf') {
    buffer = await writePdfBuffer(title, bodyText);
    mimeType = 'application/pdf';
  } else if (actualFormat === 'docx') {
    buffer = await writeDocxBuffer(title, bodyText);
    mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  } else {
    buffer = Buffer.from(bodyText, 'utf8');
    mimeType = 'text/plain; charset=utf-8';
  }

  const docId = crypto.randomUUID();
  const outFolder = path.join(config.outputsDir, params.caseId || 'general');
  fs.mkdirSync(outFolder, { recursive: true });
  const filename = `${params.documentType}_v${version}_${docId.slice(0, 8)}.${actualFormat}`;
  const storagePath = path.join(outFolder, filename);
  fs.writeFileSync(storagePath, buffer);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  const modelVersion = `${config.localModelName}@${config.localModelVersion}`;
  db.prepare(`
    INSERT INTO generated_documents (
      id, case_id, complaint_id, indicator_id, document_type, title, version,
      template_version, storage_path, mime_type, sha256, model_version,
      generated_by, generated_at, review_status
    ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    docId,
    params.caseId || null,
    params.indicatorId || null,
    params.documentType,
    title,
    version,
    templateVersion,
    storagePath,
    mimeType,
    sha256,
    modelVersion,
    params.actorUsername,
    now,
    params.documentType === 'section_79_notice' ? 'DRAFT_REQUIRES_REVIEW' : 'GENERATED'
  );

  const auditId = recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'DOCUMENT_GENERATED',
    entityType: 'generated_document',
    entityId: docId,
    modelVersion,
    details: { documentType: params.documentType, format: actualFormat, version, sha256 },
  });

  recordTimelineEvent({
    caseId: params.caseId || null,
    indicatorId: params.indicatorId || null,
    eventType: 'report_generated',
    eventTime: now,
    actorType: 'analyst',
    actorId: params.actorUsername,
    objectType: 'generated_document',
    objectId: docId,
    sourceRef: title,
    summary: `Generated ${params.documentType} (${actualFormat.toUpperCase()} v${version}); SHA-256 ${sha256.slice(0, 12)}.`,
    details: { documentType: params.documentType, format: actualFormat, version },
    auditEventId: auditId,
  });

  return {
    id: docId,
    title,
    documentType: params.documentType,
    format: actualFormat,
    version,
    templateVersion,
    mimeType,
    sha256,
    generatedBy: params.actorUsername,
    generatedAt: now,
    reviewStatus: params.documentType === 'section_79_notice' ? 'DRAFT_REQUIRES_REVIEW' : 'GENERATED',
    previewText: bodyText,
  };
}

export function buildConsolidatedExport(format: 'csv' | 'xlsx'): { buffer: Buffer; mimeType: string; filename: string } {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT
        i.id as indicator_id,
        i.indicator_type,
        i.original_value,
        i.normalized_value,
        i.intel_status,
        i.last_seen_at,
        GROUP_CONCAT(DISTINCT c.complaint_id_external) as complaint_ids
      FROM indicators i
      LEFT JOIN complaint_indicators ci ON ci.indicator_id = i.id
      LEFT JOIN complaints c ON c.id = ci.complaint_id
      GROUP BY i.id
      ORDER BY i.last_seen_at DESC
    `)
    .all() as Array<Record<string, unknown>>;

  const records = rows.map((row) => {
    const indId = String(row.indicator_id);
    const insp = db
      .prepare('SELECT requested_url, final_url, status FROM website_inspections WHERE indicator_id = ? ORDER BY inspected_at DESC LIMIT 1')
      .get(indId) as { requested_url: string; final_url: string | null; status: string } | undefined;
    const dom = db
      .prepare('SELECT rdap_json, ip_addresses_json FROM domain_observations WHERE indicator_id = ? ORDER BY observed_at DESC LIMIT 1')
      .get(indId) as { rdap_json: string | null; ip_addresses_json: string | null } | undefined;
    const match = db
      .prepare('SELECT match_status, source_reference FROM intelligence_matches WHERE indicator_id = ? ORDER BY observed_at DESC LIMIT 1')
      .get(indId) as { match_status: string; source_reference: string } | undefined;
    const pay = db
      .prepare('SELECT payment_mode, gateway_name FROM payment_observations WHERE indicator_id = ?')
      .all(indId) as Array<{ payment_mode: string; gateway_name: string | null }>;
    const webRisk = db
      .prepare("SELECT red_flag_count, normalized_score, risk_level FROM risk_assessments WHERE indicator_id = ? AND assessment_type = 'website' ORDER BY assessed_at DESC LIMIT 1")
      .get(indId) as { red_flag_count: number; normalized_score: number; risk_level: string } | undefined;
    const payRisk = db
      .prepare("SELECT red_flag_count, normalized_score FROM risk_assessments WHERE indicator_id = ? AND assessment_type = 'payment' ORDER BY assessed_at DESC LIMIT 1")
      .get(indId) as { red_flag_count: number; normalized_score: number } | undefined;
    const ai = db
      .prepare('SELECT category, confidence FROM ai_classifications WHERE indicator_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(indId) as { category: string; confidence: number } | undefined;
    const rev = db
      .prepare('SELECT decision, final_category, remarks FROM human_reviews WHERE indicator_id = ? ORDER BY reviewed_at DESC LIMIT 1')
      .get(indId) as { decision: string; final_category: string; remarks: string } | undefined;
    const evCount = (db.prepare('SELECT COUNT(*) as c FROM evidence_items WHERE indicator_id = ?').get(indId) as { c: number }).c;

    const rdapObj = dom?.rdap_json ? JSON.parse(dom.rdap_json) : null;
    const ips: string[] = dom?.ip_addresses_json ? JSON.parse(dom.ip_addresses_json) : [];

    return {
      complaint_id: row.complaint_ids || 'N/A',
      requested_url: insp?.requested_url || (row.indicator_type === 'url' ? row.original_value : 'N/A'),
      final_url: insp?.final_url || 'N/A',
      domain: row.indicator_type === 'domain' ? row.normalized_value : 'N/A',
      website_type: row.indicator_type,
      fraud_type: rev?.final_category || ai?.category || 'Unclassified',
      blacklist_status_source: match ? `${match.match_status} (${match.source_reference})` : 'Unknown / Not Checked',
      domain_age_days: rdapObj?.data?.domainAgeDays ?? 'Unavailable',
      hosting_ip: ips.join(', ') || 'Unavailable',
      payment_mode_gateway: pay.map((p) => (p.gateway_name ? `${p.payment_mode}:${p.gateway_name}` : p.payment_mode)).join('; ') || 'None observed',
      anonymous_transfer_indicator: pay.some((p) => p.payment_mode.includes('Crypto') || p.payment_mode.includes('Gift Card')) ? 'Yes' : 'No',
      suspicious_payment_indicator: (payRisk?.red_flag_count || 0) > 0 ? 'Yes' : 'No / Not Assessed',
      payment_red_flags: payRisk?.red_flag_count ?? 0,
      website_red_flags: webRisk?.red_flag_count ?? 0,
      red_flag_percentage: webRisk?.normalized_score ?? 0,
      risk_level: webRisk?.risk_level || 'Unassessed',
      ai_confidence: ai ? `${Math.round(ai.confidence * 100)}%` : 'N/A',
      evidence_availability: evCount > 0 ? `${evCount} item(s) SHA-256 preserved` : 'None',
      human_verification_status: rev ? rev.decision : 'Pending Review',
      reviewer_remarks: rev?.remarks || '',
      recommended_next_step: rev ? 'Proceed per verified decision' : 'Complete human review',
      timestamp: row.last_seen_at,
    };
  });

  const ws = XLSX.utils.json_to_sheet(records);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Consolidated_Investigations');

  if (format === 'csv') {
    const csv = XLSX.utils.sheet_to_csv(ws);
    return {
      buffer: Buffer.from(csv, 'utf8'),
      mimeType: 'text/csv; charset=utf-8',
      filename: `cybersentinel_investigations_${new Date().toISOString().slice(0, 10)}.csv`,
    };
  }
  const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  return {
    buffer: xlsxBuf,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    filename: `cybersentinel_investigations_${new Date().toISOString().slice(0, 10)}.xlsx`,
  };
}

export function exportAnonymisedCaseDataset(caseId: string, actorUserId: string, actorUsername: string): Record<string, unknown> {
  const db = getDb();
  const caseRow = db.prepare('SELECT * FROM cases WHERE id = ?').get(caseId) as Record<string, unknown> | undefined;
  if (!caseRow) throw new Error('Case not found.');

  const records = db.prepare('SELECT record_type, row_number, record_timestamp, amount, raw_json FROM case_records WHERE case_id = ?').all(caseId) as Array<{
    record_type: string;
    row_number: number;
    record_timestamp: string | null;
    amount: number | null;
    raw_json: string;
  }>;

  const redactString = (s: string) =>
    s
      .replace(/(?:\+91[\s-]?)?[6-9]\d{9}/g, '[REDACTED_PHONE]')
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\b/g, '[REDACTED_ID]')
      .replace(/\b\d{9,18}\b/g, '[REDACTED_ACCOUNT]')
      .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[REDACTED_IP]');

  const anonymisedRecords = records.map((r) => ({
    record_type: r.record_type,
    row_number: r.row_number,
    record_timestamp: r.record_timestamp,
    amount: r.amount,
    redacted_payload: JSON.parse(redactString(r.raw_json)),
  }));

  recordAuditEvent({
    actorUserId,
    actorUsername,
    action: 'ADMIN_ANONYMISED_EXPORT',
    entityType: 'case',
    entityId: caseId,
    details: { recordCount: anonymisedRecords.length },
  });

  return {
    exportNotice: 'ANONYMISED FOR MODEL IMPROVEMENT — PERSONAL & IDENTIFYING DETAILS REDACTED',
    exportedAt: new Date().toISOString(),
    exportedBy: actorUsername,
    caseMetadata: {
      district: caseRow.district,
      incidentDate: caseRow.incident_date,
      status: caseRow.status,
    },
    records: anonymisedRecords,
  };
}
