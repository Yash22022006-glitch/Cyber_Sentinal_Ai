import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { z } from 'zod';
import { config } from '../config.ts';
import { getDb } from '../db.ts';
import { recordAuditEvent, verifyAuditChain } from '../services/auditService.ts';
import {
  bootstrapFirstRunAccounts,
  checkLoginRateLimit,
  clearLoginRateLimit,
  createSessionToken,
  extractBearerToken,
  hashPassword,
  needsInitialSetup,
  requireAuth,
  requireRole,
  revokeSessionToken,
  verifyPassword,
  type AuthedRequest,
} from '../services/authService.ts';
import {
  APPROVED_TN_DISTRICTS_DATASET,
  getGeospatialAggregates,
  getPredictiveTrends,
  runAnomalyDetection,
  runPredictiveForecast,
} from '../services/analyticsGeoService.ts';
import {
  addCampaignHypothesis,
  addCampaignMember,
  createManualCampaign,
  getCampaignDetail,
  mergeCampaigns,
  proposeCampaignsFromCorrelations,
  reviewCampaignStatus,
  splitCampaign,
} from '../services/campaignTwinService.ts';
import { parseConfirmedCaseFiles, registerCaseFileIntake, type CaseRecordType } from '../services/caseParsingService.ts';
import { getSystemConfigStatus } from '../services/configStatusService.ts';
import {
  askCopilot,
  createCopilotSession,
  flagCopilotMessage,
  getCopilotSessionMessages,
  listCopilotSessions,
} from '../services/copilotService.ts';
import { correlateIndicator, findCrossCaseConnections, getGraphNeighborhood, reviewGraphRelationship } from '../services/correlationService.ts';
import {
  addTimelineAnnotation,
  createDerivedEvidence,
  generateEvidenceExportManifest,
  getEvidenceCustody,
  getTimelineEvents,
  recordEvidenceCustodyEvent,
  recordTimelineEvent,
  sealEvidenceItem,
} from '../services/custodyTimelineService.ts';
import { enrichDomainIndicator } from '../services/domainIntelService.ts';
import { captureInfrastructureFingerprint, compareInfrastructureFingerprints } from '../services/fingerprintService.ts';
import {
  assessWebsiteImpersonation,
  createBrandReference,
  reviewImpersonationAssessment,
  verifyBrandReference,
} from '../services/impersonationService.ts';
import { ingestNcrpSpreadsheet, parseSpreadsheetPreview } from '../services/ingestionService.ts';
import { answerCaseChatQuery, classifyIndicatorLocally } from '../services/localAiService.ts';
import { createMonitoringJob, runMonitoringJobCheck } from '../services/monitoringService.ts';
import { getOcrDocumentDetail, processDocumentOcr, reviewOcrExtraction } from '../services/ocrService.ts';
import { analyzePaymentForIndicator } from '../services/paymentAnalysisService.ts';
import { buildConsolidatedExport, exportAnonymisedCaseDataset, generateInvestigationDocument } from '../services/reportService.ts';
import { runRiskAssessment } from '../services/riskEngineService.ts';
import { seedSyntheticDemoDataset } from '../services/syntheticSeedService.ts';
import { inspectWebsiteIndicator } from '../services/websiteInspectionService.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 15 },
});

