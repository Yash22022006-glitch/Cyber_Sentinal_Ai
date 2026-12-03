import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import * as cheerio from 'cheerio';
import { config } from '../config.ts';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';
import { recordEvidenceCustodyEvent, recordTimelineEvent } from './custodyTimelineService.ts';
import { extractIndicatorsFromText } from './extractionService.ts';

const execFileAsync = promisify(execFile);

const ALLOWED_OCR_EXTS = new Set(['.png', '.jpg', '.jpeg', '.tif', '.tiff', '.bmp', '.svg', '.pdf', '.txt']);

function detectLanguageAndScript(text: string): { language: 'ta' | 'en' | 'mixed' | 'unknown'; confidence: number } {
  const tamilChars = (text.match(/[\u0B80-\u0BFF]/g) || []).length;
  const latinChars = (text.match(/[a-zA-Z]/g) || []).length;
  const total = tamilChars + latinChars;
  if (total === 0) return { language: 'unknown', confidence: 0 };
  if (tamilChars > 0 && latinChars > 0) {
    return { language: 'mixed', confidence: Number(Math.min(0.96, 0.72 + Math.min(tamilChars, latinChars) / total).toFixed(2)) };
  }
  if (tamilChars > 0) return { language: 'ta', confidence: 0.91 };
  return { language: 'en', confidence: 0.93 };
}

