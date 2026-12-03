# CyberSentinel AI

Local-first cyber patrolling, NCRP complaint intelligence, bilingual (Tamil & English) investigation workspace, and CyberSentinel v2.0 decision-support platform.

## Prerequisites
- Node.js 22+
- npm 10+
- Optional: local Ollama daemon (`http://localhost:11434`, e.g., `qwen2.5:3b`) if using external local LLM weights alongside the built-in offline grounded analyst/copilot.
- Optional: local `tesseract` CLI (`eng`, `tam`) for raster OCR (`PNG`/`JPG`/`TIFF`); built-in SVG/PDF/TXT text extractors work offline and raster uploads without Tesseract explicitly enter `needs_manual_transcription` without fabricating text.

## Environment Configuration (`.env`)
1. Copy the template and configure `.env`:
   ```bash
   cp .env.example .env
   ```
2. Default development configuration values:
   - **Core & Storage**: `APP_ENV=development`, `APP_NAME="CyberSentinel AI"`, `DATA_DIR=./data`, `EVIDENCE_STORAGE_PATH=./data/evidence`, `OUTPUT_STORAGE_PATH=./data/outputs`, `MAX_UPLOAD_MB=25`
   - **Local AI (Ollama)**: `OLLAMA_BASE_URL=http://localhost:11434`, `OLLAMA_MODEL=qwen2.5:3b`, `OLLAMA_TIMEOUT_SECONDS=120` (falls back to the built-in offline grounded analyst whenever unreachable or missing)
   - **Enrichment & OCR**: `RDAP_ENABLED=true`, `DNS_LOOKUP_ENABLED=true`, `OCR_ENABLED=true`, `OCR_LANGUAGES=eng,tam`
   - **Security & Session**: `INACTIVITY_LOCK_MINUTES=15`, optional `SESSION_SECRET` (>= 32 chars in production; never commit secrets)
   - **Security-Gated Features (Disabled by Default)**:
     - `WEBSITE_INSPECTION_ENABLED=false`, `INSPECTION_TIMEOUT_MS=25000` (keep `false` until SSRF & authorised target controls are verified)
     - `MONITORING_ENABLED=false` (keep `false` until live inspection & scheduler controls are verified)
     - `GEOSPATIAL_ENABLED=false`, `GEOSPATIAL_MIN_AGGREGATION_COUNT=5` (keep `false` until district privacy review is approved)
     - `THREAT_INTEL_ENABLED=false` (requires verified `THREAT_INTEL_FEED_URL` and server-side `THREAT_INTEL_API_KEY` before enabling)
3. **Startup Validation & Storage Creation**:
   - All environment variables are strictly validated with Zod at server startup before accepting traffic. Invalid types or malformed values fail fast without logging secrets.
   - `DATA_DIR`, `EVIDENCE_STORAGE_PATH`, and `OUTPUT_STORAGE_PATH` directories are automatically created on startup.
   - Open **Configuration Status** in the workspace sidebar to run live readiness probes (`Enabled`, `Disabled`, `Not Configured`, `Unavailable`). Enabled flags never claim `Enabled` unless live probes succeed.

## Local Setup & Run
1. Install dependencies:
   ```bash
   npm install
   ```
2. Verify `.env` is present (see `.env.example`).
3. Start the application:
   ```bash
   npm run dev
   ```
4. Open `http://localhost:3000`.
5. Complete the **First-Run Workspace Initialization** form to set your Administrator and Investigating Officer passwords.
6. Optionally click **Load Synthetic Demo Data** in Overview to explore fictional NCRP complaints (with Tamil Nadu district mapping), synthetic watchlists, Campaign Digital Twins, Impersonation assessments, bilingual EN+Tamil OCR SVG, grounded Copilot brief, and a synthetic CDR/Bank case.

## Key Capabilities
- **Baseline Pipeline (R01–R20 & Case CoWork)**: NCRP CSV/XLSX ingestion, deterministic indicator extraction, local watchlist & fuzzy correlation, SSRF-guarded website inspection (security-gated), DNS/TLS/RDAP enrichment, 16-flag payment risk scoring, local fraud classification, human review queue, Section 79(3)(b) draft notices, monitoring alerts (security-gated), 22-column exports, and isolated bilingual case chat.
- **Advanced Intelligence (E01–E10)**:
  - **E01**: Provenance-typed Intelligence Graph (`exact`, `deterministic`, `inferred`, `analyst_confirmed`), neighborhood focus, and link review.
  - **E02**: Grounded AI Investigation Copilot with read-only tool traces, mandatory source citations, prompt-injection defense, and unsupported-answer flagging.
  - **E03 & E10**: Verified Brand Impersonation / Clone Detection and Infrastructure Fingerprinting with weighted comparison & non-attribution caveats.
  - **E04 & E08**: Predictive trends, baseline z-score anomalies, honest 14-day historical adequacy forecast gate, and TN District geospatial aggregates suppressing cells below the configured privacy threshold (`GEOSPATIAL_MIN_AGGREGATION_COUNT`).
  - **E05 & E09**: Hash-chained Evidence Chain-of-Custody, legal preservation sealing, immutable derived working copies, cryptographic export manifests, and automated Investigation Timeline with append-only corrections.
  - **E06 & E07**: Fraud Campaign Digital Twin (`Proposed` vs `Analyst Confirmed`, competing hypotheses, split/merge) and Bilingual English/Tamil OCR workbench with bounding-box review.
- **Configuration Status Page**: Live probe diagnostics verifying storage writability, SQLite WAL health, Ollama availability/model presence, Tesseract CLI + language packs, DNS/RDAP reachability, and enforced security gates.

## Automated Tests & Build Verification
```bash
npm run lint
npm run build
npx tsx tests/run_tests.ts
```

## Key Security & Operational Notes
- Sensitive values (`SESSION_SECRET`, `THREAT_INTEL_API_KEY`, `GEMINI_API_KEY`) stay strictly server-side and are never included in frontend bundles, browser logs, or API responses.
- AI recommendations, Copilot summaries, similarity scores, and legal citations are strictly advisory and require human verification.
- Section 79(3)(b) notices require a verified human decision before generation and are stamped `DRAFT — REQUIRES AUTHORISED LEGAL/OFFICER REVIEW`.