function isPathInsideDir(targetPath: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget.startsWith(resolvedBase + path.sep);
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  // Request ID & Security Headers
  router.use((req: AuthedRequest, res, next) => {
    req.requestId = crypto.randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  router.get('/health', (_req, res) => {
    const db = getDb();
    const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
    res.json({
      status: 'ok',
      appEnv: config.appEnv,
      appName: config.appName,
      localModel: {
        name: config.localModelName,
        version: config.localModelVersion,
        license: config.localModelLicense,
        sha256: config.localModelSha256,
      },
      features: {
        rdapEnabled: config.rdapEnabled,
        dnsLookupEnabled: config.dnsLookupEnabled,
        websiteInspectionEnabled: config.websiteInspectionEnabled,
        monitoringEnabled: config.monitoringEnabled,
        ocrEnabled: config.ocrEnabled,
        geospatialEnabled: config.geospatialEnabled,
        threatIntelEnabled: config.threatIntelEnabled,
        maxUploadMb: config.maxUploadMb,
        inactivityLockMinutes: config.inactivityLockMinutes,
      },
      needsSetup: userCount === 0,
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/system/config-status', requireAuth, async (req, res) => {
    const runLiveProbes = req.query.probe !== 'false';
    const status = await getSystemConfigStatus({ runLiveProbes });
    res.json(status);
  });

  // --- Auth & First-Run Bootstrap ---
  router.get('/auth/status', (_req, res) => {
    res.json({ needsSetup: needsInitialSetup() });
  });

  router.post('/auth/setup', (req, res) => {
    const schema = z.object({
      adminUsername: z.string().min(3).max(40),
      adminPassword: z.string().min(8).max(128),
      adminDisplayName: z.string().min(2).max(80),
      ioUsername: z.string().min(3).max(40).optional(),
      ioPassword: z.string().min(8).max(128).optional(),
      ioDisplayName: z.string().min(2).max(80).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid setup details; passwords require at least 8 characters.' } });
      return;
    }
    try {
      const result = bootstrapFirstRunAccounts(parsed.data);
      const loginUser = result.ioUser || result.adminUser;
      const session = createSessionToken(loginUser.id);
      res.status(201).json({
        token: session.token,
        expiresAt: session.expiresAt,
        user: loginUser,
        createdAccounts: [result.adminUser, ...(result.ioUser ? [result.ioUser] : [])],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Setup failed';
      if (msg === 'SETUP_ALREADY_CLAIMED') {
        res.status(409).json({ error: { code: 'SETUP_CLAIMED', message: 'Initial administrator setup has already been completed.' } });
        return;
      }
      res.status(500).json({ error: { code: 'SETUP_ERROR', message: 'Could not initialize accounts.' } });
    }
  });

  router.post('/auth/login', (req, res) => {
    const schema = z.object({
      username: z.string().min(1),
      password: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Username and password are required.' } });
      return;
    }
    const uname = parsed.data.username.trim().toLowerCase();
    const rateKey = `${req.ip || 'local'}:${uname}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: `Too many login attempts. Retry in ${limit.retryAfterSec}s.` },
      });
      return;
    }

    const db = getDb();
    const userRow = db
      .prepare('SELECT * FROM users WHERE username = ? AND is_active = 1')
      .get(uname) as
      | {
          id: string;
          username: string;
          password_hash: string;
          display_name: string;
          role: 'admin' | 'investigator' | 'reviewer' | 'viewer';
          inactivity_minutes: number;
        }
      | undefined;

    if (!userRow || !verifyPassword(parsed.data.password, userRow.password_hash)) {
      recordAuditEvent({
        actorUsername: uname,
        action: 'LOGIN_FAILED',
        entityType: 'auth',
        entityId: uname,
        requestId: (req as AuthedRequest).requestId,
      });
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid username or password.' } });
      return;
    }

    clearLoginRateLimit(rateKey);
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(new Date().toISOString(), userRow.id);
    const session = createSessionToken(userRow.id);

    recordAuditEvent({
      actorUserId: userRow.id,
      actorUsername: userRow.username,
      action: 'USER_LOGIN',
      entityType: 'user',
      entityId: userRow.id,
      requestId: (req as AuthedRequest).requestId,
    });

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: {
        id: userRow.id,
        username: userRow.username,
        displayName: userRow.display_name,
        role: userRow.role,
        inactivityMinutes: userRow.inactivity_minutes,
      },
    });
  });

  router.post('/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    const token = extractBearerToken(req);
    if (token) revokeSessionToken(token);
    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'USER_LOGOUT',
      entityType: 'user',
      entityId: req.user!.id,
      requestId: req.requestId,
    });
    res.json({ ok: true });
  });

  router.post('/auth/unlock', requireAuth, (req: AuthedRequest, res) => {
    const parsed = z.object({ password: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Password required to unlock.' } });
      return;
    }
    const db = getDb();
    const userRow = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as { password_hash: string } | undefined;
    if (!userRow || !verifyPassword(parsed.data.password, userRow.password_hash)) {
      res.status(401).json({ error: { code: 'INVALID_PASSWORD', message: 'Incorrect password.' } });
      return;
    }
    res.json({ unlocked: true });
  });

  router.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.user });
  });

  // --- Users (Admin Only) ---
  router.get('/users', requireAuth, requireRole(['admin']), (_req, res) => {
    const db = getDb();
    const users = db
      .prepare('SELECT id, username, display_name, role, is_active, inactivity_minutes, created_at, last_login_at FROM users ORDER BY created_at ASC')
      .all();
    res.json({ users });
  });

  router.post('/users', requireAuth, requireRole(['admin']), (req: AuthedRequest, res) => {
    const schema = z.object({
      username: z.string().min(3).max(40),
      password: z.string().min(8).max(128),
      displayName: z.string().min(2).max(80),
      role: z.enum(['admin', 'investigator', 'reviewer', 'viewer']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid user input (min 8 char password).' } });
      return;
    }
    const db = getDb();
    const uname = parsed.data.username.trim().toLowerCase();
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(uname);
    if (existing) {
      res.status(409).json({ error: { code: 'USERNAME_EXISTS', message: 'Username already exists.' } });
      return;
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO users (id, username, password_hash, display_name, role, is_active, inactivity_minutes, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    `).run(id, uname, hashPassword(parsed.data.password), parsed.data.displayName.trim(), parsed.data.role, config.inactivityLockMinutes, now);

    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'USER_CREATED',
      entityType: 'user',
      entityId: id,
      details: { username: uname, role: parsed.data.role },
    });
    res.status(201).json({ id, username: uname, displayName: parsed.data.displayName.trim(), role: parsed.data.role });
  });

  router.patch('/users/:id', requireAuth, requireRole(['admin']), (req: AuthedRequest, res) => {
    const parsed = z.object({ isActive: z.boolean().optional(), role: z.enum(['admin', 'investigator', 'reviewer', 'viewer']).optional() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid update payload.' } });
      return;
    }
    const db = getDb();
    if (parsed.data.isActive !== undefined) {
      db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(parsed.data.isActive ? 1 : 0, req.params.id);
    }
    if (parsed.data.role) {
      db.prepare('UPDATE users SET role = ? WHERE id = ?').run(parsed.data.role, req.params.id);
    }
    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'USER_UPDATED',
      entityType: 'user',
      entityId: req.params.id,
      details: parsed.data,
    });
    res.json({ ok: true });
  });

  // --- Dashboard (Real DB metrics only) ---
  router.get('/dashboard', requireAuth, (_req, res) => {
    const db = getDb();
    const complaintsImported = (db.prepare('SELECT COUNT(*) as c FROM complaints').get() as { c: number }).c;
    const complaintsProcessed = (db.prepare("SELECT COUNT(*) as c FROM complaints WHERE processing_status = 'processed'").get() as { c: number }).c;
    const indicatorsExtracted = (db.prepare('SELECT COUNT(*) as c FROM indicators').get() as { c: number }).c;
    const domainsInvestigated = (db.prepare('SELECT COUNT(DISTINCT indicator_id) as c FROM domain_observations').get() as { c: number }).c;
    const totalCases = (db.prepare('SELECT COUNT(*) as c FROM cases').get() as { c: number }).c;

    const statusRows = db.prepare('SELECT intel_status, COUNT(*) as c FROM indicators GROUP BY intel_status').all() as Array<{
      intel_status: string;
      c: number;
    }>;

    const awaitingReview = (
      db
        .prepare(`
          SELECT COUNT(*) as c FROM indicators i
          WHERE NOT EXISTS (SELECT 1 FROM human_reviews hr WHERE hr.indicator_id = i.id)
        `)
        .get() as { c: number }
    ).c;

    const riskRows = db
      .prepare(`
        SELECT ra.risk_level, COUNT(*) as c
        FROM risk_assessments ra
        INNER JOIN (
          SELECT indicator_id, MAX(assessed_at) as max_dt
          FROM risk_assessments
          WHERE assessment_type = 'website'
          GROUP BY indicator_id
        ) latest ON latest.indicator_id = ra.indicator_id AND latest.max_dt = ra.assessed_at
        WHERE ra.assessment_type = 'website'
        GROUP BY ra.risk_level
      `)
      .all() as Array<{ risk_level: string; c: number }>;

    const openAlerts = db
      .prepare(`
        SELECT a.*, i.normalized_value as indicator_value
        FROM alerts a
        JOIN indicators i ON i.id = a.indicator_id
        WHERE a.status = 'open'
        ORDER BY a.created_at DESC
        LIMIT 8
      `)
      .all();

    const recentActivity = db
      .prepare('SELECT id, actor_username, action, entity_type, entity_id, timestamp FROM audit_events ORDER BY rowid DESC LIMIT 12')
      .all();

    res.json({
      metrics: {
        complaintsImported,
        complaintsProcessed,
        indicatorsExtracted,
        domainsInvestigated,
        totalCases,
        awaitingReview,
      },
      indicatorStatuses: statusRows,
      riskDistribution: riskRows,
      openAlerts,
      recentActivity,
    });
  });

  // --- Synthetic Demo Seed ---
  router.post('/demo/seed', requireAuth, requireRole(['admin', 'investigator']), async (req: AuthedRequest, res) => {
    try {
      const result = await seedSyntheticDemoDataset(req.user!.id, req.user!.username);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: { code: 'SEED_ERROR', message: err instanceof Error ? err.message : 'Failed to seed demo data.' } });
    }
  });

  // --- Cases & CoWork Chat (FR-1.3: Admin CANNOT use chat, parse files, or generate docs!) ---
  router.get('/cases', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const cases = db
      .prepare(`
        SELECT c.*,
          (SELECT COUNT(*) FROM case_files cf WHERE cf.case_id = c.id) as file_count,
          (SELECT COUNT(*) FROM case_records cr WHERE cr.case_id = c.id) as record_count
        FROM cases c
        ORDER BY c.updated_at DESC
      `)
      .all();
    res.json({ cases });
  });

  router.post('/cases', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const schema = z.object({
      crimeNumber: z.string().min(2).max(60),
      incidentDate: z.string().min(4).max(30),
      station: z.string().min(2).max(120),
      district: z.string().min(2).max(80),
      description: z.string().min(3).max(2000),
      assignedFolderLabel: z.string().min(1).max(300),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'All case fields and folder path label are required.' } });
      return;
    }
    const db = getDb();
    const existing = db.prepare('SELECT id FROM cases WHERE crime_number = ?').get(parsed.data.crimeNumber.trim());
    if (existing) {
      res.status(409).json({ error: { code: 'DUPLICATE_CRIME_NUMBER', message: 'A case with this crime number already exists.' } });
      return;
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO cases (id, crime_number, incident_date, station, district, description, assigned_folder_label, status, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)
    `).run(
      id,
      parsed.data.crimeNumber.trim(),
      parsed.data.incidentDate.trim(),
      parsed.data.station.trim(),
      parsed.data.district.trim(),
      parsed.data.description.trim(),
      parsed.data.assignedFolderLabel.trim(),
      req.user!.id,
      now,
      now
    );

    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'CASE_CREATED',
      entityType: 'case',
      entityId: id,
      details: { crimeNumber: parsed.data.crimeNumber.trim(), station: parsed.data.station.trim() },
    });

    res.status(201).json({ id, crimeNumber: parsed.data.crimeNumber.trim() });
  });

  router.get('/cases/:id', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const caseRow = db.prepare('SELECT * FROM cases WHERE id = ?').get(req.params.id);
    if (!caseRow) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Case not found.' } });
      return;
    }
    const files = db.prepare('SELECT id, filename, file_type, detected_record_type, confirmed_record_type, size_bytes, sha256, status, error_reason, import_summary_json, imported_at FROM case_files WHERE case_id = ? ORDER BY imported_at DESC').all(req.params.id);
    const recordSummary = db
      .prepare('SELECT record_type, COUNT(*) as count FROM case_records WHERE case_id = ? GROUP BY record_type')
      .all(req.params.id);
    const sampleRecords = db
      .prepare('SELECT r.id, r.record_type, r.row_number, r.primary_identifier, r.secondary_identifier, r.record_timestamp, r.amount, r.is_ocr_extract, r.ocr_confidence, f.filename FROM case_records r JOIN case_files f ON f.id = r.case_file_id WHERE r.case_id = ? ORDER BY r.row_number ASC LIMIT 60')
      .all(req.params.id);
    const messages = db
      .prepare('SELECT * FROM case_chat_messages WHERE case_id = ? ORDER BY created_at ASC')
      .all(req.params.id);
    const crossMatches = findCrossCaseConnections(req.params.id);
    const generatedDocs = db
      .prepare('SELECT id, document_type, title, version, template_version, mime_type, sha256, generated_by, generated_at, review_status FROM generated_documents WHERE case_id = ? ORDER BY generated_at DESC')
      .all(req.params.id);

    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'CASE_ACCESSED',
      entityType: 'case',
      entityId: req.params.id,
      requestId: req.requestId,
    });

    res.json({ case: caseRow, files, recordSummary, sampleRecords, messages, crossMatches, generatedDocs });
  });

  router.post('/cases/:id/intake', requireAuth, requireRole(['investigator', 'reviewer']), upload.array('files', 15), (req: AuthedRequest, res) => {
    const files = (req.files as Express.Multer.File[]) || [];
    if (!files.length) {
      res.status(400).json({ error: { code: 'NO_FILES', message: 'Upload at least one file from the case folder.' } });
      return;
    }
    try {
      const inventory = registerCaseFileIntake({
        caseId: req.params.id,
        files: files.map((f) => ({ originalname: f.originalname, buffer: f.buffer, size: f.size })),
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
      });
      res.status(201).json({ inventory });
    } catch (err) {
      res.status(400).json({ error: { code: 'INTAKE_ERROR', message: err instanceof Error ? err.message : 'Intake failed.' } });
    }
  });

  router.post('/cases/:id/parse', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const schema = z.object({
      fileIds: z.array(z.string().min(1)).min(1),
      typeOverrides: z.record(z.string(), z.enum(['CDR', 'IPDR', 'CAF', 'BANK', 'OTHER'])).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Select at least one file to parse.' } });
      return;
    }
    const summaries = parseConfirmedCaseFiles({
      caseId: req.params.id,
      fileIds: parsed.data.fileIds,
      typeOverrides: parsed.data.typeOverrides as Record<string, CaseRecordType> | undefined,
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
    });
    res.json({ summaries });
  });

  router.post('/cases/:id/chat', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z.object({ message: z.string().min(1).max(2000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Message cannot be empty.' } });
      return;
    }
    try {
      const reply = answerCaseChatQuery({
        caseId: req.params.id,
        message: parsed.data.message,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
      });
      res.json({ reply });
    } catch (err) {
      res.status(404).json({ error: { code: 'CHAT_ERROR', message: err instanceof Error ? err.message : 'Chat failed.' } });
    }
  });

  router.get('/cases/:id/anonymised-export', requireAuth, requireRole(['admin']), (req: AuthedRequest, res) => {
    try {
      const payload = exportAnonymisedCaseDataset(req.params.id, req.user!.id, req.user!.username);
      res.json(payload);
    } catch (err) {
      res.status(404).json({ error: { code: 'EXPORT_ERROR', message: err instanceof Error ? err.message : 'Export failed.' } });
    }
  });

  // --- NCRP Ingestion ---
  router.post('/imports/preview', requireAuth, requireRole(['investigator', 'reviewer', 'admin']), upload.single('file'), (req: AuthedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: { code: 'NO_FILE', message: 'Please upload a CSV or XLSX file.' } });
      return;
    }
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.csv', '.xlsx', '.xls'].includes(ext)) {
      res.status(400).json({ error: { code: 'UNSUPPORTED_FILE', message: 'Only CSV, XLSX, and XLS files are supported.' } });
      return;
    }
    try {
      const preview = parseSpreadsheetPreview(file.buffer, file.originalname);
      res.json({ preview });
    } catch (err) {
      res.status(400).json({ error: { code: 'PARSE_ERROR', message: err instanceof Error ? err.message : 'Failed to parse file.' } });
    }
  });

  router.post('/imports/process', requireAuth, requireRole(['investigator', 'reviewer', 'admin']), upload.single('file'), (req: AuthedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: { code: 'NO_FILE', message: 'Spreadsheet file required.' } });
      return;
    }
    let mappingObj: unknown;
    try {
      mappingObj = JSON.parse(String(req.body.mapping || '{}'));
    } catch {
      res.status(400).json({ error: { code: 'INVALID_MAPPING', message: 'Invalid column mapping JSON.' } });
      return;
    }
    const schema = z.object({
      complaintId: z.string().min(1),
      complaintDate: z.string().optional(),
      crimeAdditionalInfo: z.string().min(1),
      suspectDetails: z.string().optional(),
      locationDistrict: z.string().optional(),
    });
    const parsedMap = schema.safeParse(mappingObj);
    if (!parsedMap.success) {
      res.status(400).json({ error: { code: 'INVALID_MAPPING', message: 'Complaint ID and Crime Additional Info columns are required.' } });
      return;
    }

    try {
      const result = ingestNcrpSpreadsheet({
        buffer: file.buffer,
        filename: file.originalname,
        mapping: parsedMap.data,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
        caseId: req.body.caseId ? String(req.body.caseId) : null,
      });
      res.status(201).json({ result });
    } catch (err) {
      res.status(400).json({ error: { code: 'INGESTION_ERROR', message: err instanceof Error ? err.message : 'Ingestion failed.' } });
    }
  });

  router.get('/imports', requireAuth, (_req, res) => {
    const db = getDb();
    const imports = db.prepare('SELECT * FROM complaint_imports ORDER BY imported_at DESC LIMIT 50').all();
    res.json({ imports });
  });

  router.get('/complaints', requireAuth, (req, res) => {
    const db = getDb();
    const search = String(req.query.q || '').trim();
    const rows = search
      ? db
          .prepare(`
            SELECT c.*, (SELECT COUNT(*) FROM complaint_indicators ci WHERE ci.complaint_id = c.id) as indicator_count
            FROM complaints c
            WHERE c.complaint_id_external LIKE ? OR c.crime_additional_information LIKE ?
            ORDER BY c.created_at DESC LIMIT 100
          `)
          .all(`%${search}%`, `%${search}%`)
      : db
          .prepare(`
            SELECT c.*, (SELECT COUNT(*) FROM complaint_indicators ci WHERE ci.complaint_id = c.id) as indicator_count
            FROM complaints c
            ORDER BY c.created_at DESC LIMIT 100
          `)
          .all();
    res.json({ complaints: rows });
  });

  router.get('/complaints/:id', requireAuth, (req, res) => {
    const db = getDb();
    const complaint = db.prepare('SELECT * FROM complaints WHERE id = ?').get(req.params.id);
    if (!complaint) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Complaint not found.' } });
      return;
    }
    const indicators = db
      .prepare(`
        SELECT i.*, ci.source_field, ci.source_excerpt, ci.confidence as link_confidence
        FROM indicators i
        JOIN complaint_indicators ci ON ci.indicator_id = i.id
        WHERE ci.complaint_id = ?
      `)
      .all(req.params.id);
    res.json({ complaint, indicators });
  });

  // --- Indicators & Investigation Workspace ---
  router.get('/indicators', requireAuth, (req, res) => {
    const db = getDb();
    const type = String(req.query.type || '').trim();
    const status = String(req.query.status || '').trim();
    const q = String(req.query.q || '').trim();

    let sql = `
      SELECT i.*,
        (SELECT COUNT(DISTINCT complaint_id) FROM complaint_indicators ci WHERE ci.indicator_id = i.id) as complaint_count,
        (SELECT normalized_score FROM risk_assessments ra WHERE ra.indicator_id = i.id AND ra.assessment_type = 'website' ORDER BY assessed_at DESC LIMIT 1) as website_risk_score,
        (SELECT risk_level FROM risk_assessments ra WHERE ra.indicator_id = i.id AND ra.assessment_type = 'website' ORDER BY assessed_at DESC LIMIT 1) as website_risk_level,
        (SELECT normalized_score FROM risk_assessments ra WHERE ra.indicator_id = i.id AND ra.assessment_type = 'payment' ORDER BY assessed_at DESC LIMIT 1) as payment_risk_score,
        (SELECT decision FROM human_reviews hr WHERE hr.indicator_id = i.id ORDER BY reviewed_at DESC LIMIT 1) as review_decision,
        (SELECT final_category FROM human_reviews hr WHERE hr.indicator_id = i.id ORDER BY reviewed_at DESC LIMIT 1) as verified_category,
        (SELECT category FROM ai_classifications ac WHERE ac.indicator_id = i.id ORDER BY created_at DESC LIMIT 1) as ai_category
      FROM indicators i
      WHERE 1=1
    `;
    const params: string[] = [];
    if (type) {
      sql += ' AND i.indicator_type = ?';
      params.push(type);
    }
    if (status) {
      sql += ' AND i.intel_status = ?';
      params.push(status);
    }
    if (q) {
      sql += ' AND (i.normalized_value LIKE ? OR i.original_value LIKE ?)';
      params.push(`%${q}%`, `%${q}%`);
    }
    sql += ' ORDER BY i.last_seen_at DESC LIMIT 200';

    const indicators = db.prepare(sql).all(...params);
    res.json({ indicators });
  });

  router.get('/indicators/:id', requireAuth, (req, res) => {
    const db = getDb();
    const indicator = db.prepare('SELECT * FROM indicators WHERE id = ?').get(req.params.id);
    if (!indicator) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Indicator not found.' } });
      return;
    }

    const complaints = db
      .prepare(`
        SELECT c.id, c.complaint_id_external, c.complaint_date, c.crime_additional_information, c.suspect_details, c.is_synthetic,
               ci.source_field, ci.source_excerpt, ci.extraction_method, ci.confidence
        FROM complaints c
        JOIN complaint_indicators ci ON ci.complaint_id = c.id
        WHERE ci.indicator_id = ?
      `)
      .all(req.params.id);

    const intelligenceMatches = db
      .prepare('SELECT * FROM intelligence_matches WHERE indicator_id = ? ORDER BY observed_at DESC')
      .all(req.params.id);

    const domainObservations = db
      .prepare('SELECT * FROM domain_observations WHERE indicator_id = ? ORDER BY observed_at DESC LIMIT 5')
      .all(req.params.id);

    const websiteInspections = db
      .prepare('SELECT * FROM website_inspections WHERE indicator_id = ? ORDER BY inspected_at DESC LIMIT 5')
      .all(req.params.id);

    const paymentObservations = db
      .prepare('SELECT * FROM payment_observations WHERE indicator_id = ? ORDER BY observed_at DESC')
      .all(req.params.id);

    const latestWebsiteRisk = db
      .prepare("SELECT * FROM risk_assessments WHERE indicator_id = ? AND assessment_type = 'website' ORDER BY assessed_at DESC LIMIT 1")
      .get(req.params.id) as { id: string } | undefined;

    const latestPaymentRisk = db
      .prepare("SELECT * FROM risk_assessments WHERE indicator_id = ? AND assessment_type = 'payment' ORDER BY assessed_at DESC LIMIT 1")
      .get(req.params.id) as { id: string } | undefined;

    const getFlags = (assessmentId: string | undefined) =>
      assessmentId
        ? db
            .prepare(`
              SELECT rf.*, rr.rule_key, rr.name, rr.category, rr.severity, rr.weight
              FROM risk_flags rf
              JOIN risk_rules rr ON rr.id = rf.rule_id
              WHERE rf.assessment_id = ?
              ORDER BY rf.detected DESC, rr.weight DESC
            `)
            .all(assessmentId)
        : [];

    const aiClassifications = db
      .prepare('SELECT * FROM ai_classifications WHERE indicator_id = ? ORDER BY created_at DESC LIMIT 5')
      .all(req.params.id);

    const humanReviews = db
      .prepare('SELECT * FROM human_reviews WHERE indicator_id = ? ORDER BY reviewed_at DESC')
      .all(req.params.id);

    const evidenceItems = db
      .prepare('SELECT id, evidence_type, original_filename, mime_type, size_bytes, sha256, acquired_at, source_url, acquisition_method, metadata_json FROM evidence_items WHERE indicator_id = ? ORDER BY acquired_at DESC')
      .all(req.params.id);

    const relationships = db
      .prepare(`
        SELECT r.*, i1.normalized_value as source_value, i1.indicator_type as source_type,
               i2.normalized_value as target_value, i2.indicator_type as target_type
        FROM indicator_relationships r
        JOIN indicators i1 ON i1.id = r.source_indicator_id
        JOIN indicators i2 ON i2.id = r.target_indicator_id
        WHERE r.source_indicator_id = ? OR r.target_indicator_id = ?
      `)
      .all(req.params.id, req.params.id);

    const monitoringJob = db.prepare('SELECT * FROM monitoring_jobs WHERE indicator_id = ?').get(req.params.id);

    const impersonationAssessments = db
      .prepare(`
        SELECT ia.*, vbr.brand_name, vbr.official_domain, vbr.reference_url, vbr.is_synthetic as ref_is_synthetic
        FROM impersonation_assessments ia
        JOIN verified_brand_references vbr ON vbr.id = ia.reference_id
        WHERE ia.indicator_id = ?
        ORDER BY ia.created_at DESC
        LIMIT 5
      `)
      .all(req.params.id);

    const infrastructureFingerprints = db
      .prepare('SELECT id, indicator_id, domain, provider, retrieval_time, validity_period, source_confidence, normalized_fingerprint_json, fingerprint_hash, created_at FROM infrastructure_fingerprints WHERE indicator_id = ? ORDER BY created_at DESC LIMIT 6')
      .all(req.params.id);

    const timelineEvents = getTimelineEvents({ indicatorId: req.params.id, limit: 30 });

    res.json({
      indicator,
      complaints,
      intelligenceMatches,
      domainObservations,
      websiteInspections,
      paymentObservations,
      websiteRisk: latestWebsiteRisk ? { ...latestWebsiteRisk, flags: getFlags(latestWebsiteRisk.id) } : null,
      paymentRisk: latestPaymentRisk ? { ...latestPaymentRisk, flags: getFlags(latestPaymentRisk.id) } : null,
      aiClassifications,
      humanReviews,
      evidenceItems,
      relationships,
      monitoringJob,
      impersonationAssessments,
      infrastructureFingerprints,
      timelineEvents,
    });
  });

  // Full Orchestrator Pipeline
  router.post('/indicators/:id/investigate', requireAuth, requireRole(['investigator', 'reviewer']), async (req: AuthedRequest, res) => {
    const db = getDb();
    const ind = db.prepare('SELECT id, indicator_type FROM indicators WHERE id = ?').get(req.params.id) as
      | { id: string; indicator_type: string }
      | undefined;
    if (!ind) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Indicator not found.' } });
      return;
    }

    const steps: Record<string, unknown> = {};
    steps.correlation = correlateIndicator(ind.id);

    if (ind.indicator_type === 'domain' || ind.indicator_type === 'url') {
      const domRes = await enrichDomainIndicator({ indicatorId: ind.id, actorUserId: req.user!.id, actorUsername: req.user!.username })
        .then((val) => ({ status: 'fulfilled' as const, val }))
        .catch((err) => ({ status: 'rejected' as const, err }));
      steps.domainEnrichment = domRes.status === 'fulfilled' ? domRes.val : { status: 'error', message: String(domRes.err) };

      if (config.websiteInspectionEnabled) {
        const webRes = await inspectWebsiteIndicator({ indicatorId: ind.id, actorUserId: req.user!.id, actorUsername: req.user!.username })
          .then((val) => ({ status: 'fulfilled' as const, val }))
          .catch((err) => ({ status: 'rejected' as const, err }));
        steps.websiteInspection = webRes.status === 'fulfilled' ? webRes.val : { status: 'error', message: String(webRes.err) };
      } else {
        steps.websiteInspection = {
          status: 'disabled',
          message: 'Live website inspection is disabled (WEBSITE_INSPECTION_ENABLED=false).',
        };
      }
    }

    steps.paymentAnalysis = analyzePaymentForIndicator({ indicatorId: ind.id, actorUserId: req.user!.id, actorUsername: req.user!.username });
    steps.riskAssessment = runRiskAssessment({ indicatorId: ind.id, actorUserId: req.user!.id, actorUsername: req.user!.username });
    steps.classification = await classifyIndicatorLocally({ indicatorId: ind.id, actorUserId: req.user!.id, actorUsername: req.user!.username });

    res.json({ ok: true, steps });
  });

  router.post('/indicators/:id/domain-enrichment', requireAuth, requireRole(['investigator', 'reviewer']), async (req: AuthedRequest, res) => {
    try {
      const result = await enrichDomainIndicator({ indicatorId: req.params.id, actorUserId: req.user!.id, actorUsername: req.user!.username });
      res.json({ result });
    } catch (err) {
      res.status(400).json({ error: { code: 'DOMAIN_INTEL_ERROR', message: err instanceof Error ? err.message : 'Domain enrichment failed.' } });
    }
  });

  router.post('/indicators/:id/website-inspection', requireAuth, requireRole(['investigator', 'reviewer']), async (req: AuthedRequest, res) => {
    try {
      const result = await inspectWebsiteIndicator({ indicatorId: req.params.id, actorUserId: req.user!.id, actorUsername: req.user!.username });
      res.json({ result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Website inspection failed.';
      if (msg.startsWith('FEATURE_DISABLED:')) {
        res.status(403).json({ error: { code: 'FEATURE_DISABLED', message: msg.replace('FEATURE_DISABLED:', '').trim() } });
        return;
      }
      res.status(400).json({ error: { code: 'INSPECTION_ERROR', message: msg } });
    }
  });

  router.post('/indicators/:id/payment-analysis', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    try {
      const observations = analyzePaymentForIndicator({ indicatorId: req.params.id, actorUserId: req.user!.id, actorUsername: req.user!.username });
      res.json({ observations });
    } catch (err) {
      res.status(400).json({ error: { code: 'PAYMENT_ERROR', message: err instanceof Error ? err.message : 'Payment analysis failed.' } });
    }
  });

  router.post('/indicators/:id/risk-assessment', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    try {
      const assessments = runRiskAssessment({ indicatorId: req.params.id, actorUserId: req.user!.id, actorUsername: req.user!.username });
      res.json({ assessments });
    } catch (err) {
      res.status(400).json({ error: { code: 'RISK_ERROR', message: err instanceof Error ? err.message : 'Risk assessment failed.' } });
    }
  });

  router.post('/indicators/:id/classify', requireAuth, requireRole(['investigator', 'reviewer']), async (req: AuthedRequest, res) => {
    try {
      const classification = await classifyIndicatorLocally({ indicatorId: req.params.id, actorUserId: req.user!.id, actorUsername: req.user!.username });
      res.json({ classification });
    } catch (err) {
      res.status(400).json({ error: { code: 'CLASSIFY_ERROR', message: err instanceof Error ? err.message : 'Classification failed.' } });
    }
  });

  // --- Human Review ---
  router.post('/indicators/:id/reviews', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const schema = z.object({
      decision: z.enum(['accept', 'reject', 'modify', 'further_examination', 'benign']),
      finalCategory: z.string().min(1),
      remarks: z.string().min(1).max(2000),
      classificationId: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Decision, category, and remarks are required.' } });
      return;
    }
    const db = getDb();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO human_reviews (id, indicator_id, classification_id, reviewer_id, reviewer_name, decision, final_category, remarks, reviewed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      req.params.id,
      parsed.data.classificationId || null,
      req.user!.id,
      req.user!.displayName,
      parsed.data.decision,
      parsed.data.finalCategory,
      parsed.data.remarks,
      now
    );

    if (parsed.data.decision === 'benign') {
      db.prepare("UPDATE indicators SET intel_status = 'Whitelisted or Benign' WHERE id = ?").run(req.params.id);
    } else if (parsed.data.decision === 'accept' || parsed.data.decision === 'modify') {
      db.prepare("UPDATE indicators SET intel_status = 'Previously Actioned' WHERE id = ? AND intel_status = 'New'").run(req.params.id);
    }

    const auditId = recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'HUMAN_REVIEW_RECORDED',
      entityType: 'indicator',
      entityId: req.params.id,
      details: { decision: parsed.data.decision, finalCategory: parsed.data.finalCategory },
    });

    recordTimelineEvent({
      indicatorId: req.params.id,
      eventType: 'human_reviewed',
      eventTime: now,
      actorType: 'analyst',
      actorId: req.user!.username,
      objectType: 'human_review',
      objectId: id,
      summary: `Authorised officer review recorded: ${parsed.data.decision.toUpperCase()} → ${parsed.data.finalCategory}.`,
      details: { decision: parsed.data.decision, finalCategory: parsed.data.finalCategory },
      auditEventId: auditId,
    });

    res.status(201).json({ id, reviewedAt: now });
  });

  router.patch('/risk-flags/:id/review', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z.object({
      reviewerStatus: z.enum(['Confirmed', 'Rejected', 'Pending']),
      reviewerRemarks: z.string().max(500).optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid flag review payload.' } });
      return;
    }
    const db = getDb();
    db.prepare('UPDATE risk_flags SET reviewer_status = ?, reviewer_remarks = ? WHERE id = ?').run(
      parsed.data.reviewerStatus,
      parsed.data.reviewerRemarks || null,
      req.params.id
    );
    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'RISK_FLAG_REVIEWED',
      entityType: 'risk_flag',
      entityId: req.params.id,
      details: parsed.data,
    });
    res.json({ ok: true });
  });

  // --- Intelligence Relationship Graph ---
  router.get('/graph', requireAuth, (_req, res) => {
    const db = getDb();
    const nodes = db
      .prepare(`
        SELECT i.id, i.indicator_type, i.normalized_value, i.intel_status,
          (SELECT risk_level FROM risk_assessments ra WHERE ra.indicator_id = i.id AND ra.assessment_type = 'website' ORDER BY assessed_at DESC LIMIT 1) as risk_level,
          (SELECT COUNT(DISTINCT complaint_id) FROM complaint_indicators ci WHERE ci.indicator_id = i.id) as complaint_count
        FROM indicators i
        LIMIT 120
      `)
      .all();

    const edges = db
      .prepare('SELECT id, source_indicator_id, target_indicator_id, relationship_type, match_basis, evidence_reference, confidence, observed_at, explanation FROM indicator_relationships LIMIT 250')
      .all();

    const fuzzyMatches = db
      .prepare(`
        SELECT im.id, im.indicator_id, i.normalized_value as source_value, im.matched_value as target_label,
               im.match_type, im.confidence, im.reason, im.observed_at
        FROM intelligence_matches im
        JOIN indicators i ON i.id = im.indicator_id
        WHERE im.match_type = 'fuzzy_lookalike'
      `)
      .all();

    res.json({ nodes, edges, fuzzyMatches });
  });

  // --- Evidence Vault ---
  router.get('/evidence', requireAuth, (_req, res) => {
    const db = getDb();
    const items = db
      .prepare(`
        SELECT e.id, e.case_id, e.indicator_id, e.inspection_id, e.evidence_type, e.original_filename,
               e.mime_type, e.size_bytes, e.sha256, e.acquired_at, e.source_url, e.acquisition_method, e.metadata_json,
               e.parent_evidence_id, e.sensitivity, e.tool_version, e.sealed_at, e.is_synthetic,
               i.normalized_value as indicator_value
        FROM evidence_items e
        LEFT JOIN indicators i ON i.id = e.indicator_id
        WHERE e.id IS NOT NULL
        ORDER BY e.acquired_at DESC
        LIMIT 200
      `)
      .all();
    res.json({ evidence: items });
  });

  router.get('/evidence/:id/verify-integrity', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const item = db.prepare('SELECT * FROM evidence_items WHERE id = ?').get(req.params.id) as
      | { id: string; storage_path: string; sha256: string; original_filename: string }
      | undefined;
    if (!item) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Evidence item not found.' } });
      return;
    }
    if (!isPathInsideDir(item.storage_path, config.evidenceDir) || !fs.existsSync(item.storage_path)) {
      res.status(404).json({ error: { code: 'FILE_MISSING', message: 'Stored evidence file missing or invalid path.' } });
      return;
    }
    const buf = fs.readFileSync(item.storage_path);
    const computedSha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const verified = computedSha256 === item.sha256;

    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'EVIDENCE_INTEGRITY_VERIFIED',
      entityType: 'evidence_item',
      entityId: item.id,
      details: { verified, expected: item.sha256, computed: computedSha256 },
    });

    res.json({
      id: item.id,
      filename: item.original_filename,
      verified,
      recordedSha256: item.sha256,
      computedSha256,
      verifiedAt: new Date().toISOString(),
    });
  });

  router.get('/evidence/:id/download', requireAuth, requireRole(['admin', 'investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const db = getDb();
    const item = db.prepare('SELECT * FROM evidence_items WHERE id = ?').get(req.params.id) as
      | { id: string; storage_path: string; original_filename: string; mime_type: string }
      | undefined;
    if (!item || !isPathInsideDir(item.storage_path, config.evidenceDir) || !fs.existsSync(item.storage_path)) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Evidence file not found.' } });
      return;
    }

    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'EVIDENCE_DOWNLOADED',
      entityType: 'evidence_item',
      entityId: item.id,
      sourceFileRef: item.original_filename,
    });

    recordEvidenceCustodyEvent({
      evidenceId: item.id,
      eventType: req.query.preview === '1' ? 'viewed' : 'exported',
      actorId: req.user!.id,
      actorUsername: req.user!.username,
      reason: req.query.preview === '1' ? 'Viewed in evidence vault preview.' : 'Downloaded via authorised vault endpoint.',
      metadata: { filename: item.original_filename },
    });

    res.setHeader('Content-Type', item.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${path.basename(item.original_filename)}"`);
    res.sendFile(path.resolve(item.storage_path));
  });

  // --- Monitoring & Alerts ---
  router.get('/monitoring/jobs', requireAuth, (_req, res) => {
    const db = getDb();
    const jobs = db
      .prepare(`
        SELECT m.*, i.normalized_value as indicator_value, i.indicator_type
        FROM monitoring_jobs m
        JOIN indicators i ON i.id = m.indicator_id
        ORDER BY m.last_run_at DESC
      `)
      .all();
    res.json({ jobs });
  });

  router.post('/monitoring/jobs', requireAuth, requireRole(['investigator', 'reviewer', 'admin']), (req: AuthedRequest, res) => {
    const parsed = z.object({ indicatorId: z.string().min(1), intervalMinutes: z.number().int().min(5).max(10080).default(60) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Valid indicatorId and intervalMinutes required.' } });
      return;
    }
    try {
      const job = createMonitoringJob({
        indicatorId: parsed.data.indicatorId,
        intervalMinutes: parsed.data.intervalMinutes,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
      });
      res.status(201).json({ job });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create monitoring job.';
      if (msg.startsWith('FEATURE_DISABLED:')) {
        res.status(403).json({ error: { code: 'FEATURE_DISABLED', message: msg.replace('FEATURE_DISABLED:', '').trim() } });
        return;
      }
      res.status(400).json({ error: { code: 'MONITOR_ERROR', message: msg } });
    }
  });

  router.post('/monitoring/jobs/:id/run', requireAuth, requireRole(['investigator', 'reviewer', 'admin']), async (req: AuthedRequest, res) => {
    try {
      const simulatedDelta = req.body?.simulatedDelta || null;
      const result = await runMonitoringJobCheck({
        jobId: req.params.id,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
        simulatedDelta,
      });
      res.json({ result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Monitoring check failed.';
      if (msg.startsWith('FEATURE_DISABLED:')) {
        res.status(403).json({ error: { code: 'FEATURE_DISABLED', message: msg.replace('FEATURE_DISABLED:', '').trim() } });
        return;
      }
      res.status(400).json({ error: { code: 'MONITOR_ERROR', message: msg } });
    }
  });

  router.get('/alerts', requireAuth, (_req, res) => {
    const db = getDb();
    const alerts = db
      .prepare(`
        SELECT a.*, i.normalized_value as indicator_value
        FROM alerts a
        JOIN indicators i ON i.id = a.indicator_id
        ORDER BY a.created_at DESC
        LIMIT 100
      `)
      .all();
    res.json({ alerts });
  });

  router.post('/alerts/:id/acknowledge', requireAuth, requireRole(['investigator', 'reviewer', 'admin']), (req: AuthedRequest, res) => {
    const db = getDb();
    const now = new Date().toISOString();
    db.prepare("UPDATE alerts SET status = 'acknowledged', acknowledged_by = ?, acknowledged_at = ? WHERE id = ?").run(
      req.user!.username,
      now,
      req.params.id
    );
    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'ALERT_ACKNOWLEDGED',
      entityType: 'alert',
      entityId: req.params.id,
    });
    res.json({ ok: true });
  });

  // --- Reports, Draft Notices & Templates (FR-1.3: Admin cannot generate case documents) ---
  router.get('/templates', requireAuth, (_req, res) => {
    const db = getDb();
    const templates = db.prepare('SELECT * FROM document_templates ORDER BY is_system DESC, created_at DESC').all();
    res.json({ templates });
  });

  router.post('/templates', requireAuth, requireRole(['investigator', 'reviewer', 'admin']), (req: AuthedRequest, res) => {
    const parsed = z.object({
      name: z.string().min(2).max(120),
      docType: z.enum(['section_79_notice', 'telecom_letter', 'bank_letter', 'email_draft', 'investigation_report']),
      bodyTemplate: z.string().min(10).max(10000),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Valid template name, type, and body required.' } });
      return;
    }
    const db = getDb();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO document_templates (id, name, doc_type, body_template, version, is_system, created_by, created_at)
      VALUES (?, ?, ?, ?, '1.0', 0, ?, ?)
    `).run(id, parsed.data.name, parsed.data.docType, parsed.data.bodyTemplate, req.user!.username, now);

    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'TEMPLATE_SAVED',
      entityType: 'document_template',
      entityId: id,
    });
    res.status(201).json({ id });
  });

  router.get('/documents', requireAuth, (_req, res) => {
    const db = getDb();
    const documents = db.prepare('SELECT * FROM generated_documents ORDER BY generated_at DESC LIMIT 100').all();
    res.json({ documents });
  });

  router.post('/documents/generate', requireAuth, requireRole(['investigator', 'reviewer']), async (req: AuthedRequest, res) => {
    const schema = z.object({
      documentType: z.enum(['investigation_report', 'section_79_notice', 'telecom_letter', 'bank_letter', 'email_draft']),
      format: z.enum(['pdf', 'docx', 'txt']),
      templateId: z.string().optional(),
      caseId: z.string().nullable().optional(),
      indicatorId: z.string().nullable().optional(),
      fields: z.record(z.string(), z.string()),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid document generation request.' } });
      return;
    }
    try {
      const doc = await generateInvestigationDocument({
        ...parsed.data,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
      });
      res.status(201).json({ document: doc });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Document generation failed.';
      if (msg.startsWith('MISSING_MANDATORY_FIELDS:')) {
        res.status(400).json({
          error: {
            code: 'MISSING_MANDATORY_FIELDS',
            message: `Please provide missing mandatory fields: ${msg.replace('MISSING_MANDATORY_FIELDS:', '')}`,
            missingFields: msg.replace('MISSING_MANDATORY_FIELDS:', '').split(','),
          },
        });
        return;
      }
      res.status(400).json({ error: { code: 'DOC_GEN_ERROR', message: msg } });
    }
  });

  router.get('/documents/:id/download', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const doc = db.prepare('SELECT * FROM generated_documents WHERE id = ?').get(req.params.id) as
      | { id: string; storage_path: string; mime_type: string; title: string }
      | undefined;
    if (!doc || !isPathInsideDir(doc.storage_path, config.outputsDir) || !fs.existsSync(doc.storage_path)) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Generated document not found.' } });
      return;
    }
    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'DOCUMENT_DOWNLOADED',
      entityType: 'generated_document',
      entityId: doc.id,
    });
    res.setHeader('Content-Type', doc.mime_type);
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(doc.storage_path)}"`);
    res.sendFile(path.resolve(doc.storage_path));
  });

  router.get('/exports/investigations', requireAuth, (req: AuthedRequest, res) => {
    const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
    const exp = buildConsolidatedExport(format);
    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'CONSOLIDATED_EXPORT_GENERATED',
      entityType: 'export',
      entityId: format,
    });
    res.setHeader('Content-Type', exp.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${exp.filename}"`);
    res.send(exp.buffer);
  });

  // --- Governance, Rules, Watchlist & Append-Only Audit Log ---
  router.get('/risk-rules', requireAuth, (_req, res) => {
    const db = getDb();
    const rules = db.prepare('SELECT * FROM risk_rules ORDER BY assessment_type, rule_key').all();
    res.json({ rules });
  });

  router.patch('/risk-rules/:id', requireAuth, requireRole(['admin']), (req: AuthedRequest, res) => {
    const parsed = z.object({ weight: z.number().int().min(1).max(100).optional(), enabled: z.boolean().optional() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid rule update.' } });
      return;
    }
    const db = getDb();
    if (parsed.data.weight !== undefined) {
      db.prepare('UPDATE risk_rules SET weight = ? WHERE id = ?').run(parsed.data.weight, req.params.id);
    }
    if (parsed.data.enabled !== undefined) {
      db.prepare('UPDATE risk_rules SET enabled = ? WHERE id = ?').run(parsed.data.enabled ? 1 : 0, req.params.id);
    }
    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'RISK_RULE_UPDATED',
      entityType: 'risk_rule',
      entityId: req.params.id,
      details: parsed.data,
    });
    res.json({ ok: true });
  });

  router.get('/categories', requireAuth, (_req, res) => {
    const db = getDb();
    const categories = db.prepare('SELECT * FROM fraud_categories ORDER BY label ASC').all();
    res.json({ categories });
  });

  router.get('/intelligence-sources', requireAuth, (_req, res) => {
    const db = getDb();
    const sources = db.prepare('SELECT * FROM intelligence_sources ORDER BY name ASC').all();
    res.json({ sources });
  });

  router.patch('/intelligence-sources/:id', requireAuth, requireRole(['admin']), (req: AuthedRequest, res) => {
    const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Enabled flag required.' } });
      return;
    }
    const db = getDb();
    db.prepare('UPDATE intelligence_sources SET enabled = ? WHERE id = ?').run(parsed.data.enabled ? 1 : 0, req.params.id);
    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'INTEL_SOURCE_TOGGLED',
      entityType: 'intelligence_source',
      entityId: req.params.id,
      details: parsed.data,
    });
    res.json({ ok: true });
  });

  router.get('/watchlist', requireAuth, (_req, res) => {
    const db = getDb();
    const entries = db.prepare('SELECT * FROM known_internal_watchlist ORDER BY created_at DESC').all();
    res.json({ entries });
  });

  router.post('/watchlist', requireAuth, requireRole(['admin', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z.object({
      indicatorType: z.enum(['domain', 'url', 'upi_id', 'phone', 'email', 'crypto_wallet']),
      value: z.string().min(2).max(250),
      status: z.enum(['Blacklisted', 'Whitelisted', 'Suspected']),
      category: z.string().min(2),
      reason: z.string().min(3).max(500),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid watchlist entry.' } });
      return;
    }
    const db = getDb();
    const id = crypto.randomUUID();
    const norm = parsed.data.value.trim().toLowerCase();
    db.prepare(`
      INSERT OR REPLACE INTO known_internal_watchlist (
        id, indicator_type, normalized_value, status, category, reason, source_reference, is_synthetic, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'internal_authorised_list', 0, ?)
    `).run(id, parsed.data.indicatorType, norm, parsed.data.status, parsed.data.category, parsed.data.reason, new Date().toISOString());

    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'WATCHLIST_ENTRY_ADDED',
      entityType: 'watchlist',
      entityId: id,
      details: { indicatorType: parsed.data.indicatorType, status: parsed.data.status },
    });
    res.status(201).json({ id });
  });

  router.get('/settings', requireAuth, (_req, res) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM system_settings').all() as Array<{ key: string; value_json: string }>;
    const settings: Record<string, unknown> = {};
    for (const r of rows) settings[r.key] = JSON.parse(r.value_json);
    res.json({ settings });
  });

  router.patch('/settings', requireAuth, requireRole(['admin']), (req: AuthedRequest, res) => {
    const parsed = z.object({ key: z.string().min(1), value: z.unknown() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Setting key and value required.' } });
      return;
    }
    const db = getDb();
    const now = new Date().toISOString();
    db.prepare('INSERT OR REPLACE INTO system_settings (key, value_json, updated_by, updated_at) VALUES (?, ?, ?, ?)').run(
      parsed.data.key,
      JSON.stringify(parsed.data.value),
      req.user!.username,
      now
    );
    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'SYSTEM_SETTING_UPDATED',
      entityType: 'system_setting',
      entityId: parsed.data.key,
    });
    res.json({ ok: true });
  });

  // Append-Only Audit Log (Read & Export ONLY — zero edit/delete endpoints!)
  router.get('/audit', requireAuth, requireRole(['admin', 'reviewer']), (_req, res) => {
    const db = getDb();
    const events = db.prepare('SELECT * FROM audit_events ORDER BY rowid DESC LIMIT 200').all();
    res.json({ events });
  });

  router.get('/audit/verify', requireAuth, requireRole(['admin', 'reviewer']), (_req, res) => {
    res.json(verifyAuditChain());
  });

  router.get('/audit/export', requireAuth, requireRole(['admin']), (req: AuthedRequest, res) => {
    const db = getDb();
    const events = db.prepare('SELECT * FROM audit_events ORDER BY rowid ASC').all();
    recordAuditEvent({
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
      action: 'AUDIT_LOG_EXPORTED',
      entityType: 'audit_log',
      entityId: 'full_export',
    });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="cybersentinel_audit_${new Date().toISOString().slice(0, 10)}.json"`);
    res.send(JSON.stringify({ exportedAt: new Date().toISOString(), totalEvents: events.length, events }, null, 2));
  });

  // ============================================================================
  // E01–E10 ADVANCED FEATURE PROGRAMME ENDPOINTS
  // ============================================================================

  // --- E01: Advanced Intelligence Graph ---
  router.get('/graph/neighborhood', requireAuth, (req, res) => {
    const entityId = req.query.entityId ? String(req.query.entityId) : undefined;
    const depth = req.query.depth ? Number(req.query.depth) : 2;
    const minConfidence = req.query.minConfidence ? Number(req.query.minConfidence) : 0;
    const humanStatus = req.query.humanStatus ? String(req.query.humanStatus) : 'all';
    const relTypes = req.query.relationshipTypes
      ? String(req.query.relationshipTypes).split(',').map((s) => s.trim()).filter(Boolean)
      : undefined;

    res.json(
      getGraphNeighborhood({
        entityId,
        depth,
        relationshipTypes: relTypes,
        minConfidence: Number.isFinite(minConfidence) ? minConfidence : 0,
        humanStatus,
      })
    );
  });

  router.get('/graph/entities/:id', requireAuth, (req, res) => {
    res.json(getGraphNeighborhood({ entityId: req.params.id, depth: 1 }));
  });

  router.post('/graph/relationships/:id/review', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z.object({ humanStatus: z.enum(['analyst_confirmed', 'rejected', 'pending']) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Valid humanStatus is required.' } });
      return;
    }
    try {
      res.json(
        reviewGraphRelationship({
          relationshipId: req.params.id,
          humanStatus: parsed.data.humanStatus,
          actorUserId: req.user!.id,
          actorUsername: req.user!.username,
        })
      );
    } catch (err) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: err instanceof Error ? err.message : 'Not found.' } });
    }
  });

  // --- E02: AI Investigation Copilot ---
  router.get('/copilot/sessions', requireAuth, (req: AuthedRequest, res) => {
    res.json({ sessions: listCopilotSessions(req.user!.id, req.user!.role) });
  });

  router.post('/copilot/sessions', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        title: z.string().max(120).optional(),
        caseId: z.string().nullable().optional(),
        indicatorId: z.string().nullable().optional(),
        campaignId: z.string().nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid session request.' } });
      return;
    }
    const session = createCopilotSession({
      userId: req.user!.id,
      ...parsed.data,
    });
    res.status(201).json({ session });
  });

  router.get('/copilot/sessions/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const data = getCopilotSessionMessages(req.params.id);
    if (!data.session) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Copilot session not found.' } });
      return;
    }
    res.json(data);
  });

  router.post('/copilot/sessions/:id/messages', requireAuth, requireRole(['investigator', 'reviewer']), async (req: AuthedRequest, res) => {
    const parsed = z.object({ question: z.string().min(2).max(2000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Question must be between 2 and 2000 characters.' } });
      return;
    }
    try {
      const reply = await askCopilot({
        sessionId: req.params.id,
        question: parsed.data.question,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
      });
      res.status(201).json({ reply });
    } catch (err) {
      res.status(404).json({ error: { code: 'COPILOT_ERROR', message: err instanceof Error ? err.message : 'Copilot query failed.' } });
    }
  });

  router.post('/copilot/messages/:id/feedback', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z.object({ reason: z.string().min(3).max(1000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Provide a reason for flagging this answer.' } });
      return;
    }
    try {
      res.json(
        flagCopilotMessage({
          messageId: req.params.id,
          reason: parsed.data.reason,
          actorUserId: req.user!.id,
          actorUsername: req.user!.username,
        })
      );
    } catch (err) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: err instanceof Error ? err.message : 'Not found.' } });
    }
  });

  // --- E03: Website Impersonation & Brand References ---
  router.get('/brand-references', requireAuth, (_req, res) => {
    const db = getDb();
    const references = db.prepare('SELECT * FROM verified_brand_references ORDER BY created_at DESC').all();
    res.json({ references });
  });

  router.post('/brand-references', requireAuth, requireRole(['admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        brandName: z.string().min(2).max(120),
        officialDomain: z.string().min(3).max(200),
        referenceUrl: z.string().min(5).max(500),
        referenceTitle: z.string().min(2).max(200),
        keywords: z.array(z.string()).default([]),
        sourceNote: z.string().min(3).max(500),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid verified brand reference fields.' } });
      return;
    }
    try {
      const created = createBrandReference({
        ...parsed.data,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
      });
      res.status(201).json({ reference: created });
    } catch (err) {
      res.status(409).json({ error: { code: 'BRAND_REF_EXISTS', message: err instanceof Error ? err.message : 'Brand reference already exists.' } });
    }
  });

  router.post('/brand-references/:id/verify', requireAuth, requireRole(['admin']), (req: AuthedRequest, res) => {
    const parsed = z.object({ status: z.enum(['verified', 'revoked']) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Status must be verified or revoked.' } });
      return;
    }
    res.json(
      verifyBrandReference({
        referenceId: req.params.id,
        status: parsed.data.status,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
      })
    );
  });

  router.get('/impersonation/assessments', requireAuth, (req, res) => {
    const db = getDb();
    const indicatorId = req.query.indicatorId ? String(req.query.indicatorId) : null;
    const rows = indicatorId
      ? db
          .prepare(`
            SELECT ia.*, i.normalized_value as suspect_domain, vbr.brand_name, vbr.official_domain, vbr.reference_url, vbr.reference_title, vbr.source_note, vbr.is_synthetic as ref_is_synthetic
            FROM impersonation_assessments ia
            JOIN indicators i ON i.id = ia.indicator_id
            JOIN verified_brand_references vbr ON vbr.id = ia.reference_id
            WHERE ia.indicator_id = ?
            ORDER BY ia.created_at DESC
          `)
          .all(indicatorId)
      : db
          .prepare(`
            SELECT ia.*, i.normalized_value as suspect_domain, vbr.brand_name, vbr.official_domain, vbr.reference_url, vbr.reference_title, vbr.source_note, vbr.is_synthetic as ref_is_synthetic
            FROM impersonation_assessments ia
            JOIN indicators i ON i.id = ia.indicator_id
            JOIN verified_brand_references vbr ON vbr.id = ia.reference_id
            ORDER BY ia.created_at DESC
            LIMIT 80
          `)
          .all();
    res.json({ assessments: rows });
  });

  router.post('/impersonation/assessments', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z.object({ indicatorId: z.string().min(1), referenceId: z.string().optional() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'indicatorId is required.' } });
      return;
    }
    try {
      const assessment = assessWebsiteImpersonation({
        ...parsed.data,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
      });
      res.status(201).json({ assessment });
    } catch (err) {
      res.status(400).json({ error: { code: 'IMPERSONATION_ERROR', message: err instanceof Error ? err.message : 'Assessment failed.' } });
    }
  });

  router.post('/impersonation/assessments/:id/review', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({ humanStatus: z.enum(['confirmed_impersonation', 'inconclusive', 'no_impersonation']) })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid human review status.' } });
      return;
    }
    res.json(
      reviewImpersonationAssessment({
        assessmentId: req.params.id,
        humanStatus: parsed.data.humanStatus,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
      })
    );
  });

  // --- E04: Predictive Trends, Anomaly Detection & Honest Forecasting ---
  router.get('/analytics/trends', requireAuth, (req, res) => {
    const dim = String(req.query.dimension || 'date');
    const validDim = dim === 'indicator_type' || dim === 'location' ? dim : 'date';
    res.json(getPredictiveTrends({ dimension: validDim }));
  });

  router.get('/analytics/anomalies', requireAuth, (_req, res) => {
    const db = getDb();
    const alerts = db.prepare('SELECT * FROM anomaly_alerts ORDER BY created_at DESC LIMIT 40').all();
    res.json({ alerts });
  });

  router.post('/analytics/anomalies/run', requireAuth, requireRole(['investigator', 'reviewer', 'admin']), (req: AuthedRequest, res) => {
    res.json(runAnomalyDetection({ actorUserId: req.user!.id, actorUsername: req.user!.username }));
  });

  router.get('/analytics/forecasts', requireAuth, (_req, res) => {
    const db = getDb();
    const runs = db.prepare('SELECT * FROM forecast_runs ORDER BY created_at DESC LIMIT 20').all();
    res.json({ forecasts: runs });
  });

  router.post('/analytics/forecasts/run', requireAuth, requireRole(['investigator', 'reviewer', 'admin']), (req: AuthedRequest, res) => {
    const targetSeries = String(req.body?.targetSeries || 'daily_complaints');
    res.json(runPredictiveForecast({ targetSeries, actorUserId: req.user!.id, actorUsername: req.user!.username }));
  });

  // --- E05: Evidence Chain-of-Custody, Seal, Derived Copies & Export Manifests ---
  router.get('/evidence/exports', requireAuth, (_req, res) => {
    const db = getDb();
    const exportsList = db.prepare('SELECT * FROM evidence_exports ORDER BY created_at DESC LIMIT 50').all();
    res.json({ exports: exportsList });
  });

  router.post('/evidence/exports', requireAuth, requireRole(['investigator', 'reviewer', 'admin']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        evidenceIds: z.array(z.string()).optional(),
        caseId: z.string().nullable().optional(),
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid export request.' } });
      return;
    }
    const result = generateEvidenceExportManifest({
      evidenceIds: parsed.data.evidenceIds,
      caseId: parsed.data.caseId,
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
    });
    res.status(201).json(result);
  });

  router.get('/evidence/:id/custody', requireAuth, (req: AuthedRequest, res) => {
    if (req.query.logView === 'true') {
      recordEvidenceCustodyEvent({
        evidenceId: req.params.id,
        eventType: 'viewed',
        actorId: req.user!.id,
        actorUsername: req.user!.username,
        reason: 'Custody log inspected in Evidence Vault.',
      });
    }
    const data = getEvidenceCustody(req.params.id);
    if (!data.evidence) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Evidence item not found.' } });
      return;
    }
    res.json(data);
  });

  router.post('/evidence/:id/seal', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z.object({ reason: z.string().min(3).max(500).default('Legal preservation seal applied.') }).safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Provide a valid reason.' } });
      return;
    }
    try {
      res.json(
        sealEvidenceItem({
          evidenceId: req.params.id,
          reason: parsed.data.reason,
          actorUserId: req.user!.id,
          actorUsername: req.user!.username,
        })
      );
    } catch (err) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: err instanceof Error ? err.message : 'Not found.' } });
    }
  });

  router.post('/evidence/:id/derived', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        derivationType: z.enum(['redacted_copy', 'analyst_annotation']),
        note: z.string().min(3).max(2000),
        redactedText: z.string().max(10000).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Derivation type and analyst note are required.' } });
      return;
    }
    try {
      const derived = createDerivedEvidence({
        parentEvidenceId: req.params.id,
        derivationType: parsed.data.derivationType,
        note: parsed.data.note,
        redactedText: parsed.data.redactedText,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
      });
      res.status(201).json({ derived });
    } catch (err) {
      res.status(404).json({ error: { code: 'DERIVE_ERROR', message: err instanceof Error ? err.message : 'Could not create derived copy.' } });
    }
  });

  // --- E06: Digital Twin of a Fraud Campaign ---
  router.get('/campaigns', requireAuth, (_req, res) => {
    const db = getDb();
    const campaigns = db
      .prepare(`
        SELECT c.*,
          (SELECT COUNT(*) FROM campaign_memberships cm WHERE cm.campaign_id = c.id) as member_count,
          (SELECT COUNT(*) FROM campaign_hypotheses ch WHERE ch.campaign_id = c.id) as hypothesis_count
        FROM campaigns c
        ORDER BY c.updated_at DESC
      `)
      .all();
    res.json({ campaigns });
  });

  router.post('/campaigns/propose', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const created = proposeCampaignsFromCorrelations({ actorUserId: req.user!.id, actorUsername: req.user!.username });
    res.json({ proposedCampaigns: created });
  });

  router.post('/campaigns', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        title: z.string().min(3).max(160),
        summary: z.string().min(5).max(2000),
        indicatorIds: z.array(z.string()).default([]),
        initialHypothesis: z.string().max(1000).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Title and summary are required.' } });
      return;
    }
    const campaign = createManualCampaign({
      ...parsed.data,
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
    });
    res.status(201).json({ campaign });
  });

  router.get('/campaigns/:id', requireAuth, (req, res) => {
    const detail = getCampaignDetail(req.params.id);
    if (!detail) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Campaign not found.' } });
      return;
    }
    res.json(detail);
  });

  router.post('/campaigns/:id/members', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        indicatorId: z.string().min(1),
        membershipType: z.string().min(2).default('analyst_linked'),
        confidence: z.number().min(0).max(1).default(0.8),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Valid indicatorId required.' } });
      return;
    }
    try {
      const added = addCampaignMember({
        campaignId: req.params.id,
        ...parsed.data,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
      });
      res.status(201).json({ member: added });
    } catch (err) {
      res.status(400).json({ error: { code: 'MEMBER_ERROR', message: err instanceof Error ? err.message : 'Failed to add member.' } });
    }
  });

  router.post('/campaigns/:id/hypotheses', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        hypothesisText: z.string().min(5).max(1500),
        supportingEvidence: z.array(z.string()).default([]),
        contradictingEvidence: z.array(z.string()).default([]),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Hypothesis text required.' } });
      return;
    }
    const created = addCampaignHypothesis({
      campaignId: req.params.id,
      ...parsed.data,
      actorUserId: req.user!.id,
      actorUsername: req.user!.username,
    });
    res.status(201).json(created);
  });

  router.post('/campaigns/:id/split', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        memberIdsToSplit: z.array(z.string().min(1)).min(1),
        newTitle: z.string().min(3).max(160),
        reason: z.string().min(3).max(500),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Select members, newTitle, and reason.' } });
      return;
    }
    try {
      res.status(201).json(
        splitCampaign({
          sourceCampaignId: req.params.id,
          ...parsed.data,
          actorUserId: req.user!.id,
          actorUsername: req.user!.username,
        })
      );
    } catch (err) {
      res.status(400).json({ error: { code: 'SPLIT_ERROR', message: err instanceof Error ? err.message : 'Split failed.' } });
    }
  });

  router.post('/campaigns/:id/merge', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        targetCampaignId: z.string().min(1),
        reason: z.string().min(3).max(500),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'targetCampaignId and reason required.' } });
      return;
    }
    try {
      res.json(
        mergeCampaigns({
          sourceCampaignId: req.params.id,
          targetCampaignId: parsed.data.targetCampaignId,
          reason: parsed.data.reason,
          actorUserId: req.user!.id,
          actorUsername: req.user!.username,
        })
      );
    } catch (err) {
      res.status(400).json({ error: { code: 'MERGE_ERROR', message: err instanceof Error ? err.message : 'Merge failed.' } });
    }
  });

  router.post('/campaigns/:id/review', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        decision: z.enum(['analyst_confirmed', 'rejected', 'proposed']),
        confidence: z.number().min(0).max(1).optional(),
        note: z.string().max(1000).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Valid decision required.' } });
      return;
    }
    try {
      res.json(
        reviewCampaignStatus({
          campaignId: req.params.id,
          ...parsed.data,
          actorUserId: req.user!.id,
          actorUsername: req.user!.username,
        })
      );
    } catch (err) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: err instanceof Error ? err.message : 'Campaign not found.' } });
    }
  });

  // --- E07: Multilingual OCR & Extraction (EN / Tamil) ---
  router.get('/documents/ocr', requireAuth, (_req, res) => {
    const db = getDb();
    const assets = db
      .prepare(`
        SELECT da.*,
          (SELECT COUNT(*) FROM ocr_extractions oe WHERE oe.document_asset_id = da.id) as extraction_count
        FROM document_assets da
        ORDER BY da.created_at DESC
        LIMIT 80
      `)
      .all();
    res.json({ documents: assets });
  });

  router.post('/documents/ocr', requireAuth, requireRole(['investigator', 'reviewer']), upload.single('file'), async (req: AuthedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: { code: 'NO_FILE', message: 'Upload a PNG, JPG, SVG, PDF, or TXT document.' } });
      return;
    }
    try {
      const result = await processDocumentOcr({
        buffer: file.buffer,
        filename: file.originalname,
        mimeType: file.mimetype,
        caseId: req.body?.caseId ? String(req.body.caseId) : null,
        manualTranscriptHint: req.body?.manualTranscriptHint ? String(req.body.manualTranscriptHint) : undefined,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
      });
      res.status(201).json({ document: result });
    } catch (err) {
      res.status(400).json({ error: { code: 'OCR_ERROR', message: err instanceof Error ? err.message : 'OCR processing failed.' } });
    }
  });

  router.get('/documents/:id/ocr', requireAuth, (req, res) => {
    const detail = getOcrDocumentDetail(req.params.id);
    if (!detail) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'OCR document not found.' } });
      return;
    }
    res.json(detail);
  });

  router.post('/documents/:id/extractions/:extractionId/review', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        decision: z.enum(['approved', 'corrected', 'rejected']),
        correctedValue: z.string().max(300).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Valid decision required.' } });
      return;
    }
    try {
      res.json(
        reviewOcrExtraction({
          documentId: req.params.id,
          extractionId: req.params.extractionId,
          decision: parsed.data.decision,
          correctedValue: parsed.data.correctedValue,
          actorUserId: req.user!.id,
          actorUsername: req.user!.username,
        })
      );
    } catch (err) {
      res.status(404).json({ error: { code: 'OCR_REVIEW_ERROR', message: err instanceof Error ? err.message : 'Review failed.' } });
    }
  });

  // --- E08: Privacy-Preserving Geospatial Intelligence ---
  router.get('/geo/boundaries', requireAuth, (_req, res) => {
    res.json(APPROVED_TN_DISTRICTS_DATASET);
  });

  router.get('/geo/aggregates', requireAuth, (req, res) => {
    res.json(
      getGeospatialAggregates({
        adminLevel: req.query.adminLevel ? String(req.query.adminLevel) : 'district',
        category: req.query.category ? String(req.query.category) : 'all',
        periodStart: req.query.periodStart ? String(req.query.periodStart) : undefined,
        periodEnd: req.query.periodEnd ? String(req.query.periodEnd) : undefined,
      })
    );
  });

  // --- E09: Automated Investigation Timeline ---
  router.get('/timeline', requireAuth, (req, res) => {
    const events = getTimelineEvents({
      caseId: req.query.caseId ? String(req.query.caseId) : undefined,
      campaignId: req.query.campaignId ? String(req.query.campaignId) : undefined,
      indicatorId: req.query.indicatorId ? String(req.query.indicatorId) : undefined,
      eventType: req.query.eventType ? String(req.query.eventType) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 120,
    });
    res.json({ events });
  });

  router.get('/cases/:id/timeline', requireAuth, (req, res) => {
    res.json({ events: getTimelineEvents({ caseId: req.params.id, limit: 120 }) });
  });

  router.get('/campaigns/:id/timeline', requireAuth, (req, res) => {
    res.json({ events: getTimelineEvents({ campaignId: req.params.id, limit: 120 }) });
  });

  router.post('/timeline/events/:id/annotations', requireAuth, requireRole(['investigator', 'reviewer']), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        annotationType: z.enum(['analyst_note', 'time_correction', 'corroboration']),
        note: z.string().min(3).max(1500),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Annotation type and note required.' } });
      return;
    }
    try {
      const created = addTimelineAnnotation({
        timelineEventId: req.params.id,
        annotationType: parsed.data.annotationType,
        note: parsed.data.note,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
      });
      res.status(201).json({ annotation: created });
    } catch (err) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: err instanceof Error ? err.message : 'Timeline event not found.' } });
    }
  });

  // --- E10: Infrastructure Fingerprinting ---
  router.get('/infrastructure/fingerprints', requireAuth, (req, res) => {
    const db = getDb();
    const indicatorId = req.query.indicatorId ? String(req.query.indicatorId) : null;
    const fingerprints = indicatorId
      ? db
          .prepare('SELECT id, indicator_id, domain, provider, retrieval_time, validity_period, source_confidence, normalized_fingerprint_json, fingerprint_hash, created_at FROM infrastructure_fingerprints WHERE indicator_id = ? ORDER BY created_at DESC LIMIT 20')
          .all(indicatorId)
      : db
          .prepare('SELECT id, indicator_id, domain, provider, retrieval_time, validity_period, source_confidence, normalized_fingerprint_json, fingerprint_hash, created_at FROM infrastructure_fingerprints ORDER BY created_at DESC LIMIT 50')
          .all();
    res.json({ fingerprints });
  });

  router.post('/infrastructure/fingerprints/run', requireAuth, requireRole(['investigator', 'reviewer']), async (req: AuthedRequest, res) => {
    const parsed = z.object({ indicatorId: z.string().min(1), refreshEnrichment: z.boolean().default(false) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'indicatorId is required.' } });
      return;
    }
    try {
      const fp = await captureInfrastructureFingerprint({
        ...parsed.data,
        actorUserId: req.user!.id,
        actorUsername: req.user!.username,
      });
      res.status(201).json({ fingerprint: fp });
    } catch (err) {
      res.status(400).json({ error: { code: 'FINGERPRINT_ERROR', message: err instanceof Error ? err.message : 'Fingerprint failed.' } });
    }
  });

  router.get('/infrastructure/compare', requireAuth, (req, res) => {
    const leftId = String(req.query.leftId || '');
    const rightId = String(req.query.rightId || '');
    if (!leftId || !rightId) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'leftId and rightId query params are required.' } });
      return;
    }
    try {
      res.json(compareInfrastructureFingerprints(leftId, rightId));
    } catch (err) {
      res.status(404).json({ error: { code: 'COMPARE_ERROR', message: err instanceof Error ? err.message : 'Comparison failed.' } });
    }
  });

  return router;
}
