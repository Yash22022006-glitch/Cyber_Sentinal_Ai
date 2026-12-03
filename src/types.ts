export type UserRole = 'admin' | 'investigator' | 'reviewer' | 'viewer';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  inactivityMinutes: number;
}

export type NavSection =
  | 'overview'
  | 'cases'
  | 'copilot'
  | 'ncrp'
  | 'indicators'
  | 'investigation'
  | 'campaigns'
  | 'impersonation_ocr'
  | 'graph'
  | 'evidence'
  | 'analytics_geo'
  | 'review'
  | 'monitoring'
  | 'reports'
  | 'config_status'
  | 'governance';

export type UiLang = 'en' | 'ta';

export type IntegrationStatusValue = 'Enabled' | 'Disabled' | 'Not Configured' | 'Unavailable';

export interface IntegrationStatusItem {
  key: string;
  name: string;
  category: string;
  configuredFlag: string;
  runtimeStatus: IntegrationStatusValue;
  securityControlsVerified: boolean;
  verificationMethod: string;
  detail: string;
  checkedAt: string;
}

export interface SystemConfigStatusResponse {
  checkedAt: string;
  runtimeSummary: {
    appEnv: string;
    appName: string;
    maxUploadMb: number;
    inactivityLockMinutes: number;
    inspectionTimeoutMs: number;
    ollamaModelConfigured: string | null;
    ollamaTimeoutSeconds: number;
    ocrLanguages: string[];
    geospatialMinAggregationCount: number;
    storageWritable: boolean;
    databaseHealthy: boolean;
    envFileLoaded: boolean;
  };
  counts: {
    Enabled: number;
    Disabled: number;
    'Not Configured': number;
    Unavailable: number;
  };
  integrations: IntegrationStatusItem[];
  verificationStatement: string;
}

export interface SystemFeaturesHealth {
  rdapEnabled: boolean;
  dnsLookupEnabled: boolean;
  websiteInspectionEnabled: boolean;
  monitoringEnabled: boolean;
  ocrEnabled: boolean;
  geospatialEnabled: boolean;
  threatIntelEnabled: boolean;
  maxUploadMb: number;
  inactivityLockMinutes: number;
}

export interface ApiErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
    missingFields?: string[];
  };
}