async function runLocalTesseractIfAvailable(filePath: string): Promise<{ text: string; engine: string; version: string; confidence: number } | null> {
  if (!config.ocrEnabled) return null;
  try {
    const langs = config.ocrLanguages.filter((l) => /^[a-z]{3}$/.test(l)).join('+') || 'eng';
    const { stdout } = await execFileAsync('tesseract', [filePath, 'stdout', '-l', langs], {
      timeout: 12000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const text = stdout.trim();
    if (!text) return null;
    return {
      text,
      engine: `tesseract-cli (${langs})`,
      version: 'local-tesseract',
      confidence: 0.84,
    };
  } catch {
    return null;
  }
}

export async function processDocumentOcr(params: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  caseId?: string | null;
  manualTranscriptHint?: string;
  actorUserId: string;
  actorUsername: string;
}): Promise<Record<string, unknown>> {
  const db = getDb();
  const ext = path.extname(params.filename).toLowerCase();
  if (!ALLOWED_OCR_EXTS.has(ext)) {
    throw new Error(`Unsupported OCR document format '${ext || 'unknown'}'. Allowed: PNG, JPG, TIFF, SVG, PDF, TXT.`);
  }
  if (params.buffer.byteLength > config.maxUploadBytes) {
    throw new Error('File exceeds maximum allowed upload limit.');
  }

  const now = new Date().toISOString();
  const sha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');
  const ocrDir = path.join(config.evidenceDir, 'ocr');
  fs.mkdirSync(ocrDir, { recursive: true });

  const safeName = path.basename(params.filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = path.join(ocrDir, `${sha256.slice(0, 12)}_${safeName}`);
  if (!fs.existsSync(storagePath)) {
    fs.writeFileSync(storagePath, params.buffer, { mode: 0o444 });
  }

  // 1. Archive immutable original OCR document in Evidence Vault
  const evidenceId = crypto.randomUUID();
  db.prepare(`
    INSERT INTO evidence_items (
      id, case_id, complaint_id, indicator_id, inspection_id, evidence_type,
      original_filename, storage_path, mime_type, size_bytes, sha256,
      acquired_at, source_url, acquisition_method, metadata_json, created_by, tool_version
    ) VALUES (?, ?, NULL, NULL, NULL, 'ocr_source', ?, ?, ?, ?, ?, ?, NULL, 'multilingual_ocr_upload', ?, ?, 'CyberSentinel-OCR/2.0')
  `).run(
    evidenceId,
    params.caseId || null,
    params.filename,
    storagePath,
    params.mimeType || 'application/octet-stream',
    params.buffer.byteLength,
    sha256,
    now,
    JSON.stringify({ ext, configuredLanguages: config.ocrLanguages }),
    params.actorUserId
  );

  recordEvidenceCustodyEvent({
    evidenceId,
    eventType: 'created',
    actorId: params.actorUserId,
    actorUsername: params.actorUsername,
    reason: 'Original screenshot/document archived prior to multilingual OCR extraction.',
    metadata: { sha256, filename: params.filename },
  });

  // 2. Run local OCR extraction (no external cloud OCR!)
  let extractedText = '';
  let ocrEngine = 'local-structured-text-parser';
  let ocrVersion = '2.0.0';
  let pageConfidence = 0.0;
  let processingStatus = 'completed';

  if (ext === '.txt') {
    extractedText = params.buffer.toString('utf8').trim();
    pageConfidence = extractedText ? 0.98 : 0;
  } else if (ext === '.svg') {
    const $ = cheerio.load(params.buffer.toString('utf8'), { xmlMode: true });
    const textNodes: string[] = [];
    $('text, tspan').each((_, el) => {
      const t = $(el).text().trim();
      if (t) textNodes.push(t);
    });
    extractedText = textNodes.join('\n').trim();
    ocrEngine = 'local-svg-text-extractor';
    pageConfidence = extractedText ? 0.94 : 0;
  } else if (ext === '.pdf') {
    const raw = params.buffer.toString('latin1');
    const tjMatches = Array.from(raw.matchAll(/\(([^()]{2,200})\)\s*Tj/g)).map((m) => m[1]);
    if (tjMatches.length > 0) {
      extractedText = tjMatches.join(' ').trim();
      ocrEngine = 'local-pdf-stream-extractor';
      pageConfidence = 0.85;
    } else {
      const tess = await runLocalTesseractIfAvailable(storagePath);
      if (tess) {
        extractedText = tess.text;
        ocrEngine = tess.engine;
        ocrVersion = tess.version;
        pageConfidence = tess.confidence;
      } else if (params.manualTranscriptHint?.trim()) {
        extractedText = params.manualTranscriptHint.trim();
        ocrEngine = 'analyst-provided-transcript';
        pageConfidence = 0.65;
        processingStatus = 'needs_review';
      } else {
        processingStatus = 'needs_manual_transcription';
        ocrEngine = 'tesseract-cli-not-installed';
      }
    }
  } else {
    // Raster image (.png, .jpg, .tif, etc.)
    const tess = await runLocalTesseractIfAvailable(storagePath);
    if (tess) {
      extractedText = tess.text;
      ocrEngine = tess.engine;
      ocrVersion = tess.version;
      pageConfidence = tess.confidence;
    } else if (params.manualTranscriptHint?.trim()) {
      extractedText = params.manualTranscriptHint.trim();
      ocrEngine = 'analyst-assisted-ocr-transcript';
      pageConfidence = 0.65;
      processingStatus = 'needs_review';
    } else {
      // Honest handling: never fabricate characters when local Tesseract binary is unavailable
      extractedText = '';
      ocrEngine = 'tesseract-cli-not-installed';
      pageConfidence = 0;
      processingStatus = 'needs_manual_transcription';
    }
  }

  const langMeta = detectLanguageAndScript(extractedText);
  const assetId = crypto.randomUUID();
  db.prepare(`
    INSERT INTO document_assets (
      id, case_id, evidence_id, document_type, original_filename, page_count,
      language_detected, language_confidence, ocr_engine, ocr_engine_version, processing_status, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    assetId,
    params.caseId || null,
    evidenceId,
    ext.replace('.', '').toUpperCase(),
    params.filename,
    langMeta.language,
    langMeta.confidence,
    ocrEngine,
    ocrVersion,
    processingStatus,
    params.actorUsername,
    now
  );

  const pageId = crypto.randomUUID();
  db.prepare(`
    INSERT INTO ocr_pages (id, document_asset_id, page_number, extracted_text, render_ref, language, confidence)
    VALUES (?, ?, 1, ?, ?, ?, ?)
  `).run(pageId, assetId, extractedText, evidenceId, langMeta.language, pageConfidence);

  // 3. Extract indicators & Tamil/English scam phrases without mutating original text
  const candidates = extractedText ? extractIndicatorsFromText(extractedText, 'OCR_Page_1') : [];
  const extractions: Array<Record<string, unknown>> = [];

  const insertExt = db.prepare(`
    INSERT INTO ocr_extractions (
      id, document_asset_id, page_number, indicator_id, indicator_type, bounding_box_json,
      raw_text, normalised_candidate, confidence, review_status
    ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
  `);

  candidates.forEach((cand, idx) => {
    const extId = crypto.randomUUID();
    const bbox = {
      x: 40,
      y: 48 + idx * 36,
      width: Math.min(820, Math.max(180, cand.originalValue.length * 11)),
      height: 28,
      spanStart: cand.startOffset,
      spanEnd: cand.endOffset,
    };
    const conf = Number(Math.min(cand.confidence, Math.max(0.6, pageConfidence || 0.7)).toFixed(2));
    const reviewStatus = conf < 0.75 ? 'needs_review' : 'pending';
    const existingInd = db
      .prepare('SELECT id FROM indicators WHERE indicator_type = ? AND normalized_value = ?')
      .get(cand.indicatorType, cand.normalizedValue) as { id: string } | undefined;

    insertExt.run(
      extId,
      assetId,
      existingInd?.id || null,
      cand.indicatorType,
      JSON.stringify(bbox),
      cand.originalValue,
      cand.normalizedValue,
      conf,
      reviewStatus
    );

    extractions.push({
      id: extId,
      indicatorType: cand.indicatorType,
      rawText: cand.originalValue,
      normalisedCandidate: cand.normalizedValue,
      boundingBox: bbox,
      confidence: conf,
      reviewStatus,
    });
  });

  // Detect Tamil & English scam phrases as contextual OCR extractions
  if (extractedText && /வங்கி|கேஒய்சி|கட்டணம்|அவசர|பணம்|kyc|urgent|arrest|blocked/i.test(extractedText)) {
    const matchedPhrases = extractedText.match(/(?:வங்கி|கேஒய்சி|கட்டணம்|அவசர|பணம்|kyc|urgent|arrest|blocked)[^\n,.]*/gi) || [];
    for (const phrase of matchedPhrases.slice(0, 4)) {
      const extId = crypto.randomUUID();
      const bbox = { x: 40, y: 48 + extractions.length * 36, width: 520, height: 28 };
      insertExt.run(extId, assetId, null, 'scam_phrase', JSON.stringify(bbox), phrase.trim(), phrase.trim(), 0.78, 'pending');
      extractions.push({
        id: extId,
        indicatorType: 'scam_phrase',
        rawText: phrase.trim(),
        normalisedCandidate: phrase.trim(),
        boundingBox: bbox,
        confidence: 0.78,
        reviewStatus: 'pending',
      });
    }
  }

  const auditId = recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'OCR_DOCUMENT_PROCESSED',
    entityType: 'document_asset',
    entityId: assetId,
    sourceFileRef: params.filename,
    details: { language: langMeta.language, engine: ocrEngine, extractionCount: extractions.length, processingStatus },
  });

  recordTimelineEvent({
    caseId: params.caseId || null,
    eventType: 'ocr_processed',
    eventTime: now,
    actorType: 'worker',
    actorId: params.actorUsername,
    objectType: 'document_asset',
    objectId: assetId,
    sourceRef: params.filename,
    summary: `Multilingual OCR (${langMeta.language}, engine ${ocrEngine}) processed ${params.filename}: ${extractions.length} candidate(s).`,
    details: { assetId, evidenceId, language: langMeta.language, processingStatus },
    auditEventId: auditId,
  });

  return {
    id: assetId,
    evidenceId,
    filename: params.filename,
    languageDetected: langMeta.language,
    languageConfidence: langMeta.confidence,
    ocrEngine,
    processingStatus,
    extractedText,
    pageConfidence,
    extractions,
  };
}

export function getOcrDocumentDetail(documentId: string): Record<string, unknown> | null {
  const db = getDb();
  const asset = db.prepare('SELECT * FROM document_assets WHERE id = ?').get(documentId) as Record<string, unknown> | undefined;
  if (!asset) return null;
  const pages = db.prepare('SELECT * FROM ocr_pages WHERE document_asset_id = ? ORDER BY page_number ASC').all(documentId);
  const extractions = db.prepare('SELECT * FROM ocr_extractions WHERE document_asset_id = ? ORDER BY rowid ASC').all(documentId);
  return { asset, pages, extractions };
}

export function reviewOcrExtraction(params: {
  documentId: string;
  extractionId: string;
  decision: 'approved' | 'corrected' | 'rejected';
  correctedValue?: string;
  actorUserId: string;
  actorUsername: string;
}): Record<string, unknown> {
  const db = getDb();
  const row = db.prepare('SELECT * FROM ocr_extractions WHERE id = ? AND document_asset_id = ?').get(params.extractionId, params.documentId) as
    | { id: string; indicator_type: string; raw_text: string; normalised_candidate: string }
    | undefined;
  if (!row) throw new Error('OCR extraction candidate not found.');

  const now = new Date().toISOString();
  const finalVal = (params.correctedValue?.trim() || row.normalised_candidate).trim();
  let linkedIndicatorId: string | null = null;

  if ((params.decision === 'approved' || params.decision === 'corrected') && row.indicator_type !== 'scam_phrase') {
    const existing = db
      .prepare('SELECT id FROM indicators WHERE indicator_type = ? AND normalized_value = ?')
      .get(row.indicator_type, finalVal) as { id: string } | undefined;
    if (existing) {
      linkedIndicatorId = existing.id;
    } else {
      linkedIndicatorId = crypto.randomUUID();
      db.prepare(`
        INSERT INTO indicators (
          id, indicator_type, original_value, normalized_value, canonical_value,
          validation_status, extraction_method, confidence, intel_status, is_synthetic, first_seen_at, last_seen_at, created_at
        ) VALUES (?, ?, ?, ?, ?, 'ocr_human_verified', 'multilingual_ocr_reviewed', 0.95, 'New', 0, ?, ?, ?)
      `).run(linkedIndicatorId, row.indicator_type, row.raw_text, finalVal, finalVal, now, now, now);
    }
  }

  db.prepare(`
    UPDATE ocr_extractions
    SET review_status = ?, corrected_value = ?, indicator_id = COALESCE(?, indicator_id), reviewed_by = ?, reviewed_at = ?
    WHERE id = ?
  `).run(
    params.decision,
    params.decision === 'corrected' ? finalVal : null,
    linkedIndicatorId,
    params.actorUsername,
    now,
    params.extractionId
  );

  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'OCR_EXTRACTION_REVIEWED',
    entityType: 'ocr_extraction',
    entityId: params.extractionId,
    details: { documentId: params.documentId, decision: params.decision, finalVal, linkedIndicatorId },
  });

  return { ok: true, decision: params.decision, finalValue: finalVal, linkedIndicatorId };
}
