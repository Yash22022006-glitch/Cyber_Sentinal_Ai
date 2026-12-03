import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { config } from '../config.ts';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';
import { correlateIndicator } from './correlationService.ts';
import { recordEvidenceCustodyEvent, recordTimelineEvent } from './custodyTimelineService.ts';
import { extractIndicatorsFromText } from './extractionService.ts';

export interface ColumnMapping {
  complaintId: string;
  complaintDate?: string;
  crimeAdditionalInfo: string;
  suspectDetails?: string;
  locationDistrict?: string;
}

export interface SpreadsheetPreview {
  filename: string;
  fileSha256: string;
  totalRows: number;
  columns: string[];
  sampleRows: Array<Record<string, string>>;
  suggestedMapping: Partial<ColumnMapping>;
}

function guessColumn(columns: string[], patterns: RegExp[]): string | undefined {
  for (const pat of patterns) {
    const found = columns.find((col) => pat.test(col.trim()));
    if (found) return found;
  }
  return undefined;
}

export function parseSpreadsheetPreview(buffer: Buffer, filename: string): SpreadsheetPreview {
  const fileSha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const workbook = XLSX.read(buffer, { type: 'buffer', raw: false });
  const firstSheet = workbook.SheetNames[0];
  if (!firstSheet) {
    throw new Error('Spreadsheet contains no sheets.');
  }
  const sheet = workbook.Sheets[firstSheet];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
  const sampleRows = rows.slice(0, 10).map((r) => {
    const out: Record<string, string> = {};
    for (const k of columns) out[k] = String(r[k] ?? '');
    return out;
  });

  const suggestedMapping: Partial<ColumnMapping> = {
    complaintId: guessColumn(columns, [/complaint[_\s-]*id/i, /acknowledg/i, /ack[_\s-]*no/i, /crime[_\s-]*no/i, /^id$/i]),
    complaintDate: guessColumn(columns, [/date/i, /reported/i, /incident/i, /created/i]),
    crimeAdditionalInfo: guessColumn(columns, [/additional/i, /narrative/i, /description/i, /details/i, /remarks/i, /complaint/i]),
    suspectDetails: guessColumn(columns, [/suspect/i, /accused/i, /fraudster/i, /scammer/i, /url/i]),
    locationDistrict: guessColumn(columns, [/district/i, /location/i, /city/i, /region/i]),
  };

  return {
    filename,
    fileSha256,
    totalRows: rows.length,
    columns,
    sampleRows,
    suggestedMapping,
  };
}

export interface IngestionErrorRow {
  rowNumber: number;
  reason: string;
}

export interface IngestionResult {
  importId: string;
  filename: string;
  fileSha256: string;
  totalRows: number;
  successfulRows: number;
  failedRows: number;
  duplicateRows: number;
  indicatorsExtracted: number;
  errors: IngestionErrorRow[];
}

