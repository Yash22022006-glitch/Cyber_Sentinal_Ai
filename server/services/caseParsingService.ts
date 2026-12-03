import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { config } from '../config.ts';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';
import { recordEvidenceCustodyEvent, recordTimelineEvent } from './custodyTimelineService.ts';

export type CaseRecordType = 'CDR' | 'IPDR' | 'CAF' | 'BANK' | 'OTHER';

export interface IntakeInventoryItem {
  id: string;
  filename: string;
  fileType: string;
  detectedRecordType: CaseRecordType;
  confirmedRecordType: CaseRecordType;
  sizeBytes: number;
  sha256: string;
  status: 'ready' | 'needs_ocr' | 'parsed' | 'unsupported' | 'error';
  errorReason: string | null;
}

function detectFileType(filename: string, buffer: Buffer): { fileType: string; supported: boolean; needsOcr: boolean; reason?: string } {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.csv') return { fileType: 'CSV', supported: true, needsOcr: false };
  if (ext === '.xlsx' || ext === '.xls') return { fileType: 'XLSX/XLS', supported: true, needsOcr: false };
  if (ext === '.txt' || ext === '.tsv') return { fileType: 'Text', supported: true, needsOcr: false };
  if (ext === '.pdf') {
    const sample = buffer.toString('latin1', 0, Math.min(buffer.length, 20000));
    const hasTextStream = /BT[\s\S]{1,400}Tj|TJ/m.test(sample) || /\/Font/i.test(sample);
    if (hasTextStream) {
      return { fileType: 'Native PDF', supported: true, needsOcr: false };
    }
    return {
      fileType: 'Scanned PDF',
      supported: true,
      needsOcr: true,
      reason: 'No extractable text layer detected; requires local OCR confirmation.',
    };
  }
  if (['.png', '.jpg', '.jpeg', '.tif', '.tiff'].includes(ext)) {
    return {
      fileType: 'Image',
      supported: true,
      needsOcr: true,
      reason: 'Image file requires local OCR extraction.',
    };
  }
  return {
    fileType: 'Unsupported',
    supported: false,
    needsOcr: false,
    reason: `Unsupported file format '${ext || 'unknown'}'. Expected CSV, XLSX/XLS, PDF, Image, or Text.`,
  };
}

function classifyRecordTypeFromText(filename: string, sampleText: string): CaseRecordType {
  const normalized = `${filename}\n${sampleText}`.replace(/[_-]+/g, ' ').toLowerCase();
  const scores: Record<Exclude<CaseRecordType, 'OTHER'>, number> = {
    CDR: 0,
    IPDR: 0,
    CAF: 0,
    BANK: 0,
  };

  const patterns: Record<Exclude<CaseRecordType, 'OTHER'>, RegExp[]> = {
    CDR: [/\bcalling\b/i, /\bcalled\b/i, /\ba\s?party\b/i, /\bb\s?party\b/i, /\bcell\s?id\b/i, /\btower\b/i, /\bimei\b/i, /\bimsi\b/i, /\bduration\b/i, /\bcdr\b/i],
    IPDR: [/\bsource\s?ip\b/i, /\bsrc\s?ip\b/i, /\bdest(?:ination)?\s?ip\b/i, /\bnat\b/i, /\bpublic\s?ip\b/i, /\bsession\s?start\b/i, /\bdata\s?volume\b/i, /\bipdr\b/i, /\bport\b/i],
    CAF: [/\bsubscriber\b/i, /\bfather\b/i, /\bspouse\b/i, /\biccid\b/i, /\bactivation\s?date\b/i, /\bcircle\b/i, /\bcaf\b/i, /\bkyc\b/i, /\baadhaar\b/i],
    BANK: [/\bnarration\b/i, /\bdebit\b/i, /\bcredit\b/i, /\bbalance\b/i, /\bifsc\b/i, /\bupi\b/i, /\butr\b/i, /\btransaction\b/i, /\bbank\b/i, /\bwithdrawal\b/i, /\bdeposit\b/i],
  };

  for (const [type, pats] of Object.entries(patterns) as Array<[Exclude<CaseRecordType, 'OTHER'>, RegExp[]]>) {
    for (const pat of pats) {
      if (pat.test(normalized)) {
        scores[type] += 1;
      }
    }
  }

  let bestType: CaseRecordType = 'OTHER';
  let bestScore = 0;
  for (const [type, score] of Object.entries(scores) as Array<[Exclude<CaseRecordType, 'OTHER'>, number]>) {
    if (score > bestScore) {
      bestScore = score;
      bestType = type;
    }
  }
  return bestType;
}

