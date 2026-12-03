import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

// Load local .env if present; existing process.env overrides are preserved.
dotenv.config({ quiet: true });

export interface AppConfig {
  appEnv: 'development' | 'staging' | 'production' | 'test';
  appName: string;
  port: number;
  dataDir: string;
  dbPath: string;
  evidenceDir: string;
  outputsDir: string;
  maxUploadMb: number;
  maxUploadBytes: number;
  sessionSecret: string;
  sessionTtlMinutes: number;
  inactivityLockMinutes: number;
  ollamaBaseUrl: string | null;
  ollamaModel: string | null;
  ollamaTimeoutSeconds: number;
  ollamaTimeoutMs: number;
  rdapEnabled: boolean;
  dnsLookupEnabled: boolean;
  websiteInspectionEnabled: boolean;
  inspectionTimeoutMs: number;
  monitoringEnabled: boolean;
  ocrEnabled: boolean;
  ocrLanguages: string[];
  geospatialEnabled: boolean;
  geospatialMinAggregationCount: number;
  threatIntelEnabled: boolean;
  threatIntelFeedUrl: string | null;
  threatIntelConfigured: boolean;
  hostName: string;
  localModelName: string;
  localModelVersion: string;
  localModelLicense: string;
  localModelSha256: string;
  configuredKeysSummary: {
    hasEnvFile: boolean;
    hasOllamaConfig: boolean;
    hasThreatIntelFeed: boolean;
    hasSessionSecret: boolean;
  };
}

const strictBoolean = (defaultVal: boolean) =>
  z
    .string()
    .optional()
    .transform((val, ctx) => {
      if (val === undefined || val.trim() === '') return defaultVal;
      const norm = val.trim().toLowerCase();
      if (norm === 'true') return true;
      if (norm === 'false') return false;
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Must be "true" or "false"' });
      return z.NEVER;
    });

const optionalHttpUrl = z
  .string()
  .optional()
  .transform((val, ctx) => {
    if (!val || val.trim() === '') return null;
    const trimmed = val.trim();
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Must use http:// or https://' });
        return z.NEVER;
      }
      return trimmed.replace(/\/+$/, '');
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Must be a valid URL' });
      return z.NEVER;
    }
  });

const BaseEnvSchema = z.object({
  APP_ENV: z.enum(['development', 'staging', 'production', 'test']).optional().default('development'),
  APP_NAME: z.string().trim().min(1).max(120).optional().default('CyberSentinel AI'),
  PORT: z.coerce.number().int().min(1).max(65535).optional().default(3000),

  DATA_DIR: z.string().trim().min(1).optional(),
  EVIDENCE_STORAGE_PATH: z.string().trim().min(1).optional(),
  OUTPUT_STORAGE_PATH: z.string().trim().min(1).optional(),
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(500).optional().default(25),

  SESSION_SECRET: z.string().trim().min(32).optional(),
  ACCESS_TOKEN_EXPIRE_MINUTES: z.coerce.number().int().min(15).max(1440).optional().default(480),
  INACTIVITY_LOCK_MINUTES: z.coerce.number().int().min(1).max(1440).optional().default(15),

  OLLAMA_BASE_URL: optionalHttpUrl,
  OLLAMA_MODEL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : null)),
  OLLAMA_TIMEOUT_SECONDS: z.coerce.number().int().min(1).max(600).optional().default(120),

  RDAP_ENABLED: strictBoolean(false),
  DNS_LOOKUP_ENABLED: strictBoolean(false),
  WEBSITE_INSPECTION_ENABLED: strictBoolean(false),
  INSPECTION_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).optional().default(25000),
  MONITORING_ENABLED: strictBoolean(false),

  OCR_ENABLED: strictBoolean(false),
  OCR_LANGUAGES: z
    .string()
    .trim()
    .regex(/^[a-z]{3}(,[a-z]{3})*$/i, 'Comma-separated 3-letter ISO language codes expected (e.g. eng,tam)')
    .optional()
    .default('eng,tam'),

  GEOSPATIAL_ENABLED: strictBoolean(false),
  GEOSPATIAL_MIN_AGGREGATION_COUNT: z.coerce.number().int().min(2).max(1000).optional().default(5),

  THREAT_INTEL_ENABLED: strictBoolean(false),
  THREAT_INTEL_FEED_URL: optionalHttpUrl,
  THREAT_INTEL_API_KEY: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : null)),
});

const REQUIRED_RUNTIME_KEYS = [
  'APP_ENV',
  'APP_NAME',
  'DATA_DIR',
  'EVIDENCE_STORAGE_PATH',
  'OUTPUT_STORAGE_PATH',
  'MAX_UPLOAD_MB',
  'RDAP_ENABLED',
  'DNS_LOOKUP_ENABLED',
  'WEBSITE_INSPECTION_ENABLED',
  'INSPECTION_TIMEOUT_MS',
  'MONITORING_ENABLED',
  'INACTIVITY_LOCK_MINUTES',
  'OCR_ENABLED',
  'OCR_LANGUAGES',
  'GEOSPATIAL_ENABLED',
  'GEOSPATIAL_MIN_AGGREGATION_COUNT',
  'THREAT_INTEL_ENABLED',
] as const;

