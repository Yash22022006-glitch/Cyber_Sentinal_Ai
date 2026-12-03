import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import { config } from './config.ts';

let dbInstance: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!dbInstance) {
    dbInstance = new Database(config.dbPath);
    dbInstance.pragma('journal_mode = WAL');
    dbInstance.pragma('foreign_keys = ON');
    initializeSchema(dbInstance);
    seedDefaults(dbInstance);
  }
  return dbInstance;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

function initializeSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'investigator', 'reviewer', 'viewer')),
      is_active INTEGER NOT NULL DEFAULT 1,
      inactivity_minutes INTEGER NOT NULL DEFAULT 30,
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT UNIQUE NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS cases (
      id TEXT PRIMARY KEY,
      crime_number TEXT UNIQUE NOT NULL,
      incident_date TEXT NOT NULL,
      station TEXT NOT NULL,
      district TEXT NOT NULL,
      description TEXT NOT NULL,
      assigned_folder_label TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS case_files (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      file_type TEXT NOT NULL,
      detected_record_type TEXT NOT NULL,
      confirmed_record_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      status TEXT NOT NULL,
      error_reason TEXT,
      storage_path TEXT NOT NULL,
      import_summary_json TEXT,
      imported_at TEXT NOT NULL,
      FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS case_records (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      case_file_id TEXT NOT NULL,
      record_type TEXT NOT NULL,
      row_number INTEGER NOT NULL,
      page_number INTEGER,
      primary_identifier TEXT,
      secondary_identifier TEXT,
      record_timestamp TEXT,
      amount REAL,
      raw_json TEXT NOT NULL,
      is_ocr_extract INTEGER NOT NULL DEFAULT 0,
      ocr_confidence REAL,
      FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE,
      FOREIGN KEY (case_file_id) REFERENCES case_files(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_case_records_case ON case_records(case_id);
    CREATE INDEX IF NOT EXISTS idx_case_records_primary ON case_records(primary_identifier);
    CREATE INDEX IF NOT EXISTS idx_case_records_secondary ON case_records(secondary_identifier);

    CREATE TABLE IF NOT EXISTS case_chat_messages (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      language TEXT NOT NULL,
      content TEXT NOT NULL,
      citations_json TEXT NOT NULL,
      model_version TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_case ON case_chat_messages(case_id, created_at);

    CREATE TABLE IF NOT EXISTS complaint_imports (
      id TEXT PRIMARY KEY,
      original_filename TEXT NOT NULL,
      file_sha256 TEXT NOT NULL,
      imported_by TEXT NOT NULL,
      imported_at TEXT NOT NULL,
      total_rows INTEGER NOT NULL,
      successful_rows INTEGER NOT NULL,
      failed_rows INTEGER NOT NULL,
      status TEXT NOT NULL,
      column_mapping_json TEXT NOT NULL,
      error_summary_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS complaints (
      id TEXT PRIMARY KEY,
      complaint_id_external TEXT NOT NULL,
      import_id TEXT NOT NULL,
      case_id TEXT,
      source_row_number INTEGER NOT NULL,
      complaint_date TEXT,
      crime_additional_information TEXT NOT NULL,
      suspect_details TEXT,
      source_record_json TEXT NOT NULL,
      processing_status TEXT NOT NULL DEFAULT 'processed',
      is_synthetic INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (import_id) REFERENCES complaint_imports(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_complaints_ext ON complaints(complaint_id_external);

    CREATE TABLE IF NOT EXISTS indicators (
      id TEXT PRIMARY KEY,
      indicator_type TEXT NOT NULL,
      original_value TEXT NOT NULL,
      normalized_value TEXT NOT NULL,
      canonical_value TEXT,
      validation_status TEXT NOT NULL,
      extraction_method TEXT NOT NULL,
      confidence REAL NOT NULL,
      intel_status TEXT NOT NULL DEFAULT 'New',
      is_synthetic INTEGER NOT NULL DEFAULT 0,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(indicator_type, normalized_value)
    );

    CREATE INDEX IF NOT EXISTS idx_indicators_norm ON indicators(normalized_value);
    CREATE INDEX IF NOT EXISTS idx_indicators_type ON indicators(indicator_type);

    CREATE TABLE IF NOT EXISTS complaint_indicators (
      id TEXT PRIMARY KEY,
      complaint_id TEXT NOT NULL,
      indicator_id TEXT NOT NULL,
      source_field TEXT NOT NULL,
      source_excerpt TEXT NOT NULL,
      start_offset INTEGER,
      end_offset INTEGER,
      extraction_method TEXT NOT NULL,
      confidence REAL NOT NULL,
      FOREIGN KEY (complaint_id) REFERENCES complaints(id) ON DELETE CASCADE,
      FOREIGN KEY (indicator_id) REFERENCES indicators(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_ci_complaint ON complaint_indicators(complaint_id);
    CREATE INDEX IF NOT EXISTS idx_ci_indicator ON complaint_indicators(indicator_id);

    CREATE TABLE IF NOT EXISTS domain_observations (
      id TEXT PRIMARY KEY,
      indicator_id TEXT NOT NULL,
      source_name TEXT NOT NULL,
      observed_at TEXT NOT NULL,
      lookup_status TEXT NOT NULL,
      rdap_json TEXT,
      dns_json TEXT,
      ip_addresses_json TEXT,
      nameservers_json TEXT,
      mx_json TEXT,
      asn_json TEXT,
      hosting_json TEXT,
      tls_json TEXT,
      error_code TEXT,
      error_message TEXT,
      FOREIGN KEY (indicator_id) REFERENCES indicators(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS website_inspections (
      id TEXT PRIMARY KEY,
      indicator_id TEXT NOT NULL,
      requested_url TEXT NOT NULL,
      final_url TEXT,
      redirect_chain_json TEXT NOT NULL,
      inspected_at TEXT NOT NULL,
      status TEXT NOT NULL,
      http_status INTEGER,
      page_title TEXT,
      visible_text_excerpt TEXT,
      detected_elements_json TEXT NOT NULL,
      failure_reason TEXT,
      ssrf_policy_decision TEXT NOT NULL,
      worker_version TEXT NOT NULL,
      FOREIGN KEY (indicator_id) REFERENCES indicators(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS evidence_items (
      id TEXT PRIMARY KEY,
      case_id TEXT,
      complaint_id TEXT,
      indicator_id TEXT,
      inspection_id TEXT,
      evidence_type TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      acquired_at TEXT NOT NULL,
      source_url TEXT,
      acquisition_method TEXT NOT NULL,
      metadata_json TEXT NOT NULL,
      created_by TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS intelligence_sources (
      id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      source_type TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      configuration_json TEXT NOT NULL,
      trust_description TEXT NOT NULL,
      last_checked_at TEXT
    );

    CREATE TABLE IF NOT EXISTS intelligence_matches (
      id TEXT PRIMARY KEY,
      indicator_id TEXT NOT NULL,
      source_id TEXT,
      match_status TEXT NOT NULL,
      match_type TEXT NOT NULL,
      matched_value TEXT NOT NULL,
      reason TEXT NOT NULL,
      confidence REAL NOT NULL,
      source_reference TEXT NOT NULL,
      is_synthetic INTEGER NOT NULL DEFAULT 0,
      observed_at TEXT NOT NULL,
      FOREIGN KEY (indicator_id) REFERENCES indicators(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS indicator_relationships (
      id TEXT PRIMARY KEY,
      source_indicator_id TEXT NOT NULL,
      target_indicator_id TEXT NOT NULL,
      relationship_type TEXT NOT NULL,
      match_basis TEXT NOT NULL,
      evidence_reference TEXT NOT NULL,
      confidence REAL NOT NULL,
      observed_at TEXT NOT NULL,
      explanation TEXT NOT NULL,
      FOREIGN KEY (source_indicator_id) REFERENCES indicators(id) ON DELETE CASCADE,
      FOREIGN KEY (target_indicator_id) REFERENCES indicators(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payment_observations (
      id TEXT PRIMARY KEY,
      indicator_id TEXT NOT NULL,
      inspection_id TEXT,
      payment_mode TEXT NOT NULL,
      gateway_name TEXT,
      gateway_domain TEXT,
      public_identifier TEXT,
      beneficiary_visibility TEXT NOT NULL,
      gateway_authorized_state TEXT NOT NULL,
      extraction_source TEXT NOT NULL,
      confidence REAL NOT NULL,
      observed_at TEXT NOT NULL,
      details_json TEXT NOT NULL,
      FOREIGN KEY (indicator_id) REFERENCES indicators(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS risk_rules (
      id TEXT PRIMARY KEY,
      rule_key TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      assessment_type TEXT NOT NULL CHECK(assessment_type IN ('website', 'payment')),
      description TEXT NOT NULL,
      weight INTEGER NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      severity TEXT NOT NULL,
      version TEXT NOT NULL,
      conditions_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS risk_assessments (
      id TEXT PRIMARY KEY,
      indicator_id TEXT NOT NULL,
      assessment_type TEXT NOT NULL,
      ruleset_version TEXT NOT NULL,
      raw_score INTEGER NOT NULL,
      normalized_score INTEGER NOT NULL,
      red_flag_count INTEGER NOT NULL,
      applicable_criteria_count INTEGER NOT NULL,
      risk_level TEXT NOT NULL,
      explanation_json TEXT NOT NULL,
      assessed_at TEXT NOT NULL,
      FOREIGN KEY (indicator_id) REFERENCES indicators(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS risk_flags (
      id TEXT PRIMARY KEY,
      assessment_id TEXT NOT NULL,
      rule_id TEXT NOT NULL,
      evidence_item_id TEXT,
      detected INTEGER NOT NULL,
      confidence REAL NOT NULL,
      explanation TEXT NOT NULL,
      reviewer_status TEXT NOT NULL DEFAULT 'Pending',
      reviewer_remarks TEXT,
      FOREIGN KEY (assessment_id) REFERENCES risk_assessments(id) ON DELETE CASCADE,
      FOREIGN KEY (rule_id) REFERENCES risk_rules(id)
    );

    CREATE TABLE IF NOT EXISTS ai_classifications (
      id TEXT PRIMARY KEY,
      indicator_id TEXT NOT NULL,
      category TEXT NOT NULL,
      confidence REAL NOT NULL,
      model_name TEXT NOT NULL,
      model_version TEXT NOT NULL,
      explanation TEXT NOT NULL,
      evidence_references_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (indicator_id) REFERENCES indicators(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS human_reviews (
      id TEXT PRIMARY KEY,
      indicator_id TEXT NOT NULL,
      classification_id TEXT,
      reviewer_id TEXT NOT NULL,
      reviewer_name TEXT NOT NULL,
      decision TEXT NOT NULL,
      final_category TEXT NOT NULL,
      remarks TEXT NOT NULL,
      reviewed_at TEXT NOT NULL,
      FOREIGN KEY (indicator_id) REFERENCES indicators(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT,
      actor_username TEXT NOT NULL,
      computer_name TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      request_id TEXT NOT NULL,
      source_file_ref TEXT,
      model_version TEXT,
      details_json TEXT NOT NULL,
      previous_hash TEXT NOT NULL,
      event_hash TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_events(timestamp DESC);

    CREATE TABLE IF NOT EXISTS monitoring_jobs (
      id TEXT PRIMARY KEY,
      indicator_id TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      interval_minutes INTEGER NOT NULL DEFAULT 60,
      next_run_at TEXT NOT NULL,
      last_run_at TEXT,
      baseline_json TEXT NOT NULL,
      configuration_json TEXT NOT NULL,
      created_by TEXT NOT NULL,
      FOREIGN KEY (indicator_id) REFERENCES indicators(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS monitoring_observations (
      id TEXT PRIMARY KEY,
      monitoring_job_id TEXT NOT NULL,
      observed_at TEXT NOT NULL,
      observation_type TEXT NOT NULL,
      current_value_json TEXT NOT NULL,
      previous_value_json TEXT NOT NULL,
      change_detected INTEGER NOT NULL,
      evidence_item_id TEXT,
      FOREIGN KEY (monitoring_job_id) REFERENCES monitoring_jobs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      indicator_id TEXT NOT NULL,
      monitoring_observation_id TEXT,
      severity TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL,
      acknowledged_by TEXT,
      acknowledged_at TEXT,
      FOREIGN KEY (indicator_id) REFERENCES indicators(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS document_templates (
      id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      doc_type TEXT NOT NULL,
      body_template TEXT NOT NULL,
      version TEXT NOT NULL,
      is_system INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS generated_documents (
      id TEXT PRIMARY KEY,
      case_id TEXT,
      complaint_id TEXT,
      indicator_id TEXT,
      document_type TEXT NOT NULL,
      title TEXT NOT NULL,
      version INTEGER NOT NULL,
      template_version TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      model_version TEXT,
      generated_by TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      review_status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fraud_categories (
      id TEXT PRIMARY KEY,
      key TEXT UNIQUE NOT NULL,
      label TEXT NOT NULL,
      tamil_label TEXT NOT NULL,
      description TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS known_internal_watchlist (
      id TEXT PRIMARY KEY,
      indicator_type TEXT NOT NULL,
      normalized_value TEXT NOT NULL,
      status TEXT NOT NULL,
      category TEXT NOT NULL,
      reason TEXT NOT NULL,
      source_reference TEXT NOT NULL,
      is_synthetic INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(indicator_type, normalized_value)
    );

    -- E05: Evidence Vault Chain of Custody & Exports
    CREATE TABLE IF NOT EXISTS evidence_custody_events (
      id TEXT PRIMARY KEY,
      evidence_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      actor_id TEXT,
      actor_username TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      reason TEXT NOT NULL,
      event_metadata_redacted_json TEXT NOT NULL,
      previous_event_hash TEXT NOT NULL,
      event_hash TEXT NOT NULL,
      FOREIGN KEY (evidence_id) REFERENCES evidence_items(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_custody_evidence ON evidence_custody_events(evidence_id, occurred_at);

    CREATE TABLE IF NOT EXISTS evidence_exports (
      id TEXT PRIMARY KEY,
      case_id TEXT,
      requested_by TEXT NOT NULL,
      manifest_evidence_id TEXT,
      item_ids_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      export_status TEXT NOT NULL
    );

    -- E09: Automated Investigation Timeline
    CREATE TABLE IF NOT EXISTS timeline_events (
      id TEXT PRIMARY KEY,
      case_id TEXT,
      campaign_id TEXT,
      indicator_id TEXT,
      event_type TEXT NOT NULL,
      event_time TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      actor_type TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      object_type TEXT NOT NULL,
      object_id TEXT NOT NULL,
      source_ref TEXT,
      summary TEXT NOT NULL,
      details_redacted_json TEXT NOT NULL,
      audit_event_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_timeline_case ON timeline_events(case_id, event_time);
    CREATE INDEX IF NOT EXISTS idx_timeline_indicator ON timeline_events(indicator_id, event_time);
    CREATE INDEX IF NOT EXISTS idx_timeline_campaign ON timeline_events(campaign_id, event_time);

    CREATE TABLE IF NOT EXISTS timeline_annotations (
      id TEXT PRIMARY KEY,
      timeline_event_id TEXT NOT NULL,
      annotation_type TEXT NOT NULL DEFAULT 'analyst_note',
      note TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (timeline_event_id) REFERENCES timeline_events(id) ON DELETE CASCADE
    );

    -- E03: Website Impersonation & Brand References
    CREATE TABLE IF NOT EXISTS verified_brand_references (
      id TEXT PRIMARY KEY,
      brand_name TEXT NOT NULL,
      official_domain TEXT UNIQUE NOT NULL,
      reference_url TEXT NOT NULL,
      reference_title TEXT NOT NULL,
      reference_keywords_json TEXT NOT NULL,
      reference_capture_id TEXT,
      verification_status TEXT NOT NULL DEFAULT 'verified',
      verified_by TEXT NOT NULL,
      verified_at TEXT NOT NULL,
      source_note TEXT NOT NULL,
      is_synthetic INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS impersonation_assessments (
      id TEXT PRIMARY KEY,
      indicator_id TEXT NOT NULL,
      website_observation_id TEXT,
      reference_id TEXT NOT NULL,
      domain_similarity REAL NOT NULL,
      text_similarity REAL NOT NULL,
      visual_similarity REAL NOT NULL,
      layout_similarity REAL NOT NULL,
      overall_similarity REAL NOT NULL,
      signals_json TEXT NOT NULL,
      evidence_excerpts_json TEXT NOT NULL,
      uncertainties_json TEXT NOT NULL,
      recommendation TEXT NOT NULL,
      human_status TEXT NOT NULL DEFAULT 'pending',
      reviewed_by TEXT,
      reviewed_at TEXT,
      model_version TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (indicator_id) REFERENCES indicators(id) ON DELETE CASCADE,
      FOREIGN KEY (reference_id) REFERENCES verified_brand_references(id) ON DELETE CASCADE
    );

    -- E10: Advanced Infrastructure Fingerprinting
    CREATE TABLE IF NOT EXISTS infrastructure_fingerprints (
      id TEXT PRIMARY KEY,
      indicator_id TEXT NOT NULL,
      domain TEXT NOT NULL,
      provider TEXT NOT NULL,
      retrieval_time TEXT NOT NULL,
      validity_period TEXT NOT NULL,
      source_confidence REAL NOT NULL,
      raw_observation_json TEXT NOT NULL,
      normalized_fingerprint_json TEXT NOT NULL,
      fingerprint_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (indicator_id) REFERENCES indicators(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_infra_fp_indicator ON infrastructure_fingerprints(indicator_id, retrieval_time DESC);

    -- E06: Campaign Digital Twin
    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      hypothesis_status TEXT NOT NULL DEFAULT 'proposed',
      confidence REAL NOT NULL DEFAULT 0.5,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      is_synthetic INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS campaign_memberships (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      indicator_id TEXT,
      entity_label TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      membership_type TEXT NOT NULL,
      confidence REAL NOT NULL,
      evidence_refs_json TEXT NOT NULL,
      human_status TEXT NOT NULL DEFAULT 'proposed',
      added_by TEXT NOT NULL,
      added_at TEXT NOT NULL,
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS campaign_hypotheses (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      hypothesis_text TEXT NOT NULL,
      supporting_evidence_json TEXT NOT NULL,
      contradicting_evidence_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS campaign_change_events (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      details_json TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
    );

    -- E07: Multilingual OCR & Extraction
    CREATE TABLE IF NOT EXISTS document_assets (
      id TEXT PRIMARY KEY,
      case_id TEXT,
      evidence_id TEXT,
      document_type TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      page_count INTEGER NOT NULL DEFAULT 1,
      language_detected TEXT NOT NULL,
      language_confidence REAL NOT NULL,
      ocr_engine TEXT NOT NULL,
      ocr_engine_version TEXT NOT NULL,
      processing_status TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ocr_pages (
      id TEXT PRIMARY KEY,
      document_asset_id TEXT NOT NULL,
      page_number INTEGER NOT NULL,
      extracted_text TEXT NOT NULL,
      render_ref TEXT,
      language TEXT NOT NULL,
      confidence REAL NOT NULL,
      FOREIGN KEY (document_asset_id) REFERENCES document_assets(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ocr_extractions (
      id TEXT PRIMARY KEY,
      document_asset_id TEXT NOT NULL,
      page_number INTEGER NOT NULL,
      indicator_id TEXT,
      indicator_type TEXT NOT NULL,
      bounding_box_json TEXT NOT NULL,
      raw_text TEXT NOT NULL,
      normalised_candidate TEXT NOT NULL,
      confidence REAL NOT NULL,
      review_status TEXT NOT NULL DEFAULT 'pending',
      corrected_value TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      FOREIGN KEY (document_asset_id) REFERENCES document_assets(id) ON DELETE CASCADE
    );

    -- E02: AI Investigation Copilot
    CREATE TABLE IF NOT EXISTS copilot_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      case_scope_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      closed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS copilot_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      content_redacted TEXT NOT NULL,
      model_name TEXT,
      prompt_version TEXT,
      uncertainties_json TEXT NOT NULL DEFAULT '[]',
      safety_status TEXT NOT NULL DEFAULT 'grounded',
      flagged_unsupported INTEGER NOT NULL DEFAULT 0,
      flag_reason TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES copilot_sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS copilot_citations (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      source_label TEXT NOT NULL,
      excerpt_hash TEXT NOT NULL,
      citation_order INTEGER NOT NULL,
      FOREIGN KEY (message_id) REFERENCES copilot_messages(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS copilot_tool_runs (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      message_id TEXT,
      tool_name TEXT NOT NULL,
      input_summary_redacted TEXT NOT NULL,
      output_ref TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES copilot_sessions(id) ON DELETE CASCADE
    );

    -- E04 & E08: Predictive Trends, Anomalies & Geospatial Aggregates
    CREATE TABLE IF NOT EXISTS trend_aggregates (
      id TEXT PRIMARY KEY,
      dimension TEXT NOT NULL,
      dimension_value TEXT NOT NULL,
      window_start TEXT NOT NULL,
      window_end TEXT NOT NULL,
      count INTEGER NOT NULL,
      suppression_status TEXT NOT NULL,
      generated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS anomaly_alerts (
      id TEXT PRIMARY KEY,
      dimension TEXT NOT NULL,
      dimension_value TEXT NOT NULL,
      baseline_window TEXT NOT NULL,
      observed_window TEXT NOT NULL,
      observed_value REAL NOT NULL,
      expected_range_json TEXT NOT NULL,
      anomaly_score REAL NOT NULL,
      explanation_json TEXT NOT NULL,
      model_version TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS forecast_runs (
      id TEXT PRIMARY KEY,
      target_series TEXT NOT NULL,
      training_window TEXT NOT NULL,
      model_version TEXT NOT NULL,
      status TEXT NOT NULL,
      metrics_json TEXT NOT NULL,
      forecast_json TEXT NOT NULL,
      limitations TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS geo_aggregates (
      id TEXT PRIMARY KEY,
      admin_level TEXT NOT NULL,
      admin_code TEXT NOT NULL,
      admin_name TEXT NOT NULL,
      category TEXT NOT NULL,
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      count INTEGER NOT NULL,
      suppressed INTEGER NOT NULL,
      dataset_version TEXT NOT NULL,
      generated_at TEXT NOT NULL
    );
  `);

  runAdditiveMigrations(db);
}

function ensureColumn(db: Database.Database, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function runAdditiveMigrations(db: Database.Database): void {
  ensureColumn(db, 'complaints', 'location_admin_code', 'TEXT');
  ensureColumn(db, 'complaints', 'location_text', 'TEXT');
  ensureColumn(db, 'complaints', 'location_provenance', "TEXT DEFAULT 'complaint_record'");

  ensureColumn(db, 'evidence_items', 'parent_evidence_id', 'TEXT');
  ensureColumn(db, 'evidence_items', 'sensitivity', "TEXT DEFAULT 'case_restricted'");
  ensureColumn(db, 'evidence_items', 'tool_version', "TEXT DEFAULT 'CyberSentinel/2.0'");
  ensureColumn(db, 'evidence_items', 'sealed_at', 'TEXT');
  ensureColumn(db, 'evidence_items', 'is_synthetic', 'INTEGER NOT NULL DEFAULT 0');

  ensureColumn(db, 'indicator_relationships', 'match_kind', "TEXT NOT NULL DEFAULT 'deterministic'");
  ensureColumn(db, 'indicator_relationships', 'source_type', "TEXT DEFAULT 'correlation_engine'");
  ensureColumn(db, 'indicator_relationships', 'human_status', "TEXT NOT NULL DEFAULT 'pending'");
  ensureColumn(db, 'indicator_relationships', 'reviewed_by', 'TEXT');
  ensureColumn(db, 'indicator_relationships', 'reviewed_at', 'TEXT');
}

function seedDefaults(db: Database.Database): void {
  const now = new Date().toISOString();

  const ruleCount = (db.prepare('SELECT COUNT(*) as c FROM risk_rules').get() as { c: number }).c;
  if (ruleCount === 0) {
    const insertRule = db.prepare(`
      INSERT INTO risk_rules (id, rule_key, name, category, assessment_type, description, weight, enabled, severity, version, conditions_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, '2026.1.0', ?)
    `);

    const defaultRules: Array<[string, string, string, 'website' | 'payment', string, number, string, Record<string, unknown>]> = [
      // Website / Domain / Intel rules
      ['DOM_RECENT_REG', 'Recently Registered Domain (< 90 days)', 'Domain & Infrastructure', 'website', 'Domain registration age is less than 90 days or newly observed.', 20, 'high', { maxAgeDays: 90 }],
      ['DOM_RDAP_PRIVACY', 'Registration Data Unavailable / Privacy Protected', 'Domain & Infrastructure', 'website', 'Contextual indicator: RDAP registration details unavailable or redacted.', 8, 'low', {}],
      ['DOM_LOOKALIKE', 'Look-alike / Typosquatting Domain Match', 'Domain & Infrastructure', 'website', 'Domain closely resembles a known banking, government, or commercial brand.', 25, 'critical', {}],
      ['DOM_SHARED_INFRA', 'Shared Infrastructure with Reported Entities', 'Domain & Infrastructure', 'website', 'Shares resolved IP, nameserver, or TLS pattern with other reported indicators.', 15, 'medium', {}],
      ['DOM_BLACKLIST_MATCH', 'Blacklist or Watchlist Intelligence Match', 'Intelligence Correlation', 'website', 'Matched in configured local watchlist or threat intelligence feed.', 30, 'critical', {}],
      ['WEB_IMPERSONATION', 'Government / Bank / Financial Impersonation Claims', 'Website Content', 'website', 'Public text contains claims impersonating RBI, SBI, Police, Customs, or KYC desks.', 25, 'critical', {}],
      ['WEB_UNREALISTIC_OFFERS', 'Unrealistic Returns or Urgent Payment Demands', 'Website Content', 'website', 'Contains guaranteed profit, doubled returns, or urgent fee demands.', 18, 'high', {}],
      ['WEB_CREDENTIAL_HARVEST', 'Login / Sensitive Credential Collection Form', 'Website Content', 'website', 'Public page captures passwords, OTPs, PINs, or Aadhaar/PAN details.', 20, 'high', {}],
      ['WEB_SUSPICIOUS_REDIRECT', 'Suspicious Multi-Hop or Off-Domain Redirect', 'Website Content', 'website', 'Requested URL redirects across domains to an unverified landing page.', 14, 'medium', {}],
      ['INTEL_REPEATED_COMPLAINT', 'Multiple Prior NCRP Complaints Linked', 'Intelligence Correlation', 'website', 'Indicator appears across multiple independent complaint records.', 20, 'high', {}],

      // All 16 Payment Mode & Infrastructure Red Flags (R07 / R08)
      ['PAY_01_ANONYMOUS', 'Anonymous Transfer Mechanism Requested', 'Payment Mode', 'payment', 'Requests transfer via unverified anonymous wallet or bearer voucher.', 18, 'high', {}],
      ['PAY_02_PERSONAL_FOR_BIZ', 'Personal Bank Account Used for Commercial Claims', 'Payment Mode', 'payment', 'Individual savings account or personal UPI handle used on an alleged corporate portal.', 20, 'high', {}],
      ['PAY_03_THIRD_PARTY_ACCT', 'Unrelated Third-Party Account Listed', 'Payment Mode', 'payment', 'Beneficiary name or bank reference does not match claimed merchant.', 18, 'high', {}],
      ['PAY_04_UPI_MISMATCH', 'UPI ID Inconsistent with Claimed Entity', 'Payment Mode', 'payment', 'Publicly visible UPI handle naming pattern diverges from claimed brand/domain.', 20, 'high', {}],
      ['PAY_05_MULTIPLE_UPI', 'Multiple Unrelated UPI IDs or Accounts', 'Payment Mode', 'payment', 'Two or more distinct UPI handles or bank accounts detected on the same resource.', 18, 'high', {}],
      ['PAY_06_UNKNOWN_PAY_LINK', 'Payment Link Redirects to Unknown Domain', 'Payment Infrastructure', 'payment', 'Payment button/link routes to an unrelated or suspicious external domain.', 16, 'high', {}],
      ['PAY_07_UNIDENTIFIED_GW', 'Suspicious or Unidentified Payment Gateway', 'Payment Infrastructure', 'payment', 'Custom checkout endpoint without verifiable RBI-authorised aggregator identity.', 15, 'medium', {}],
      ['PAY_08_UNAUTH_GW_VERIFY', 'Potentially Unauthorised Gateway Integration (Requires Verification)', 'Payment Infrastructure', 'payment', 'Gateway integration requires verification against authorised aggregator list.', 12, 'medium', {}],
      ['PAY_09_GW_DOMAIN_MISMATCH', 'Gateway / Merchant Domain Mismatch', 'Payment Infrastructure', 'payment', 'Payment interface domain does not align with the inspected website domain.', 15, 'medium', {}],
      ['PAY_10_OFFSITE_PAY_PAGE', 'Payment Page Hosted on Suspicious External Domain', 'Payment Infrastructure', 'payment', 'Checkout page hosted on a separate unverified or recently observed domain.', 16, 'high', {}],
      ['PAY_11_CRYPTO_ONLY', 'Cryptocurrency / Virtual Asset Only Payment', 'Payment Mode', 'payment', 'Requests USDT, BTC, ETH, or wallet transfer exclusively.', 22, 'critical', {}],
      ['PAY_12_GIFTCARD', 'Gift Card or Voucher Payment Request', 'Payment Mode', 'payment', 'Asks victims to pay via prepaid gift cards or redeem codes.', 22, 'critical', {}],
      ['PAY_13_OPAQUE_QR', 'QR Beneficiary Not Identifiable from Public Info', 'Payment Mode', 'payment', 'Public QR code/UPI reference lacks verifiable merchant identity.', 12, 'medium', {}],
      ['PAY_14_MODE_MISMATCH', 'Payment Mode Inconsistent with Claimed Business', 'Payment Mode', 'payment', 'Claimed regulated bank/govt entity requesting peer-to-peer wallet/UPI transfer.', 16, 'high', {}],
      ['PAY_15_ROTATING_IDS', 'Repeated Changes in Payment Identifiers', 'Payment Infrastructure', 'payment', 'Monitoring or multi-complaint history shows rotating UPI IDs or bank accounts.', 20, 'high', {}],
      ['PAY_16_EMBEDDED_IMAGE_PAY', 'Payment Details Embedded in Image/Text Outside Gateway', 'Payment Infrastructure', 'payment', 'Account/UPI details displayed as plain text or image rather than standard checkout.', 14, 'medium', {}],
    ];

    for (const [key, name, cat, atype, desc, weight, sev, cond] of defaultRules) {
      insertRule.run(crypto.randomUUID(), key, name, cat, atype, desc, weight, sev, JSON.stringify(cond));
    }
  }

  const catCount = (db.prepare('SELECT COUNT(*) as c FROM fraud_categories').get() as { c: number }).c;
  if (catCount === 0) {
    const insertCat = db.prepare(`INSERT INTO fraud_categories (id, key, label, tamil_label, description) VALUES (?, ?, ?, ?, ?)`);
    const cats: Array<[string, string, string, string]> = [
      ['phishing', 'Phishing / Credential Harvesting', 'ஃபிஷிங் / தரவு திருட்டு', 'Deceptive page capturing passwords, OTPs, or banking credentials.'],
      ['fake_website', 'Fake Website', 'போலி இணையதளம்', 'Fraudulent website created to deceive victims.'],
      ['impersonation', 'Entity Impersonation', 'ஆள்மாறாட்டம்', 'Impersonating police, telecom, customs, or officials.'],
      ['fake_government', 'Fake Government Portal', 'போலி அரசு தளம்', 'Impersonating central or state government schemes/portals.'],
      ['fake_banking', 'Fake Banking / Financial', 'போலி வங்கி / நிதி தளம்', 'Impersonating banks, KYC updates, or RBI notices.'],
      ['fake_investment', 'Fake Investment / Trading', 'போலி முதலீட்டு / வர்த்தக மோசடி', 'Promising guaranteed high returns or fake stock/forex trading.'],
      ['fake_loan', 'Fake Loan App / Portal', 'போலி கடன் செயலி / தளம்', 'Advance-fee loan scam or predatory fake lending portal.'],
      ['fake_job', 'Fake Job / Recruitment', 'போலி வேலைவாய்ப்பு மோசடி', 'Task scam or fake recruitment charging registration fees.'],
      ['fake_ecommerce', 'Fake E-Commerce / Shopping', 'போலி மின்-வணிகம்', 'Non-delivery shopping site collecting UPI/card payments.'],
      ['fake_customer_care', 'Fake Customer Care / Support', 'போலி வாடிக்கையாளர் சேவை', 'Fraudulent helpline numbers or remote-access support scams.'],
      ['crypto_scam', 'Cryptocurrency / Virtual Asset Scam', 'கிரிப்டோகரன்சி மோசடி', 'Fraudulent wallet transfers or fake crypto investment platforms.'],
      ['fraudulent_payment', 'Fraudulent Payment Collection', 'மோசடி கட்டண வசூல்', 'Suspicious UPI/payment link collection infrastructure.'],
      ['gambling_betting', 'Illegal Gambling / Betting', 'சட்டவிரோத சூதாட்டம்', 'Unauthorised online betting or gambling portal.'],
      ['malware_download', 'Malware / Malicious APK Download', 'தீம்பொருள் / போலி APK', 'Distributing malicious APK or executable payloads.'],
      ['suspicious_undetermined', 'Suspicious / Category Undetermined', 'சந்தேகத்திற்குரியது / வகைப்படுத்தப்படாதது', 'Requires further investigator examination before final category.'],
      ['benign_legitimate', 'Benign / Legitimate', 'சட்டபூர்வமான / பாதுகாப்பானது', 'Verified legitimate service or false positive.'],
    ];
    for (const [k, l, tl, d] of cats) {
      insertCat.run(crypto.randomUUID(), k, l, tl, d);
    }
  }

  const srcCount = (db.prepare('SELECT COUNT(*) as c FROM intelligence_sources').get() as { c: number }).c;
  if (srcCount === 0) {
    const insertSrc = db.prepare(`
      INSERT INTO intelligence_sources (id, name, source_type, enabled, configuration_json, trust_description, last_checked_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertSrc.run(
      crypto.randomUUID(),
      'Local CyberSentinel Intelligence DB',
      'internal_db',
      1,
      JSON.stringify({ mode: 'local_sqlite' }),
      'Exact and fuzzy correlation against locally ingested complaints, indicators, and internal watchlists.',
      now
    );
    insertSrc.run(
      crypto.randomUUID(),
      'Synthetic Demo Threat Watchlist',
      'synthetic_watchlist',
      1,
      JSON.stringify({ synthetic: true, label: 'SYNTHETIC_DEMO_ONLY' }),
      'Controlled synthetic watchlist entries for demonstration and validation only.',
      now
    );
    insertSrc.run(
      crypto.randomUUID(),
      'Authorised External Threat Intel Feed (Unconfigured)',
      'external_connector',
      0,
      JSON.stringify({ configured: false, endpoint: null }),
      'Connector slot for authorised CERT-In / I4C / MISP feed. Shows Not Checked until configured.',
      null
    );
  }

  const tplCount = (db.prepare('SELECT COUNT(*) as c FROM document_templates').get() as { c: number }).c;
  if (tplCount === 0) {
    const insertTpl = db.prepare(`
      INSERT INTO document_templates (id, name, doc_type, body_template, version, is_system, created_by, created_at)
      VALUES (?, ?, ?, ?, '1.0', 1, 'system', ?)
    `);
    insertTpl.run(
      crypto.randomUUID(),
      'Section 79(3)(b) IT Act Draft Notice',
      'section_79_notice',
      `DRAFT — REQUIRES AUTHORISED LEGAL/OFFICER REVIEW\n\nNOTICE UNDER SECTION 79(3)(b) OF THE INFORMATION TECHNOLOGY ACT, 2000\nCase / Complaint Reference: {{case_number}}\nStation / Unit: {{station}}, {{district}}\nDate: {{date}}\n\nTo,\nThe Nodal Officer / Grievance Officer,\n{{recipient_entity}}\n\nSubject: Intimation regarding unlawful digital resource ({{indicator_value}}) linked to cybercrime investigation.\n\n1. Verified Classification: {{verified_category}}\n2. Observed Indicator: {{indicator_value}} (Final URL: {{final_url}})\n3. Evidence SHA-256 Reference: {{evidence_hash}}\n4. Investigator Remarks: {{remarks}}\n\nThis draft notice is populated solely from human-verified records and requires review and signature by the Authorised Officer / Legal Cell before issuance.\n\nAuthorised Reviewing Officer: {{officer_name}}`,
      now
    );
    insertTpl.run(
      crypto.randomUUID(),
      'Telecom Nodal Officer Request Letter (CDR/CAF)',
      'telecom_letter',
      `OFFICIAL REQUEST FOR SUBSCRIBER & CALL DETAIL RECORDS (U/S 94 BNSS / 91 CrPC)\nCase / Crime Number: {{case_number}}\nPolice Station: {{station}}, {{district}}\nDate: {{date}}\n\nTo,\nThe Nodal Officer,\n{{recipient_entity}}\n\nSubject: Request for CDR, Tower Location, and CAF details for mobile number {{target_number}} for period {{date_range}}.\n\nSir/Madam,\nIn connection with the investigation of {{case_number}} ({{case_description}}), please provide certified CDR, IPDR, and KYC/CAF records for the above identifier.\n\nInvestigating Officer: {{officer_name}}`,
      now
    );
    insertTpl.run(
      crypto.randomUUID(),
      'Bank Nodal Officer Transaction & Freeze Request',
      'bank_letter',
      `OFFICIAL REQUEST FOR BANK STATEMENT & ACCOUNT DETAILS (U/S 94 BNSS)\nCase / Crime Number: {{case_number}}\nPolice Station: {{station}}, {{district}}\nDate: {{date}}\n\nTo,\nThe Nodal Officer,\n{{recipient_entity}}\n\nSubject: Request for KYC, statement of account, and transaction trail for Account / UPI {{account_or_upi}} ({{date_range}}).\n\nSir/Madam,\nDuring the investigation of {{case_number}}, the above account/UPI reference was identified in case records. Kindly furnish certified KYC, IP logs, and transaction ledger.\n\nInvestigating Officer: {{officer_name}}`,
      now
    );
    insertTpl.run(
      crypto.randomUUID(),
      'Formal Email Draft to Service Provider',
      'email_draft',
      `Subject: Urgent Cybercrime Investigation Request — Crime No. {{case_number}} ({{station}})\n\nDear Nodal Officer ({{recipient_entity}}),\n\nWith reference to {{case_number}} registered at {{station}}, {{district}}, please furnish relevant subscriber/transaction logs for {{target_identifier}} for the period {{date_range}}.\n\nDetails: {{remarks}}\n\nRegards,\n{{officer_name}}\n{{station}}, {{district}}`,
      now
    );
  }

  const insertSet = db.prepare(`INSERT OR IGNORE INTO system_settings (key, value_json, updated_by, updated_at) VALUES (?, ?, 'system', ?)`);
  insertSet.run('inactivity_lock_minutes', JSON.stringify(config.inactivityLockMinutes), now);
  insertSet.run('ocr_confidence_threshold', JSON.stringify(0.75), now);
  insertSet.run('call_bank_window_minutes', JSON.stringify(30), now);
  insertSet.run('risk_thresholds', JSON.stringify({ low: 25, medium: 50, high: 75 }), now);
  insertSet.run('ruleset_version', JSON.stringify('2026.1.0'), now);
  insertSet.run('geospatial_min_aggregation_count', JSON.stringify(config.geospatialMinAggregationCount), now);
  insertSet.run('evidence_retention_days', JSON.stringify(365), now);
  insertSet.run('ocr_languages', JSON.stringify(config.ocrLanguages), now);

  const brandCount = (db.prepare('SELECT COUNT(*) as c FROM verified_brand_references').get() as { c: number }).c;
  if (brandCount === 0) {
    const insertBrand = db.prepare(`
      INSERT OR IGNORE INTO verified_brand_references (
        id, brand_name, official_domain, reference_url, reference_title, reference_keywords_json,
        reference_capture_id, verification_status, verified_by, verified_at, source_note, is_synthetic, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, 'verified', 'system_seed', ?, ?, ?, ?)
    `);
    const refs: Array<[string, string, string, string, string[], string, number]> = [
      [
        'State Bank of India (Official Reference)',
        'sbi.co.in',
        'https://sbi.co.in',
        'State Bank of India - Personal Banking & Official Portal',
        ['sbi', 'state bank', 'yono', 'onlinesbi', 'kyc', 'netbanking'],
        'Authorised reference domain for banking impersonation checks (synthetic demo reference).',
        1,
      ],
      [
        'Tamil Nadu Police Cyber Wing (Official Reference)',
        'tnpolice.gov.in',
        'https://tnpolice.gov.in',
        'Tamil Nadu Police - Citizen Services & Cyber Crime Portal',
        ['tnpolice', 'tamil nadu police', 'cyber crime', 'verification', 'helpline'],
        'Authorised reference domain for law-enforcement impersonation checks (synthetic demo reference).',
        1,
      ],
      [
        'Reserve Bank of India (Official Reference)',
        'rbi.org.in',
        'https://rbi.org.in',
        'Reserve Bank of India - Central Bank Official Notices',
        ['rbi', 'reserve bank', 'regulatory', 'kyc', 'guidelines'],
        'Authorised reference domain for regulatory impersonation checks (synthetic demo reference).',
        1,
      ],
      [
        'HDFC Bank (Official Reference)',
        'hdfcbank.com',
        'https://hdfcbank.com',
        'HDFC Bank Personal & NetBanking Portal',
        ['hdfc', 'hdfcbank', 'netbanking', 'credit card', 'kyc'],
        'Authorised reference domain for banking look-alike checks (synthetic demo reference).',
        1,
      ],
    ];
    for (const [bName, oDom, rUrl, rTitle, rKw, note, isSyn] of refs) {
      insertBrand.run(crypto.randomUUID(), bName, oDom, rUrl, rTitle, JSON.stringify(rKw), now, note, isSyn, now);
    }
  }
}