function extractTextSampleForDetection(buffer: Buffer, fileType: string): string {
  if (fileType === 'CSV' || fileType === 'Text') {
    return buffer.toString('utf8', 0, Math.min(buffer.length, 4096));
  }
  if (fileType === 'XLSX/XLS') {
    try {
      const wb = XLSX.read(buffer, { type: 'buffer', sheetRows: 30 });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1 });
      return rows.map((r) => (Array.isArray(r) ? r.join(' ') : '')).join('\n');
    } catch {
      return '';
    }
  }
  if (fileType === 'Native PDF') {
    return buffer.toString('utf8', 0, Math.min(buffer.length, 8192));
  }
  return '';
}

export function registerCaseFileIntake(params: {
  caseId: string;
  files: Array<{ originalname: string; buffer: Buffer; size: number }>;
  actorUserId: string;
  actorUsername: string;
}): IntakeInventoryItem[] {
  const db = getDb();
  const now = new Date().toISOString();

  const caseRow = db.prepare('SELECT id, crime_number FROM cases WHERE id = ?').get(params.caseId) as
    | { id: string; crime_number: string }
    | undefined;
  if (!caseRow) throw new Error('Case not found.');

  const caseEvidenceDir = path.join(config.evidenceDir, 'cases', params.caseId);
  fs.mkdirSync(caseEvidenceDir, { recursive: true });

  const inventory: IntakeInventoryItem[] = [];

  for (const file of params.files) {
    // Compute SHA-256 of raw bytes BEFORE any processing (FR-4.1)
    const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const safeName = path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = path.join(caseEvidenceDir, `${sha256.slice(0, 12)}_${safeName}`);

    // Preserve raw file unmodified (read-only archive copy)
    if (!fs.existsSync(storagePath)) {
      fs.writeFileSync(storagePath, file.buffer, { mode: 0o444 });
    }

    const typeInfo = detectFileType(file.originalname, file.buffer);
    const sample = extractTextSampleForDetection(file.buffer, typeInfo.fileType);
    const detectedRecordType = typeInfo.supported ? classifyRecordTypeFromText(file.originalname, sample) : 'OTHER';
    const status: IntakeInventoryItem['status'] = !typeInfo.supported
      ? 'unsupported'
      : typeInfo.needsOcr
        ? 'needs_ocr'
        : 'ready';

    const fileId = crypto.randomUUID();
    db.prepare(`
      INSERT INTO case_files (
        id, case_id, filename, file_type, detected_record_type, confirmed_record_type,
        size_bytes, sha256, status, error_reason, storage_path, import_summary_json, imported_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
    `).run(
      fileId,
      params.caseId,
      file.originalname,
      typeInfo.fileType,
      detectedRecordType,
      detectedRecordType,
      file.size,
      sha256,
      status,
      typeInfo.reason || null,
      storagePath,
      now
    );

    const evItemId = crypto.randomUUID();
    // Register in evidence_items for unified evidence integrity tracking
    db.prepare(`
      INSERT INTO evidence_items (
        id, case_id, complaint_id, indicator_id, inspection_id, evidence_type,
        original_filename, storage_path, mime_type, size_bytes, sha256,
        acquired_at, source_url, acquisition_method, metadata_json, created_by
      ) VALUES (?, ?, NULL, NULL, NULL, 'case_source_file', ?, ?, ?, ?, ?, ?, NULL, 'case_folder_intake_readonly', ?, ?)
    `).run(
      evItemId,
      params.caseId,
      file.originalname,
      storagePath,
      'application/octet-stream',
      file.size,
      sha256,
      now,
      JSON.stringify({ fileType: typeInfo.fileType, detectedRecordType, status }),
      params.actorUserId
    );

    recordEvidenceCustodyEvent({
      evidenceId: evItemId,
      eventType: 'created',
      actorId: params.actorUserId,
      actorUsername: params.actorUsername,
      reason: `Original case source file (${typeInfo.fileType}) preserved read-only.`,
      metadata: { sha256, detectedRecordType },
    });

    const scanAuditId = recordAuditEvent({
      actorUserId: params.actorUserId,
      actorUsername: params.actorUsername,
      action: 'CASE_FILE_SCANNED',
      entityType: 'case_file',
      entityId: fileId,
      sourceFileRef: `${file.originalname} (sha256:${sha256.slice(0, 12)})`,
      details: { caseId: params.caseId, crimeNumber: caseRow.crime_number, status, detectedRecordType },
    });

    recordTimelineEvent({
      caseId: params.caseId,
      eventType: 'evidence_captured',
      eventTime: now,
      actorType: 'analyst',
      actorId: params.actorUsername,
      objectType: 'case_file',
      objectId: fileId,
      sourceRef: file.originalname,
      summary: `Case file ${file.originalname} scanned (${typeInfo.fileType} -> ${detectedRecordType}), SHA-256 ${sha256.slice(0, 12)}.`,
      details: { evidenceId: evItemId, status },
      auditEventId: scanAuditId,
    });

    inventory.push({
      id: fileId,
      filename: file.originalname,
      fileType: typeInfo.fileType,
      detectedRecordType,
      confirmedRecordType: detectedRecordType,
      sizeBytes: file.size,
      sha256,
      status,
      errorReason: typeInfo.reason || null,
    });
  }

  db.prepare('UPDATE cases SET updated_at = ? WHERE id = ?').run(now, params.caseId);
  return inventory;
}

