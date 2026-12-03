# Changelog

## 1.0.0 — Initial Complete Implementation
- Implemented local-first SQLite persistence (`server/db.ts`) with full NCRP, Case CoWork, Risk Engine, Evidence Vault, Monitoring, and Audit schemas.
- Implemented first-run account claim, `scrypt` password hashing, RBAC enforcement, and configurable inactivity screen lock.
- Implemented NCRP CSV/XLSX ingestion with column mapping, row-level error reporting, deterministic indicator extraction, and local correlation (exact, repeated, watchlist, and fuzzy look-alike).
- Implemented SSRF-protected safe website inspection, DNS/TLS/RDAP domain enrichment, payment mode analysis, and versioned 16-flag payment + website risk scoring.
- Implemented Case CoWork read-only folder intake, confirm-before-parse (CDR/IPDR/CAF/Bank), cross-case matching, and bilingual Tamil/English grounded chat assistant.
- Implemented evidence SHA-256 verification, human review workflow, interactive intelligence graph, monitoring alerts, and versioned PDF/DOCX/CSV/XLSX reports and Section 79(3)(b) draft notices.
