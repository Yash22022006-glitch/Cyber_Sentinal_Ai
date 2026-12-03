# CyberSentinel AI — System Architecture

## Modular Monolith Overview

CyberSentinel AI runs as a local-first full-stack TypeScript application served on a single port (`3000`) with zero required external cloud dependencies for processing case or complaint data.

- **Frontend (`src/`)**: React 19 + TypeScript + Tailwind CSS v4 workspace with bilingual English / Tamil (`தமிழ்`) navigation, configurable inactivity screen lock, and in-memory Bearer token sessions.
- **API Layer (`server/routes/api.ts`)**: Versioned REST endpoints under `/api/v1` with Zod schema validation, request IDs, RBAC middleware, and role-gated file downloads.
- **Service Layer (`server/services/`)**:
  - `authService.ts`: `scrypt` password hashing, timing-safe comparison, login rate limiting, first-run bootstrap claim, and strict separation between Administrator and Investigating Officer capabilities.
  - `ingestionService.ts` & `extractionService.ts`: Spreadsheet preview, column mapping, row-level validation, and deterministic indicator extraction with source provenance.
  - `caseParsingService.ts`: Read-only case folder intake with immediate raw-byte SHA-256 hashing, inventory classification (`ready`, `needs_ocr`, `unsupported`), confirm-before-parse for CDR/IPDR/CAF/Bank statements, and cross-case identifier linking.
  - `ssrfGuard.ts` & `websiteInspectionService.ts`: URL validation blocking private/loopback/link-local/metadata IPv4 & IPv6 ranges across every redirect hop, HTML metadata/form parsing with `cheerio`, explicit failure state recording, and SHA-256 capture preservation.
  - `domainIntelService.ts`: DNS (`A`, `AAAA`, `NS`, `MX`, `TXT`), TLS certificate inspection, and RDAP lookup with explicit `observed` / `unavailable` / `not_found` / `not_checked` recording.
  - `paymentAnalysisService.ts` & `riskEngineService.ts`: Detection of UPI, QR, gateways, bank transfers, crypto, and gift cards; versioned deterministic scoring across website rules and all 16 payment red flags.
  - `localAiService.ts`: Local grounded classification (`CyberSentinel-LocalAnalyst v1.2.0-offline` + optional local Ollama connector) and bilingual Tamil/English Case CoWork Chat strictly isolated per case with row/file citations.
  - `reportService.ts`: Versioned PDF (`pdfkit`), DOCX (`docx`), plain-text, and consolidated CSV/XLSX generation stored in `./outputs/` separately from `./evidence/`.
  - `auditService.ts`: Append-only hash-chained audit trail (`previous_hash` -> `SHA-256` `event_hash`) with chain verification.
  - `custodyTimelineService.ts`: Hash-chained `evidence_custody_events`, evidence sealing locks, immutable derived working copies (`parent_evidence_id`), verified export manifests, and unified `timeline_events` with append-only `timeline_annotations`.
  - `fingerprintService.ts` & `impersonationService.ts`: Normalized DNS/IP/NS/MX/TLS/layout infrastructure snapshots (`infrastructure_fingerprints`) and verified brand impersonation comparisons (`verified_brand_references`, `impersonation_assessments`) with explicit uncertainty caveats.
  - `copilotService.ts`: Session-scoped, read-only Investigation Copilot executing local SQLite intelligence tools, enforcing citations, neutralizing prompt-injection patterns, refusing unsupported claims (`insufficient_evidence`), and recording analyst flags.
  - `campaignTwinService.ts`: Fraud Campaign Digital Twin proposing clusters (`proposed`) with competing hypotheses, analyst confirmation/split/merge workflows, evidence galleries, and monitoring deltas.
  - `ocrService.ts`: Local English & Tamil (`U+0B80–U+0BFF`) OCR/text extraction (`document_assets`, `ocr_pages`, `ocr_extractions`) using local SVG/PDF/TXT parsers and optional local `tesseract` CLI, with honest `needs_manual_transcription` status and human review.
  - `analyticsGeoService.ts`: Trend aggregation, z-score anomaly alerts, honest 14-day historical adequacy forecast gate (`insufficient_data` when `<14` clean days), and privacy-preserving Tamil Nadu district aggregates (`TN_ADMIN_BOUNDARIES_2026.1`, suppressing counts `<5`).
- **Persistence (`server/db.ts`)**: Local SQLite database (`./data/cybersentinel.db`) in WAL mode with foreign keys enabled, additive v2 migrations, and parameterized queries across all baseline and E01–E10 tables.