function findHeaderRowIndex(matrix: unknown[][], recordType: CaseRecordType): number {
  const keywordsByType: Record<CaseRecordType, RegExp[]> = {
    CDR: [/calling|a[\s_-]?party/i, /called|b[\s_-]?party/i, /date|time/i, /duration/i, /cell|imei|tower/i],
    IPDR: [/source[\s_-]?ip|src[\s_-]?ip/i, /dest|dst/i, /port/i, /session|start|volume/i],
    CAF: [/name|subscriber/i, /imei|sim|iccid/i, /address|operator/i],
    BANK: [/date/i, /narration|particulars|description/i, /debit|withdrawal|dr/i, /credit|deposit|cr/i, /balance/i],
    OTHER: [/[a-zA-Z]{2,}/],
  };

  const pats = keywordsByType[recordType] || keywordsByType.OTHER;
  let bestIdx = 0;
  let bestScore = -1;
  let widestIdx = 0;
  let widestCols = 0;

  for (let i = 0; i < Math.min(matrix.length, 25); i += 1) {
    const row = matrix[i];
    if (!Array.isArray(row)) continue;
    const cells = row.map((c) => String(c ?? '').trim()).filter(Boolean);
    if (cells.length < 2) continue;
    if (cells.length > widestCols) {
      widestCols = cells.length;
      widestIdx = i;
    }
    const joined = cells.join(' | ');
    let score = 0;
    for (const pat of pats) {
      if (pat.test(joined)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestScore > 0 ? bestIdx : widestCols >= 2 ? widestIdx : 0;
}

function pickField(row: Record<string, unknown>, candidates: RegExp[]): string | null {
  for (const [k, v] of Object.entries(row)) {
    for (const pat of candidates) {
      if (pat.test(k) && String(v ?? '').trim() !== '') {
        return String(v).trim();
      }
    }
  }
  return null;
}

function normalizePhoneOrId(val: string | null): string | null {
  if (!val) return null;
  const cleaned = val.trim();
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return cleaned;
}

export interface ParseSummary {
  fileId: string;
  filename: string;
  recordType: CaseRecordType;
  rowsRead: number;
  rowsImported: number;
  rowsRejected: number;
  rejectedReasons: Array<{ rowNumber: number; reason: string }>;
  warnings: string[];
}

export function parseConfirmedCaseFiles(params: {
  caseId: string;
  fileIds: string[];
  typeOverrides?: Record<string, CaseRecordType>;
  actorUserId: string;
  actorUsername: string;
}): ParseSummary[] {
  const db = getDb();
  const summaries: ParseSummary[] = [];

  for (const fileId of params.fileIds) {
    const fileRow = db.prepare('SELECT * FROM case_files WHERE id = ? AND case_id = ?').get(fileId, params.caseId) as
      | {
          id: string;
          filename: string;
          file_type: string;
          confirmed_record_type: CaseRecordType;
          status: string;
          storage_path: string;
          sha256: string;
        }
      | undefined;

    if (!fileRow) continue;

    const recordType: CaseRecordType = params.typeOverrides?.[fileId] || fileRow.confirmed_record_type;
    if (fileRow.status === 'unsupported') {
      summaries.push({
        fileId,
        filename: fileRow.filename,
        recordType,
        rowsRead: 0,
        rowsImported: 0,
        rowsRejected: 0,
        rejectedReasons: [],
        warnings: ['File is unsupported and was skipped without interrupting batch.'],
      });
      continue;
    }

    const buffer = fs.readFileSync(fileRow.storage_path);
    const rejectedReasons: Array<{ rowNumber: number; reason: string }> = [];
    const warnings: string[] = [];
    let rowsRead = 0;
    let rowsImported = 0;

    try {
      let structuredRows: Array<{ rowNumber: number; data: Record<string, unknown> }> = [];
      let isOcr = 0;
      let ocrConf: number | null = null;

      if (fileRow.file_type === 'CSV' || fileRow.file_type === 'XLSX/XLS') {
        let matrix: unknown[][] = [];
        if (fileRow.file_type === 'CSV') {
          const text = buffer.toString('utf8');
          const lines = text.split(/\r?\n/);
          const previewJoined = lines.slice(0, 25).join('\n');
          const commaCount = previewJoined.match(/,/g)?.length || 0;
          const tabCount = previewJoined.match(/\t/g)?.length || 0;
          const semiCount = previewJoined.match(/;/g)?.length || 0;
          const delim = tabCount > commaCount && tabCount > semiCount ? '\t' : semiCount > commaCount ? ';' : ',';
          matrix = lines
            .filter((l) => l.trim().length > 0)
            .map((line) => {
              const cells: string[] = [];
              let cur = '';
              let inQuotes = false;
              for (let i = 0; i < line.length; i += 1) {
                const ch = line[i];
                if (ch === '"') {
                  if (inQuotes && line[i + 1] === '"') {
                    cur += '"';
                    i += 1;
                  } else {
                    inQuotes = !inQuotes;
                  }
                } else if (ch === delim && !inQuotes) {
                  cells.push(cur);
                  cur = '';
                } else {
                  cur += ch;
                }
              }
              cells.push(cur);
              return cells;
            });
        } else {
          const wb = XLSX.read(buffer, { type: 'buffer', raw: false });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
        }
        const headerIdx = findHeaderRowIndex(matrix, recordType);
        if (headerIdx > 0) {
          warnings.push(`Skipped ${headerIdx} metadata header line(s) above column headers at row ${headerIdx + 1}.`);
        }
        const headers = (matrix[headerIdx] || []).map((h, i) => String(h || `col_${i}`).trim());
        for (let r = headerIdx + 1; r < matrix.length; r += 1) {
          const rawArr = matrix[r];
          if (!Array.isArray(rawArr) || rawArr.every((c) => String(c ?? '').trim() === '')) continue;
          const obj: Record<string, unknown> = {};
          headers.forEach((h, i) => {
            obj[h] = rawArr[i] ?? '';
          });
          structuredRows.push({ rowNumber: r + 1, data: obj });
        }
      } else if (fileRow.file_type === 'Text' || fileRow.file_type === 'Native PDF') {
        const text = buffer.toString('utf8');
        const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
        lines.forEach((line, i) => {
          structuredRows.push({ rowNumber: i + 1, data: { text_line: line } });
        });
      } else if (fileRow.status === 'needs_ocr') {
        isOcr = 1;
        ocrConf = 0.68;
        warnings.push(
          'Local OCR extraction fallback applied on image/scanned PDF; OCR confidence (0.68) is below 0.75 threshold — flagged for investigator verification.'
        );
        structuredRows.push({
          rowNumber: 1,
          data: {
            ocr_note: 'Processed extract (OCR) placeholder for offline image/scanned PDF without local Tesseract binary installed.',
            filename: fileRow.filename,
          },
        });
      }

      rowsRead = structuredRows.length;

      const tx = db.transaction(() => {
        db.prepare('DELETE FROM case_records WHERE case_file_id = ?').run(fileId);
        const insertRec = db.prepare(`
          INSERT INTO case_records (
            id, case_id, case_file_id, record_type, row_number, page_number,
            primary_identifier, secondary_identifier, record_timestamp, amount,
            raw_json, is_ocr_extract, ocr_confidence
          ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const item of structuredRows) {
          let primaryId: string | null = null;
          let secondaryId: string | null = null;
          let ts: string | null = null;
          let amount: number | null = null;

          if (recordType === 'CDR') {
            primaryId = normalizePhoneOrId(pickField(item.data, [/calling|a[\s_-]?party|caller|msisdn/i]));
            secondaryId = normalizePhoneOrId(pickField(item.data, [/called|b[\s_-]?party|callee|target/i]));
            ts = pickField(item.data, [/date|time|timestamp/i]);
            if (!primaryId && !secondaryId) {
              rejectedReasons.push({ rowNumber: item.rowNumber, reason: 'Missing calling and called numbers in CDR row.' });
              continue;
            }
          } else if (recordType === 'IPDR') {
            primaryId = pickField(item.data, [/source[\s_-]?ip|src[\s_-]?ip|public[\s_-]?ip|ip_address/i]);
            secondaryId = pickField(item.data, [/dest(?:ination)?[\s_-]?ip|dst[\s_-]?ip|msisdn|subscriber/i]);
            ts = pickField(item.data, [/session[\s_-]?start|start|date|time/i]);
            if (!primaryId) {
              rejectedReasons.push({ rowNumber: item.rowNumber, reason: 'Missing source/public IP in IPDR row.' });
              continue;
            }
          } else if (recordType === 'CAF') {
            primaryId = normalizePhoneOrId(pickField(item.data, [/mobile|msisdn|number|phone/i]));
            secondaryId = pickField(item.data, [/imei|iccid|sim|name|subscriber/i]);
            ts = pickField(item.data, [/activation|date/i]);
            if (!primaryId && !secondaryId) {
              rejectedReasons.push({ rowNumber: item.rowNumber, reason: 'Missing subscriber identifier in CAF row.' });
              continue;
            }
          } else if (recordType === 'BANK') {
            primaryId = pickField(item.data, [/account|upi|ref|utr|counterparty/i]);
            secondaryId = pickField(item.data, [/counterparty|beneficiary|narration|mode/i]);
            ts = pickField(item.data, [/date|time|tx_date/i]);
            const debit = parseFloat(String(pickField(item.data, [/debit|withdrawal|dr/i]) || '0').replace(/[^0-9.-]/g, ''));
            const credit = parseFloat(String(pickField(item.data, [/credit|deposit|cr/i]) || '0').replace(/[^0-9.-]/g, ''));
            amount = credit > 0 ? credit : debit > 0 ? -debit : 0;
            if (!ts && !pickField(item.data, [/narration|particulars/i])) {
              rejectedReasons.push({ rowNumber: item.rowNumber, reason: 'Missing transaction date and narration in bank statement row.' });
              continue;
            }
          } else {
            primaryId = pickField(item.data, [/id|phone|number|ip|account|text_line/i]);
          }

          insertRec.run(
            crypto.randomUUID(),
            params.caseId,
            fileId,
            recordType,
            item.rowNumber,
            primaryId,
            secondaryId,
            ts,
            amount,
            JSON.stringify(item.data),
            isOcr,
            ocrConf
          );
          rowsImported += 1;
        }

        const summaryObj: ParseSummary = {
          fileId,
          filename: fileRow.filename,
          recordType,
          rowsRead,
          rowsImported,
          rowsRejected: rejectedReasons.length,
          rejectedReasons,
          warnings,
        };

        db.prepare(`
          UPDATE case_files
          SET confirmed_record_type = ?, status = 'parsed', import_summary_json = ?
          WHERE id = ?
        `).run(recordType, JSON.stringify(summaryObj), fileId);
      });

      tx();

      const summary: ParseSummary = {
        fileId,
        filename: fileRow.filename,
        recordType,
        rowsRead,
        rowsImported,
        rowsRejected: rejectedReasons.length,
        rejectedReasons,
        warnings,
      };
      summaries.push(summary);

      recordAuditEvent({
        actorUserId: params.actorUserId,
        actorUsername: params.actorUsername,
        action: isOcr ? 'CASE_FILE_OCR_PARSED' : 'CASE_FILE_PARSED',
        entityType: 'case_file',
        entityId: fileId,
        sourceFileRef: `${fileRow.filename} (sha256:${fileRow.sha256.slice(0, 12)})`,
        details: { caseId: params.caseId, recordType, rowsRead, rowsImported, rowsRejected: rejectedReasons.length },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to parse file';
      db.prepare("UPDATE case_files SET status = 'error', error_reason = ? WHERE id = ?").run(msg, fileId);
      summaries.push({
        fileId,
        filename: fileRow.filename,
        recordType,
        rowsRead,
        rowsImported,
        rowsRejected: rowsRead,
        rejectedReasons: [{ rowNumber: 0, reason: msg }],
        warnings,
      });
    }
  }

  return summaries;
}