export function ensureStorageDirectories(dirs: { dataDir: string; evidenceDir: string; outputsDir: string }): void {
  for (const dir of [dirs.dataDir, dirs.evidenceDir, dirs.outputsDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function validateAndBuildConfig(
  rawEnv: Record<string, string | undefined>,
  options: { requireAllKeys?: boolean; rootDir?: string } = {}
): AppConfig {
  const rootDir = options.rootDir || process.cwd();

  if (options.requireAllKeys) {
    const missing = REQUIRED_RUNTIME_KEYS.filter((k) => !rawEnv[k] || String(rawEnv[k]).trim() === '');
    if (missing.length > 0) {
      throw new Error(`Missing required environment variable(s): ${missing.join(', ')}`);
    }
  }

  const parsed = BaseEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    // Report only failing variable names & rules — never raw secret values.
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || 'ENV'}: ${i.message}`);
    throw new Error(`Environment configuration validation failed (${issues.join('; ')})`);
  }

  const env = parsed.data;
  const dataDir = path.resolve(rootDir, env.DATA_DIR || './data');
  const evidenceDir = path.resolve(rootDir, env.EVIDENCE_STORAGE_PATH || path.join(dataDir, 'evidence'));
  const outputsDir = path.resolve(rootDir, env.OUTPUT_STORAGE_PATH || path.join(dataDir, 'outputs'));

  ensureStorageDirectories({ dataDir, evidenceDir, outputsDir });

  const ephemeralSecret = crypto.randomBytes(32).toString('hex');
  const localModelSpec = 'CyberSentinel-LocalAnalyst|2.0.0-offline|Apache-2.0|deterministic-bilingual-ta-en';
  const localModelSha256 = crypto.createHash('sha256').update(localModelSpec).digest('hex');

  return {
    appEnv: env.APP_ENV,
    appName: env.APP_NAME,
    port: env.PORT,
    dataDir,
    dbPath: path.join(dataDir, 'cybersentinel.db'),
    evidenceDir,
    outputsDir,
    maxUploadMb: env.MAX_UPLOAD_MB,
    maxUploadBytes: env.MAX_UPLOAD_MB * 1024 * 1024,
    sessionSecret: env.SESSION_SECRET || ephemeralSecret,
    sessionTtlMinutes: env.ACCESS_TOKEN_EXPIRE_MINUTES,
    inactivityLockMinutes: env.INACTIVITY_LOCK_MINUTES,
    ollamaBaseUrl: env.OLLAMA_BASE_URL,
    ollamaModel: env.OLLAMA_MODEL,
    ollamaTimeoutSeconds: env.OLLAMA_TIMEOUT_SECONDS,
    ollamaTimeoutMs: env.OLLAMA_TIMEOUT_SECONDS * 1000,
    rdapEnabled: env.RDAP_ENABLED,
    dnsLookupEnabled: env.DNS_LOOKUP_ENABLED,
    websiteInspectionEnabled: env.WEBSITE_INSPECTION_ENABLED,
    inspectionTimeoutMs: env.INSPECTION_TIMEOUT_MS,
    monitoringEnabled: env.MONITORING_ENABLED,
    ocrEnabled: env.OCR_ENABLED,
    ocrLanguages: env.OCR_LANGUAGES.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    geospatialEnabled: env.GEOSPATIAL_ENABLED,
    geospatialMinAggregationCount: env.GEOSPATIAL_MIN_AGGREGATION_COUNT,
    threatIntelEnabled: env.THREAT_INTEL_ENABLED,
    threatIntelFeedUrl: env.THREAT_INTEL_FEED_URL,
    threatIntelConfigured: Boolean(env.THREAT_INTEL_FEED_URL && env.THREAT_INTEL_API_KEY),
    hostName: os.hostname(),
    localModelName: 'CyberSentinel-LocalAnalyst',
    localModelVersion: '2.0.0-offline',
    localModelLicense: 'Apache-2.0 (Local Deterministic + Optional Ollama)',
    localModelSha256,
    configuredKeysSummary: {
      hasEnvFile: fs.existsSync(path.join(rootDir, '.env')),
      hasOllamaConfig: Boolean(env.OLLAMA_BASE_URL && env.OLLAMA_MODEL),
      hasThreatIntelFeed: Boolean(env.THREAT_INTEL_FEED_URL && env.THREAT_INTEL_API_KEY),
      hasSessionSecret: Boolean(env.SESSION_SECRET),
    },
  };
}

export const config: AppConfig = validateAndBuildConfig(process.env);