export function ingestNcrpSpreadsheet(params: {
  buffer: Buffer;
  filename: string;
  mapping: ColumnMapping;
  actorUserId: string;
  actorUsername: string;
  caseId?: string | null;
  isSynthetic?: boolean;
}): IngestionResult {
  const db = getDb();
  const now = new Date().toISOString();
  const fileSha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');

  const workbook = XLSX.read(params.buffer, { type: 'buffer', raw: false });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  const importId = crypto.randomUUID();
  const errors: IngestionErrorRow[] = [];
  let successfulRows = 0;
  let duplicateRows = 0;
  const touchedIndicatorIds = new Set<string>();

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO complaint_imports (
        id, original_filename, file_sha256, imported_by, imported_at,
        total_rows, successful_rows, failed_rows, status, column_mapping_json, error_summary_json
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 'processing', ?, '[]')
    `).run(importId, params.filename, fileSha256, params.actorUserId, now, rows.length, JSON.stringify(params.mapping));

    const insertComplaint = db.prepare(`
      INSERT INTO complaints (
        id, complaint_id_external, import_id, case_id, source_row_number, complaint_date,
        crime_additional_information, suspect_details, source_record_json, processing_status, is_synthetic,
        location_admin_code, location_text, location_provenance, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'processed', ?, ?, ?, 'complaint_record', ?)
    `);

    const findExistingComplaint = db.prepare('SELECT id FROM complaints WHERE complaint_id_external = ?');
    const findIndicator = db.prepare('SELECT id FROM indicators WHERE indicator_type = ? AND normalized_value = ?');
    const insertIndicator = db.prepare(`
      INSERT INTO indicators (
        id, indicator_type, original_value, normalized_value, canonical_value,
        validation_status, extraction_method, confidence, intel_status, is_synthetic,
        first_seen_at, last_seen_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'New', ?, ?, ?, ?)
    `);
    const insertComplaintIndicator = db.prepare(`
      INSERT INTO complaint_indicators (
        id, complaint_id, indicator_id, source_field, source_excerpt,
        start_offset, end_offset, extraction_method, confidence
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    rows.forEach((rawRow, idx) => {
      const rowNum = idx + 2; // 1-indexed header + row
      const extId = String(rawRow[params.mapping.complaintId] ?? '').trim();
      const narrative = String(rawRow[params.mapping.crimeAdditionalInfo] ?? '').trim();
      const suspect = params.mapping.suspectDetails ? String(rawRow[params.mapping.suspectDetails] ?? '').trim() : '';
      const cDate = params.mapping.complaintDate ? String(rawRow[params.mapping.complaintDate] ?? '').trim() : '';
      const locRaw = params.mapping.locationDistrict ? String(rawRow[params.mapping.locationDistrict] ?? '').trim() : '';
      const locCode = locRaw ? locRaw.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 32) : null;

      if (!extId) {
        errors.push({ rowNumber: rowNum, reason: `Missing required Complaint ID in column '${params.mapping.complaintId}'.` });
        return;
      }
      if (!narrative && !suspect) {
        errors.push({ rowNumber: rowNum, reason: `Empty Crime Additional Information and Suspect Details for ${extId}.` });
        return;
      }

      const dup = findExistingComplaint.get(extId) as { id: string } | undefined;
      if (dup) {
        duplicateRows += 1;
        errors.push({ rowNumber: rowNum, reason: `Duplicate Complaint ID '${extId}' already imported.` });
        return;
      }

      const complaintId = crypto.randomUUID();
      insertComplaint.run(
        complaintId,
        extId,
        importId,
        params.caseId || null,
        rowNum,
        cDate || null,
        narrative,
        suspect || null,
        JSON.stringify(rawRow),
        params.isSynthetic ? 1 : 0,
        locCode,
        locRaw || null,
        now
      );
      successfulRows += 1;

      const candidates = [
        ...extractIndicatorsFromText(narrative, params.mapping.crimeAdditionalInfo),
        ...(suspect && params.mapping.suspectDetails
          ? extractIndicatorsFromText(suspect, params.mapping.suspectDetails)
          : []),
      ];

      for (const cand of candidates) {
        let indRow = findIndicator.get(cand.indicatorType, cand.normalizedValue) as { id: string } | undefined;
        let indicatorId: string;
        if (!indRow) {
          indicatorId = crypto.randomUUID();
          insertIndicator.run(
            indicatorId,
            cand.indicatorType,
            cand.originalValue,
            cand.normalizedValue,
            cand.canonicalValue,
            cand.validationStatus,
            cand.extractionMethod,
            cand.confidence,
            params.isSynthetic ? 1 : 0,
            now,
            now,
            now
          );
        } else {
          indicatorId = indRow.id;
        }
        touchedIndicatorIds.add(indicatorId);

        insertComplaintIndicator.run(
          crypto.randomUUID(),
          complaintId,
          indicatorId,
          cand.sourceField,
          cand.sourceExcerpt,
          cand.startOffset,
          cand.endOffset,
          cand.extractionMethod,
          cand.confidence
        );
      }
    });

    db.prepare(`
      UPDATE complaint_imports
      SET successful_rows = ?, failed_rows = ?, status = 'completed', error_summary_json = ?
      WHERE id = ?
    `).run(successfulRows, errors.length, JSON.stringify(errors), importId);
  });

  tx();

  for (const indId of touchedIndicatorIds) {
    correlateIndicator(indId);
  }

  // Preserve NCRP spreadsheet into Evidence Vault read-only
  const importEvDir = path.join(config.evidenceDir, 'imports');
  fs.mkdirSync(importEvDir, { recursive: true });
  const safeFile = path.basename(params.filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  const importPath = path.join(importEvDir, `${fileSha256.slice(0, 12)}_${safeFile}`);
  if (!fs.existsSync(importPath)) {
    fs.writeFileSync(importPath, params.buffer, { mode: 0o444 });
  }
  const evId = crypto.randomUUID();
  db.prepare(`
    INSERT INTO evidence_items (
      id, case_id, complaint_id, indicator_id, inspection_id, evidence_type,
      original_filename, storage_path, mime_type, size_bytes, sha256,
      acquired_at, source_url, acquisition_method, metadata_json, created_by, is_synthetic
    ) VALUES (?, ?, NULL, NULL, NULL, 'ncrp_import', ?, ?, 'application/octet-stream', ?, ?, ?, NULL, 'ncrp_spreadsheet_import', ?, ?, ?)
  `).run(
    evId,
    params.caseId || null,
    params.filename,
    importPath,
    params.buffer.byteLength,
    fileSha256,
    now,
    JSON.stringify({ importId, totalRows: rows.length, successfulRows }),
    params.actorUserId,
    params.isSynthetic ? 1 : 0
  );

  recordEvidenceCustodyEvent({
    evidenceId: evId,
    eventType: 'created',
    actorId: params.actorUserId,
    actorUsername: params.actorUsername,
    reason: `NCRP batch spreadsheet (${successfulRows}/${rows.length} rows) archived read-only.`,
    metadata: { sha256: fileSha256, importId },
  });

  const auditId = recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'NCRP_IMPORT_PROCESSED',
    entityType: 'complaint_import',
    entityId: importId,
    sourceFileRef: `${params.filename} (sha256:${fileSha256.slice(0, 12)})`,
    details: {
      totalRows: rows.length,
      successfulRows,
      failedRows: errors.length,
      indicatorsExtracted: touchedIndicatorIds.size,
      isSynthetic: Boolean(params.isSynthetic),
    },
  });

  recordTimelineEvent({
    caseId: params.caseId || null,
    eventType: 'complaint_imported',
    eventTime: now,
    actorType: 'analyst',
    actorId: params.actorUsername,
    objectType: 'complaint_import',
    objectId: importId,
    sourceRef: params.filename,
    summary: `Imported NCRP batch ${params.filename}: ${successfulRows} complaint(s), ${touchedIndicatorIds.size} unique indicator(s).`,
    details: { importId, evidenceId: evId, totalRows: rows.length, successfulRows },
    auditEventId: auditId,
  });

  return {
    importId,
    filename: params.filename,
    fileSha256,
    totalRows: rows.length,
    successfulRows,
    failedRows: errors.length,
    duplicateRows,
    indicatorsExtracted: touchedIndicatorIds.size,
    errors,
  };
}
