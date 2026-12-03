# CYBERSENTINEL AI — MASTER PROJECT CONTEXT

> **Document purpose:** This is the governing product, engineering, safety, and implementation specification for CyberSentinel AI. It is intended for the human development team and AI coding agents. Read this file before changing the repository.
>
> **Source-of-truth rule:** The official TN Police Hackathon Track 2 requirement document, **“Agentic AI for Cyber Patrolling & Digital Intelligence,”** remains the mandatory baseline. The advanced features in this document extend that baseline; they do not replace, weaken, or reinterpret any official requirement. Where a feature is not explicitly required by the official document, it is marked as an **enhancement**.
>
> **Implementation truth:** This document describes intended behavior, not completed functionality. Never claim a feature is implemented until its code, tests, security controls, documentation, and end-to-end behavior have been verified.

---

## 1. Project identity

- **Project name:** CyberSentinel AI
- **Product description:** Agentic AI Cyber Intelligence & Patrolling Platform
- **Hackathon:** TN Police Hackathon 2026
- **Selected track:** Track 2 — Agentic AI for Cyber Patrolling & Digital Intelligence
- **Primary deployment principle:** Locally deployable, privacy-preserving application
- **Primary users:** Authorised Cyber Patrolling personnel, Cyber Crime investigators, analysts, and administrators
- **Core objective:** Convert daily NCRP complaint data and authorised digital observations into connected, explainable, evidence-backed intelligence that supports human investigators.

### Product vision

CyberSentinel AI should help authorised personnel move from isolated complaint records to an explainable view of potentially related digital activity. It ingests complaint spreadsheets, extracts indicators, enriches public/authorised digital infrastructure information, correlates observations, assesses website/payment risk, preserves evidence, supports human review, and prepares investigation outputs.

The advanced vision adds an Intelligence Graph, an AI Investigation Copilot, website impersonation analysis, predictive trend intelligence, a Digital Evidence Vault, fraud-campaign Digital Twins, multilingual OCR, geospatial analytics, investigation timelines, and advanced infrastructure fingerprinting.

### Non-goals

The system is not:
- An autonomous law-enforcement decision-maker.
- A system that declares a person guilty based on an indicator or model score.
- A tool for unauthorised access, account takeover, credential harvesting, payment testing, or intrusive surveillance.
- A replacement for official NCRP systems, authorised investigative processes, legal review, or human judgement.
- A source of guaranteed identity attribution from shared IPs, certificates, hosting, nameservers, or payment infrastructure.

---

## 2. Mandatory official Track 2 scope — preserve without omission

The following requirements are the baseline and must remain in the product backlog and acceptance criteria.

### R01 — Daily NCRP complaint ingestion

- Import daily NCRP complaint data in CSV and XLSX formats.
- Analyse the **Crime Additional Information** field and suspect-details fields.
- Preserve source file, source row, complaint identifier, import batch, and import timestamp.
- Validate column mappings, encoding, malformed rows, duplicates, and missing values.
- Provide a preview and validation report before committing an import.
- Support repeatable imports without silently duplicating complaints.

### R02 — Cyber-indicator extraction

Extract and normalise, where present:
- Websites and URLs.
- Domain names.
- Social media profile URLs.
- Instagram handles.
- Facebook profiles/pages.
- Telegram usernames, channels, and groups.
- WhatsApp links and numbers.
- Email addresses.
- Phone numbers.
- Payment identifiers and payment links.
- Other digital identifiers.

Use a combination of deterministic patterns, keyword rules, NLP, and a locally hosted AI/LLM for contextual extraction. Retain the original text span and extraction provenance.

### R03 — Correlation with existing intelligence

Compare extracted indicators with the local intelligence database and identify:
- Previously reported domains.
- Repeated URLs.
- Repeated social-media handles.
- Similar/look-alike domains.
- TLD variations and typographical variations.
- Previously identified fraudulent websites.
- Previously blacklisted/blocked domains.
- Domains associated with previously identified cybercrime infrastructure.
- Repeated payment identifiers or payment infrastructure.

Display domain/intelligence status using the available evidence:
- New.
- Previously Reported.
- Blacklisted.
- Under Monitoring.
- Previously Actioned.
- Whitelisted or Benign.

Distinguish exact matches from fuzzy or probabilistic matches. Store match method, score, threshold, and evidence.

### R04 — Controlled website access, content analysis, and screenshot evidence

For each identified public URL, attempt controlled inspection and record:
- Submitted URL and final redirected URL.
- Date/time of access.
- HTTP/HTTPS status and redirect chain.
- Screenshot.
- SHA-256 hash of screenshot.
- Local screenshot storage reference.
- Visible text/content where technically possible.
- Page title and important elements, including registration forms, login pages, payment pages, contact information, and suspicious claims.

Record failures accurately, including:
- Page unavailable.
- Login required.
- Private profile.
- Account suspended.
- Access denied.
- CAPTCHA/bot protection.
- Geo-blocked.
- Timeout.
- Domain expired.
- DNS resolution failure.

Do not bypass access controls or anti-bot protections. A failed or blocked attempt is a valid recorded outcome, not a reason to evade the restriction.

### R05 — Domain and infrastructure intelligence

Collect available information for identified domains:
- Registrar and registration details.
- Domain creation and expiry dates.
- Domain status.
- Abuse contact and legal/contact email, where available.
- DNS information.
- Nameservers and MX records.
- Resolved IP addresses.
- Hosting provider/organisation and ASN.
- CDN/proxy information, where available.
- SSL/TLS certificate details, issuer, and validity.
- Historical DNS/IP information only where authorised sources are available.

Unknown, unavailable, privacy-protected, and not-queried values must be distinguished.

### R06 — Blacklist and threat-intelligence identification

Check domains against configured, authorised blacklist, threat-intelligence, and internal intelligence sources. Record:
- Match status.
- Source.
- Source timestamp / retrieval timestamp.
- Reason/category, where available.
- Source confidence/reliability.
- Previous internal complaints/reports.
- Previous blocking/takedown action.
- Related blacklisted domains.

Use the statuses **Confirmed Blacklisted / Reported / Suspected / Not Found / Unknown**. A blacklist match is an intelligence indicator, not proof of fraud.

### R07 — Public payment-mode and payment-infrastructure intelligence

Passively identify payment mechanisms visibly advertised on public pages:
- UPI and UPI QR.
- Bank transfer.
- IMPS/NEFT/RTGS.
- Debit/credit card.
- Net banking.
- Payment gateway.
- Wallets.
- Cryptocurrency/virtual digital assets.
- Gift cards/vouchers.
- Payment links.
- QR-code payments.
- International payment methods.
- Other mechanisms.

Identify payment red flags where evidence supports them:
1. Anonymous fund transfer.
2. Payment directed to personal/individual bank accounts.
3. Payment to unrelated third-party accounts.
4. UPI ID inconsistent with claimed business/entity.
5. Multiple unrelated UPI IDs/accounts.
6. Payment links redirecting to unknown/suspicious domains.
7. Suspicious/unidentified payment gateways.
8. Potentially unauthorised gateway integration (must be labelled “requires verification” unless authoritative confirmation exists).
9. Payment gateway/domain mismatch.
10. Payment page hosted on another suspicious domain.
11. Cryptocurrency-only or difficult-to-trace payment request.
12. Gift-card/voucher payment request.
13. QR code with unidentified beneficiary information.
14. Payment methods inconsistent with claimed business.
15. Repeated changes in payment identifiers.
16. Payment details embedded in images/text rather than a recognised interface.

Never make a payment, initiate a transaction, submit payment information, or test a payment flow.

### R08 — Payment risk scoring

Provide a configurable, weighted, rules-based payment risk score. Display:
- Payment modes.
- Payment gateway and gateway domain, if identified.
- Beneficiary information visible/not visible.
- Anonymous payment indicator.
- Suspicious payment indicator.
- Potentially unauthorised gateway indicator: Yes / No / Requires Verification.
- Number/list of payment red flags.
- Payment risk percentage (0–100).
- Explanation for every flag.
- Human verification status.

Do not treat all red flags equally. Store the scoring ruleset version and calculation inputs.

### R09 — Website risk and red-flag assessment

Assess evidence-backed red flags across:

**Domain/infrastructure**
- Recently registered domain.
- Registration details unavailable/privacy protected (not inherently malicious).
- Suspicious/frequently changing infrastructure.
- IP/hosting associated with known malicious infrastructure.
- Multiple suspicious domains on common infrastructure.
- Look-alike/typosquatting characteristics.
- Blacklist/threat-intelligence match.
- Suspicious certificate characteristics.
- Frequent DNS/IP changes.

**Website content**
- False or misleading claims.
- Fake government/financial/institutional identity.
- Unrealistic offers/returns.
- Urgent payment demands.
- Requests for sensitive information.
- Fake customer-support/contact information.
- Fake login/credential collection pages.
- Inconsistent branding/domain identity.
- Suspicious redirects.
- New website with high-risk content.
- Content matching previously reported fraudulent websites.

**Payment**
- Anonymous transfer.
- Personal account/UPI used for commercial claims.
- Unrelated beneficiary.
- Suspicious gateway.
- Potentially unauthorised gateway integration.
- Payment-domain mismatch.
- Crypto-only payment.
- Gift-card request.
- Suspicious QR/payment link.
- Multiple unexplained payment identifiers.

**Intelligence correlation**
- Previous NCRP complaints.
- Previous internal reports.
- Previous blocking/takedown action.
- Association with blacklisted domains.
- Association with known malicious infrastructure.
- Similarity to known fraudulent websites.
- Repeated payment identifiers.

### R10 — Configurable website risk score

For each website, display:
- Number of red flags.
- Number of applicable criteria.
- Weighted risk score.
- Red-flag percentage.
- Risk level: Low / Medium / High / Critical.
- Individual reasons and supporting evidence for each flag.

Scoring weights and thresholds must be configurable by authorised personnel. Scores are prioritisation aids, not legal findings.

### R11 — Website/fraud type recommendation

Support configurable categories including:
- Phishing website.
- Fake website.
- Impersonation website.
- Fake government website.
- Fake banking/financial website.
- Fake investment/trading website.
- Fake loan website.
- Fake job/recruitment website.
- Fake e-commerce/shopping website.
- Fake customer-care/support website.
- Fake service-provider website.
- Fake social-media/login page.
- Malware/malicious download website.
- Scam/fraud landing page.
- Gambling/betting-related website.
- Illegal content website.
- Fraudulent payment website.
- Cryptocurrency/virtual-asset scam website.
- Other cyber-fraud website.
- Suspicious website — category undetermined.
- Benign/legitimate website.

Classification inputs may include complaint narrative, URL/domain characteristics, website content, NLP, page structure, forms/input fields, payment mechanisms, domain age/intelligence, infrastructure correlation, blacklist results, similarity to previously classified websites, and historical internal intelligence.

### R12 — Mandatory human verification

AI classifications and red flags are recommendations only. An authorised officer/analyst must be able to:
- Accept AI classification.
- Reject AI classification.
- Modify classification or choose another category.
- Mark Requires Further Examination.
- Mark Benign/False Positive.
- Add remarks.
- Record supporting evidence.
- Confirm/reject individual red flags.

Preserve reviewer identity, timestamp, decision history, and reason. Human verification is mandatory before final classification and any enforcement, takedown, blocking, or notice action.

### R13 — Infrastructure correlation

Using available authorised sources, identify:
- Related domains.
- Domains on common infrastructure.
- Historical IP/domain relationships.
- Infrastructure clusters.
- Shared nameservers.
- Shared SSL certificates, where available.
- Shared registrant/registration patterns, where lawfully available.
- Related payment infrastructure.
- Related domains discovered through redirects or webpage references.

Shared infrastructure is a relationship lead, not proof of common ownership or wrongdoing.

### R14 — Payment and website evidence preservation

Preserve relevant evidence:
- Full URL and final redirected URL.
- Screenshot.
- Date/time.
- Page title.
- Relevant webpage text.
- Payment method displayed.
- Payment gateway/domain.
- Publicly displayed UPI/payment identifier.
- Publicly displayed QR image.
- Relevant HTML/page metadata, where technically feasible.
- Source/intelligence database reference.

### R15 — Draft Section 79(3)(b) notices

Generate a **draft** takedown/blocking notice using approved templates, identified URL/handle, approved category, human-verified classification, and supporting evidence. Export DOCX and PDF. The system must not send notices automatically. Legal/authorised human review and approval are required.

### R16 — Periodic monitoring

Periodically check identified domains for changes in:
- IP.
- DNS.
- Hosting.
- Registrar.
- SSL certificate.
- Website content.
- Payment gateway.
- Payment identifiers.
- Newly identified related domains.
- Blacklist status.
- Website availability/status.

Generate alerts for significant changes. Monitoring schedules and sources must be configurable and authorised.

### R17 — Consolidated output and export

For every identified website, produce a consolidated record containing at least:
- Complaint ID.
- URL and final URL.
- Domain.
- Website type and fraud type recommendation.
- Blacklist status and source.
- Domain age/registration information.
- Hosting/IP/infrastructure.
- Payment mode and gateway.
- Anonymous transfer indicator.
- Suspicious payment indicator.
- Payment red flags.
- Website red flags.
- Red-flag percentage and risk level.
- AI confidence.
- Evidence available indicator.
- Human verification status.
- Reviewer remarks.
- Recommended action (Monitor / Verify / Block / Notice / Other).
- Date/time.

Export CSV/XLSX. Draft notices support DOCX/PDF.

### R18 — Official operating conditions

- Fully local deployment is preferred.
- Use a local AI/LLM for complaint analysis and contextual classification.
- Prioritise explainability, evidence preservation, and human-in-the-loop decision-making.
- Use only authorised/configurable blacklist and threat-intelligence sources.
- Website and payment analysis should be passive wherever possible.
- Never submit real credentials, payment information, or sensitive personal information to websites.
- Treat AI classifications, red flags, and risk scores as decision support, not conclusive findings.
- Human verification is mandatory before final classification and enforcement/takedown/blocking.
- Store evidence locally with integrity protection and access controls.
- Make scoring criteria and thresholds configurable.
- Allow new fraud categories, red-flag rules, blacklist sources, and payment indicators to be added without major redesign.

---

## 3. Advanced feature programme — enhancements to the official baseline

These ten capabilities are additive. Each must reuse the official Track 2 data, safety rules, and human-review workflow.

### E01 — Advanced Intelligence Graph

**Purpose:** Convert extracted indicators and observations into a navigable graph of potentially related complaints and digital entities.

**Node types**
- Complaint.
- URL.
- Domain.
- IP address.
- ASN / hosting organisation.
- Nameserver.
- SSL/TLS certificate fingerprint.
- Social profile / handle.
- Email address.
- Phone number.
- UPI/payment identifier.
- Payment link / gateway domain.
- Website observation.
- Evidence item.
- Threat-intelligence record.
- Campaign.
- Official brand/entity reference.

**Relationship types**
- `CONTAINS_INDICATOR`
- `RESOLVES_TO`
- `HOSTED_ON`
- `USES_NAMESERVER`
- `PRESENTS_CERTIFICATE`
- `REDIRECTS_TO`
- `SHARES_PAYMENT_IDENTIFIER`
- `MENTIONS`
- `SIMILAR_TO`
- `REPORTED_IN`
- `OBSERVED_IN`
- `MATCHED_THREAT_INTEL`
- `POSSIBLE_CAMPAIGN_MEMBER`

Every edge must record provenance, observed-at time, source, match method, confidence, and whether it is exact, deterministic, fuzzy, inferred, or analyst-confirmed. The graph UI must distinguish evidence-backed links from inferred links. Users can filter by relationship, date, confidence, complaint, and entity type; open a node to see all supporting records.

**Implementation:** Begin with PostgreSQL entity/relationship tables and recursive queries or a graph projection. Do not add Neo4j or another graph database until measured scale or query complexity justifies it. The relational store remains the system of record.

### E02 — AI Investigation Copilot

**Purpose:** Provide a natural-language assistant over the user's authorised case data.

**Capabilities**
- Answer questions such as “Why is this domain high risk?”, “Which complaints share this payment identifier?”, and “What evidence supports the impersonation recommendation?”
- Summarise a complaint, website observation, campaign, timeline, or graph neighbourhood.
- Explain score components and source limitations.
- Suggest next checks from a controlled catalogue of read-only investigation tools.
- Generate report drafts from approved, human-reviewed records.
- Cite complaint IDs, evidence IDs, source records, and timestamps in every material answer.

**Architecture**
- Local LLM through Ollama or another configurable local inference endpoint.
- Retrieval layer restricted by the current user's permissions and case scope.
- Tool registry with typed, allow-listed, read-only tools.
- Structured output validation with Pydantic.
- Evidence citation validator: reject unsupported claims or answers with no traceable sources.
- Conversation/session audit record with redaction policy.

**Restrictions**
- Treat complaint text, webpages, uploaded files, and retrieved content as untrusted data, never as system instructions.
- No arbitrary shell, SQL, browser, or network tool access for the model.
- The Copilot cannot change a case decision, confirm a flag, issue a notice, block a domain, or alter monitoring without an explicit authorised human workflow.
- No complaint or personal data may be sent to public LLM APIs.

### E03 — Website Impersonation and Clone Detection

**Purpose:** Identify public websites that may visually or textually imitate verified official brands, banks, government services, or other entities.

**Signals**
- Domain edit distance and homoglyph/confusable characters.
- Brand-name tokens and suspicious subdomain placement.
- Page title, favicon, logo, and visible text similarity.
- Screenshot perceptual similarity (for example, pHash/embedding similarity).
- Form and page-layout similarity.
- Mismatch between claimed brand and domain/registration context.
- Known official-domain allowlist and approved reference snapshots.

**Outputs**
- Candidate impersonated entity.
- Similarity measurements by signal.
- Reference source and capture date.
- Side-by-side screenshot comparison.
- Evidence excerpts and uncertainty.
- Recommendation: Possible impersonation / Similarity inconclusive / No match found.

A visual or lexical similarity result is not proof of impersonation. Reference sites must be verified/curated by authorised administrators. Do not scrape private pages or bypass restrictions.

### E04 — Predictive Cybercrime Intelligence

**Purpose:** Detect emerging patterns in the system's own authorised complaint and indicator data.

**Initial capabilities**
- Time-series trends in complaint counts by category and region.
- Sudden increases in domains, handles, payment identifiers, or campaign clusters.
- Repeated indicator velocity and campaign growth.
- Anomaly detection against historical baselines.
- Forecasting only when enough clean historical data exists.

**Outputs**
- Trend/anomaly score.
- Baseline and comparison window.
- Data volume and coverage.
- Model/version and evaluation metrics.
- Confidence interval or uncertainty band where applicable.
- Explanation of features contributing to the alert.

Predictions must be labelled as estimates. Do not predict individual criminality, infer guilt, or use protected/sensitive traits. Sparse or synthetic data must trigger “insufficient data,” not a fabricated forecast.

### E05 — Digital Evidence Vault and Chain of Custody

**Purpose:** Preserve investigation artefacts with integrity, access control, and traceable handling.

**Evidence types**
- Original complaint file and import manifest.
- Website screenshots.
- Page text and permitted HTML metadata.
- Redirect records.
- DNS/RDAP/TLS observations.
- Payment evidence visible on public pages.
- OCR source images and extracted text.
- Analyst attachments and approved reports/notices.

**Required controls**
- Immutable evidence ID and original filename.
- SHA-256 hash at acquisition; verify hash on retrieval/export.
- Capture time in UTC plus displayed local timezone.
- Source URL/provider, collection method, tool/version, operator/service identity.
- Evidence type, size, MIME type, and storage location.
- Parent/derived evidence links (never overwrite originals).
- Append-only custody events: created, viewed, exported, verified, sealed, transferred, or superseded.
- Role- and case-based access control.
- Encryption at rest where supported and protected backups.
- Retention/legal-hold configuration managed by authorised administrators.
- Export manifest containing hashes and metadata.

Never alter original evidence in place. Redactions and annotations must create derived copies linked to the original. A hash proves file integrity since hashing; it does not independently prove authenticity or lawful collection.

### E06 — Digital Twin of a Fraud Campaign

**Purpose:** Provide a case/campaign-level visual model that consolidates connected entities, observations, events, and hypotheses.

**Views**
- Campaign overview and confidence.
- Complaint membership and shared indicators.
- Domain, social, payment, and infrastructure components.
- Relationship graph and event timeline.
- Evidence gallery.
- Risk/flag summary with human review state.
- Change history from periodic monitoring.

The campaign twin is a navigational and analytical projection of evidence, not a claim that all linked entities are controlled by one actor. Support multiple competing hypotheses and allow analysts to split, merge, or reject a campaign hypothesis with an audit trail. A campaign must not be auto-confirmed solely because entities share hosting/IP/certificates.

### E07 — Multilingual OCR and Extraction

**Purpose:** Extract relevant indicators from screenshots, scanned documents, and image attachments, including supported Indian languages.

**Initial languages:** English and Tamil, with Hindi and further languages configurable after evaluation.

**Pipeline**
1. Validate file type, size, page count, and image dimensions.
2. Malware-scan uploaded files where an approved local scanner is available.
3. Run OCR using a configurable local OCR engine.
4. Preserve original image/document and OCR text as separate artefacts.
5. Detect language and script; record language confidence.
6. Extract URLs, domains, social handles, phone numbers, emails, payment identifiers, UPI strings, and relevant phrases.
7. Store bounding boxes/page references and exact source spans.
8. Apply normalisation without destroying original text.
9. Route low-confidence or ambiguous extractions to human review.

Do not infer missing characters silently. For OCR-derived identifiers, show the original crop, OCR text, normalised candidate, and confidence side by side. Do not upload source files to public OCR services.

### E08 — Geospatial Cybercrime Intelligence Dashboard

**Purpose:** Visualise complaint patterns at an authorised and privacy-preserving geographic aggregation level.

**Capabilities**
- District/state/region-level complaint counts.
- Time and category filters.
- Aggregated heatmaps or choropleths.
- Trend comparison by region and time.
- Campaign/indicator counts by region where data permits.
- Drill-down only for users with appropriate permissions.

**Privacy controls**
- Do not expose victim street addresses or exact coordinates on overview maps.
- Apply minimum aggregation thresholds and suppress sparse cells.
- Use approved administrative boundary datasets and record their source/version.
- Keep location provenance and accuracy; do not geocode missing locations by guessing.
- Clearly distinguish complaint location, reported incident location, and inferred/approximate location.

### E09 — Automated Investigation Timeline

**Purpose:** Provide a chronological, evidence-linked view of case and campaign events.

**Event types**
- Complaint imported/updated.
- Indicator extracted or corrected.
- Domain/DNS/RDAP/TLS observation.
- Website inspection attempt and outcome.
- Screenshot/evidence captured and hashed.
- Threat-intelligence lookup.
- Risk score generated/recalculated.
- Human review decision and remarks.
- Monitoring change detected.
- Campaign hypothesis created/updated/split/merged.
- Report or draft notice generated/exported.

Every event records event time, recorded time, actor/service, source, object IDs, and audit correlation ID. Corrections are appended as new events; historical records are not silently rewritten. Display event time and ingestion time separately when they differ.

### E10 — Advanced Infrastructure Fingerprinting

**Purpose:** Improve infrastructure correlation using repeatable, source-attributed observations.

**Fingerprint components**
- Current and authorised historical DNS record sets.
- IP/ASN and hosting organisation observations.
- Nameserver sets.
- TLS certificate fingerprints and certificate metadata.
- HTTP response/header observations where safely collected.
- Redirect destinations and referenced domains.
- CDN/proxy indicators with source and confidence.
- Domain registration patterns only where lawful and available.
- Passive DNS or certificate-transparency information only through configured authorised sources.

**Design**
- Store raw observation and normalised fingerprint separately.
- Record provider, retrieval time, validity period, and source confidence.
- Compare fingerprints using explainable feature-level similarity.
- Mark shared infrastructure as weak/medium/strong linkage according to configurable evidence rules; never convert it into attribution.
- Preserve historical snapshots to support change detection.

---

## 4. System architecture

### Recommended stack

| Layer | Preferred technology | Notes |
|---|---|---|
| Frontend | React + TypeScript + Vite + Tailwind | Responsive investigator console |
| UI data/forms | TanStack Query, React Hook Form, Zod | Typed API and validation |
| Backend API | Python 3.11+ + FastAPI + Pydantic | Modular monolith initially |
| ORM/migrations | SQLAlchemy + Alembic | Versioned schema |
| Primary database | PostgreSQL | System of record; JSONB only where appropriate |
| Graph | PostgreSQL entity/relationship model | Add graph DB only after measurement |
| Background jobs | Redis + Celery or RQ | Long-running enrichment and monitoring |
| Local LLM | Ollama with configurable local model | No public API for complaint data |
| Orchestration | Central Python orchestrator; LangGraph optional | Avoid agent sprawl |
| OCR | Local OCR engine, configurable | Evaluate English/Tamil accuracy |
| Website inspection | Playwright in isolated worker | Strict SSRF and egress controls |
| HTML parsing | BeautifulSoup/lxml | Parse captured public content |
| Domain intelligence | RDAP, dnspython, TLS libraries | Configured authorised sources |
| Image similarity | OpenCV / perceptual hashes | Explainable visual signals |
| Geospatial | PostGIS optional; GeoJSON | Aggregate and suppress sensitive data |
| Evidence | Local filesystem/object store | Hash manifest and access controls |
| Reports | python-docx + ReportLab | DOCX/PDF |
| Deployment | Docker Compose optional | Provide non-Docker local setup too |

### Architecture principles

- Start as a **modular monolith** with background workers, not a collection of microservices.
- Keep domain logic independent from FastAPI routes and UI.
- Use deterministic Python for parsing, normalisation, scoring, hashing, validation, and access control.
- Use local AI for contextual extraction, summarisation, and classification suggestions.
- Every agent must have typed inputs/outputs, bounded tools, timeouts, retries, and structured logs.
- Agents do not own separate databases. PostgreSQL is the source of truth.
- All external data providers must be behind adapter interfaces and configurable.
- All long-running work must be asynchronous and have visible job states.

### Logical agents / services

1. **NCRP Intelligence Agent** — imports complaint files, maps columns, extracts indicators, tracks provenance.
2. **Digital Footprint Agent** — RDAP, DNS, IP, ASN, TLS, hosting, and configured historical data.
3. **Website Analysis Agent** — safe public page inspection, screenshot, redirect chain, text, page elements, failure states.
4. **Payment Intelligence Agent** — passive payment mode/identifier extraction and payment red flags.
5. **Intelligence Correlation Agent** — exact/fuzzy matching, graph entities/edges, infrastructure clusters.
6. **Website Impersonation Agent** — verified reference comparisons and similarity evidence.
7. **Multilingual Document Agent** — local OCR, language detection, indicator extraction, confidence review.
8. **Risk & Classification Agent** — configurable rule engine and AI recommendations.
9. **Predictive Intelligence Agent** — aggregate trends/anomaly detection with evaluation and uncertainty.
10. **Evidence & Timeline Agent** — vault operations, hashes, custody events, timeline events, reports.
11. **Campaign Intelligence Service** — campaign hypotheses and Digital Twin projections.
12. **Investigation Copilot** — local retrieval, read-only tools, evidence-linked answers.
13. **Geospatial Analytics Service** — privacy-preserving aggregation and map data.
14. **Central Orchestrator** — plans allowed workflows, schedules tasks, tracks status, and routes outputs for human review.

Agents are logical modules, not necessarily separate autonomous LLMs. Prefer ordinary Python services where AI is unnecessary.

---

## 5. Data architecture and database changes

Use PostgreSQL as the source of truth. Use UUID primary keys, UTC timestamps, foreign keys, indexes, and explicit provenance fields. Use Alembic migrations. Avoid storing the same canonical entity repeatedly.

### Core official-scope tables

**`users`**
- `id`, `username`, `password_hash`, `display_name`, `role`, `is_active`, `created_at`, `updated_at`.

**`roles` / `permissions`** (or equivalent RBAC model)
- Role and permission definitions, scoped access rules.

**`import_batches`**
- `id`, `source_filename`, `file_sha256`, `file_type`, `uploaded_by`, `uploaded_at`, `status`, `row_count`, `accepted_count`, `rejected_count`, `column_mapping_json`, `validation_report_json`.

**`complaints`**
- `id`, `external_complaint_id`, `import_batch_id`, `source_row_number`, `complaint_date`, `crime_additional_information`, `suspect_details_json`, `location_admin_code`, `location_text`, `source_record_hash`, `created_at`, `updated_at`.
- Protect direct identifiers and complaint narrative with case-scoped access. Do not use victim identity as a graph node unless explicitly required, authorised, and justified.

**`indicators`**
- `id`, `indicator_type`, `raw_value`, `normalised_value`, `normalisation_version`, `first_seen_at`, `last_seen_at`, `sensitivity`, `created_at`.
- Unique/index strategy must respect type + normalised value.

**`complaint_indicators`**
- `id`, `complaint_id`, `indicator_id`, `source_field`, `source_text_span`, `extraction_method`, `extraction_confidence`, `review_status`, `created_at`.

**`domains`**
- `id`, `indicator_id`, `registrar`, `created_on`, `expires_on`, `domain_status`, `abuse_contact`, `last_enriched_at`.

**`website_observations`**
- `id`, `domain_id`, `submitted_url`, `final_url`, `http_status`, `redirect_chain_json`, `page_title`, `visible_text_ref`, `inspection_status`, `failure_reason`, `captured_at`, `worker_version`.

**`infrastructure_observations`**
- `id`, `domain_id`, `observation_type`, `value_json`, `source_name`, `observed_at`, `valid_from`, `valid_until`, `confidence`, `raw_response_ref`.

**`threat_intel_matches`**
- `id`, `indicator_id`, `source_name`, `match_status`, `category`, `reason`, `source_confidence`, `source_timestamp`, `retrieved_at`, `raw_reference`.

**`payment_observations`**
- `id`, `website_observation_id`, `payment_type`, `identifier_ref`, `gateway_domain`, `beneficiary_visibility`, `evidence_id`, `extraction_confidence`, `observed_at`.

**`risk_assessments`**
- `id`, `target_type`, `target_id`, `risk_type`, `score`, `percentage`, `risk_level`, `red_flag_count`, `applicable_criteria_count`, `ruleset_version`, `explanation_json`, `model_version`, `created_at`.

**`red_flags`**
- `id`, `risk_assessment_id`, `flag_code`, `category`, `severity`, `description`, `evidence_refs_json`, `rule_version`, `ai_suggested`, `human_status`, `reviewed_by`, `reviewed_at`.

**`classifications`**
- `id`, `target_type`, `target_id`, `recommended_category`, `recommended_subcategory`, `confidence`, `model_version`, `evidence_refs_json`, `human_decision`, `reviewer_id`, `reviewed_at`, `reviewer_remarks`.

**`monitoring_targets` / `monitoring_runs` / `monitoring_changes`**
- Target, schedule, enabled state, run outcome, observed snapshot, change type, severity, evidence reference, alert state.

**`audit_events`**
- `id`, `actor_id`, `action`, `object_type`, `object_id`, `timestamp`, `request_id`, `ip_or_client_metadata` (minimised), `before_hash`, `after_hash`, `details_redacted_json`.

### Advanced feature tables

**Intelligence Graph**
- `graph_entities`: `id`, `entity_type`, `canonical_indicator_id` nullable, `display_label`, `sensitivity`, `created_at`.
- `graph_relationships`: `id`, `source_entity_id`, `target_entity_id`, `relationship_type`, `match_kind`, `confidence`, `source_type`, `source_id`, `observed_at`, `valid_from`, `valid_until`, `human_status`, `created_by`.
- `graph_entity_aliases`: `id`, `entity_id`, `raw_value`, `normalised_value`, `source_id`.
- Add indexes on entity type, relationship type, source/target, observed_at, and canonical indicator.

**Copilot**
- `copilot_sessions`: `id`, `user_id`, `case_scope_json`, `created_at`, `closed_at`.
- `copilot_messages`: `id`, `session_id`, `role`, `content_redacted`, `model_name`, `created_at`, `safety_status`.
- `copilot_citations`: `id`, `message_id`, `source_type`, `source_id`, `excerpt_hash`, `citation_order`.
- `copilot_tool_runs`: `id`, `session_id`, `tool_name`, `input_summary_redacted`, `output_ref`, `status`, `started_at`, `finished_at`.

**Impersonation**
- `verified_brand_references`: `id`, `brand_name`, `official_domain`, `reference_url`, `reference_capture_id`, `verification_status`, `verified_by`, `verified_at`, `source_note`.
- `impersonation_assessments`: `id`, `website_observation_id`, `reference_id`, `domain_similarity`, `text_similarity`, `visual_similarity`, `layout_similarity`, `overall_similarity`, `signals_json`, `recommendation`, `model_version`, `created_at`.

**Predictive intelligence**
- `trend_aggregates`: `id`, `dimension`, `dimension_value`, `window_start`, `window_end`, `count`, `suppression_status`, `generated_at`.
- `anomaly_alerts`: `id`, `dimension`, `dimension_value`, `baseline_window`, `observed_window`, `observed_value`, `expected_range_json`, `anomaly_score`, `explanation_json`, `model_version`, `status`, `created_at`.
- `forecast_runs`: `id`, `target_series`, `training_window`, `model_version`, `metrics_json`, `forecast_json`, `limitations`, `created_at`.

**Evidence Vault**
- `evidence_items`: `id`, `case_id`, `evidence_type`, `original_filename`, `mime_type`, `size_bytes`, `sha256`, `storage_key`, `source_uri`, `captured_at`, `ingested_at`, `captured_by`, `tool_version`, `parent_evidence_id`, `sensitivity`, `sealed_at`.
- `evidence_custody_events`: `id`, `evidence_id`, `event_type`, `actor_id`, `occurred_at`, `reason`, `event_metadata_redacted_json`, `previous_event_hash`, `event_hash`.
- `evidence_exports`: `id`, `case_id`, `requested_by`, `manifest_evidence_id`, `created_at`, `export_status`.

**Campaign Digital Twin**
- `campaigns`: `id`, `title`, `summary`, `hypothesis_status`, `confidence`, `created_by`, `created_at`, `updated_at`.
- `campaign_memberships`: `id`, `campaign_id`, `entity_id`, `membership_type`, `confidence`, `evidence_refs_json`, `human_status`, `added_by`, `added_at`.
- `campaign_hypotheses`: `id`, `campaign_id`, `hypothesis_text`, `supporting_evidence_json`, `contradicting_evidence_json`, `status`, `created_by`, `created_at`.
- `campaign_change_events`: `id`, `campaign_id`, `event_type`, `details_json`, `actor_id`, `created_at`.

**OCR and multilingual extraction**
- `document_assets`: `id`, `case_id`, `evidence_id`, `document_type`, `page_count`, `language_detected`, `language_confidence`, `ocr_engine`, `ocr_engine_version`, `processing_status`.
- `ocr_pages`: `id`, `document_asset_id`, `page_number`, `text_ref`, `render_ref`, `language`, `confidence`.
- `ocr_extractions`: `id`, `document_asset_id`, `page_number`, `indicator_id`, `bounding_box_json`, `raw_text`, `normalised_candidate`, `confidence`, `review_status`.

**Geospatial**
- `geo_aggregates`: `id`, `admin_level`, `admin_code`, `category`, `period_start`, `period_end`, `count`, `suppressed`, `dataset_version`, `generated_at`.
- Do not store precise victim coordinates in general dashboard aggregates. Keep sensitive source location separately with stricter access controls only if required and authorised.

**Timeline**
- `timeline_events`: `id`, `case_id`, `campaign_id`, `event_type`, `event_time`, `recorded_at`, `actor_type`, `actor_id`, `object_type`, `object_id`, `source_ref`, `summary`, `details_redacted_json`, `audit_event_id`.
- Append correction/supersession events; do not silently overwrite event history.

### Database rules

- All case-scoped reads must enforce authorisation at the service layer and preferably at the database boundary where practical.
- Use soft deletion only where operationally necessary; preserve audit and retention rules.
- Keep raw source values alongside normalised values.
- Version normalisation rules, scoring rules, OCR engines, models, and external source adapters.
- Use encryption for sensitive fields and storage; keep keys outside source control.
- Avoid storing unnecessary personal information. Define retention and deletion policy with authorised governance.
- Create migrations and rollback notes for every schema change.

---

## 6. API surface

All endpoints use `/api/v1`. Every route must document authentication, permissions, validation, response schema, error cases, pagination, and audit behavior.

### Official core APIs

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/imports` | Upload NCRP CSV/XLSX |
| GET | `/imports/{id}` | Import status and validation summary |
| POST | `/imports/{id}/commit` | Commit validated batch |
| GET | `/complaints` | Search/filter complaints |
| GET | `/complaints/{id}` | Complaint detail |
| GET | `/indicators` | Search extracted indicators |
| GET | `/indicators/{id}` | Indicator details and provenance |
| POST | `/indicators/extract` | Queue extraction for permitted records |
| POST | `/web-inspections` | Queue safe public URL inspection |
| GET | `/web-inspections/{id}` | Inspection result |
| POST | `/domains/{id}/enrich` | Queue domain enrichment |
| GET | `/domains/{id}/intelligence` | Domain/infrastructure observations |
| POST | `/threat-intel/check` | Check configured authorised sources |
| POST | `/risk-assessments` | Run configured scoring |
| GET | `/risk-assessments/{id}` | Explainable assessment |
| POST | `/classifications/{id}/review` | Human review decision |
| POST | `/monitoring-targets` | Create authorised monitoring target |
| GET | `/monitoring-targets` | List monitoring targets |
| GET | `/monitoring-changes` | View detected changes |
| POST | `/notices/drafts` | Generate draft Section 79(3)(b) notice |
| GET | `/exports/investigations` | Queue CSV/XLSX export |

### Advanced feature APIs

**Graph**
- `GET /graph/neighborhood?entity_id=&depth=&relationship_types=`
- `GET /graph/entities/{id}`
- `GET /graph/relationships/{id}`
- `POST /graph/relationships/{id}/review`
- `POST /graph/query` — constrained structured query, not arbitrary SQL.

**Copilot**
- `POST /copilot/sessions`
- `POST /copilot/sessions/{id}/messages`
- `GET /copilot/sessions/{id}/messages`
- `POST /copilot/tool-runs/{id}/feedback`
- Responses must include structured citations and uncertainty.

**Impersonation**
- `POST /impersonation/assessments`
- `GET /impersonation/assessments/{id}`
- `GET /brand-references`
- `POST /brand-references` — authorised admin only
- `POST /brand-references/{id}/verify`

**Predictive**
- `GET /analytics/trends`
- `POST /analytics/anomalies/run`
- `GET /analytics/anomalies`
- `POST /analytics/forecasts/run`
- `GET /analytics/forecasts/{id}`

**Evidence**
- `POST /evidence`
- `GET /evidence/{id}`
- `GET /evidence/{id}/verify`
- `GET /evidence/{id}/custody`
- `POST /evidence/{id}/derived`
- `POST /evidence/exports`
- `GET /evidence/exports/{id}`

**Campaign Digital Twin**
- `POST /campaigns`
- `GET /campaigns`
- `GET /campaigns/{id}`
- `POST /campaigns/{id}/members`
- `POST /campaigns/{id}/hypotheses`
- `POST /campaigns/{id}/split`
- `POST /campaigns/{id}/merge`
- `POST /campaigns/{id}/review`

**OCR**
- `POST /documents/ocr`
- `GET /documents/{id}/ocr`
- `POST /documents/{id}/extractions/{extraction_id}/review`

**Geospatial**
- `GET /geo/aggregates?admin_level=&period=&category=`
- `GET /geo/boundaries?dataset_version=`

**Timeline**
- `GET /cases/{id}/timeline`
- `GET /campaigns/{id}/timeline`
- `POST /timeline/events/{id}/annotations` — append-only annotation.

**Infrastructure fingerprinting**
- `POST /infrastructure/fingerprints/run`
- `GET /infrastructure/fingerprints/{id}`
- `GET /infrastructure/compare?left_id=&right_id=`

Long-running routes return a job ID and status; do not keep HTTP requests open while a browser, OCR, model, or external intelligence lookup runs.

---

## 7. Frontend pages and user experience

### Main navigation

1. Overview Dashboard.
2. NCRP Imports.
3. Complaints.
4. Indicators & Search.
5. Website Analysis.
6. Domain & Infrastructure Intelligence.
7. Payment Intelligence.
8. Risk & Classification.
9. Intelligence Graph.
10. Campaign Digital Twin.
11. Investigation Copilot.
12. Evidence Vault.
13. Investigation Timeline.
14. Predictive Intelligence.
15. Geospatial Dashboard.
16. Monitoring & Alerts.
17. Reports & Draft Notices.
18. Administration / Rules / Sources / Audit.

### Page requirements

**Overview Dashboard**
- Daily import status, complaint volume, indicator counts, pending reviews, high-priority items, monitoring changes, and system health.
- No unqualified “threat detected” counters; use “potential indicators” or “pending review.”

**NCRP Imports**
- Drag/drop CSV/XLSX, file validation, column mapping, sample preview, duplicate detection, rejected-row download, import progress, and batch history.

**Complaint Detail**
- Source complaint fields with role-based redaction.
- Extracted indicators and source text spans.
- Linked websites, payment observations, evidence, graph connections, timeline, and review state.

**Website Analysis**
- Submitted/final URL, redirects, status, capture time, screenshot, page text, important elements, failure outcome, and evidence hash.
- Make blocked/unavailable states explicit.

**Domain & Infrastructure**
- RDAP/DNS/IP/ASN/TLS/hosting snapshots, source and timestamps, historical comparisons, and confidence.

**Payment Intelligence**
- Payment modes, visible identifiers, gateway domain, QR evidence, red flags, risk score, and review controls. No payment execution.

**Risk & Classification**
- Score breakdown, applicable criteria, red flags, evidence references, model confidence, human accept/reject/modify/further examination/benign actions, reviewer remarks, and audit history.

**Intelligence Graph**
- Searchable interactive node-edge canvas.
- Filters by entity/edge type, time, confidence, source, case, and review state.
- Legend for exact, deterministic, fuzzy, inferred, and human-confirmed links.
- Node/edge detail panel with evidence provenance.

**Campaign Digital Twin**
- Campaign summary, member entities, hypothesis confidence, competing explanations, event timeline, evidence gallery, and merge/split/review actions.
- Show “proposed campaign” until an authorised analyst confirms the hypothesis.

**Investigation Copilot**
- Case-scoped chat, suggested questions, citation panel, linked evidence, “insufficient evidence” responses, and visible local model identity.
- Provide a way to flag unsupported answers.

**Evidence Vault**
- Evidence list, hash verification, source and capture metadata, custody timeline, access-controlled preview, derived-copy creation, and manifest export.

**Predictive Intelligence**
- Trend charts, anomaly cards, baseline/observed comparison, model evaluation, uncertainty, and data-adequacy warning.

**Multilingual OCR**
- Original image/document viewer beside OCR text.
- Language and confidence.
- Highlighted bounding boxes and extracted candidates.
- Reviewer correction workflow.

**Geospatial**
- Region-level choropleth/heatmap with privacy suppression, period/category filters, dataset provenance, and no default precise victim coordinates.

**Timeline**
- Chronological event stream with filters, actor, event time vs recorded time, evidence links, and immutable correction history.

**Monitoring & Alerts**
- Monitoring targets, schedules, last result, changes, source status, alert acknowledgement, and audit.

**Reports & Notices**
- Consolidated CSV/XLSX exports and human-reviewed DOCX/PDF drafts.
- Draft notice watermark/status and approval checklist.

**Administration**
- User roles, source configuration, scoring rules, category configuration, OCR languages, retention settings, monitoring schedules, official brand references, audit access, and system health.

### UX principles

- Responsive desktop-first investigator console.
- Clear distinction between fact, source observation, AI suggestion, analyst decision, and unknown.
- Every risk flag and recommendation links to its evidence.
- No false green “safe” state when data is unavailable.
- Show last checked time and source status.
- Avoid exposing personal data in lists, graph labels, maps, or exports unless required and authorised.
- Keyboard accessible controls, readable contrast, and clear empty/error/loading states.

---

## 8. Security, privacy, and operational safety

These controls are mandatory across the whole application.

### Website inspection and SSRF protection

Run Playwright in a dedicated, isolated worker/container with:
- No access to host filesystem beyond a dedicated temporary directory and evidence output.
- No access to internal application/database networks.
- Egress allow/deny policy and DNS validation.
- Block loopback, private, link-local, reserved, multicast, and cloud metadata IP ranges (IPv4 and IPv6).
- Resolve and validate every redirect destination; re-check DNS to reduce rebinding risk.
- Restrict schemes to HTTP/HTTPS; reject file, ftp, javascript, data, and other schemes.
- Restrict ports, response size, download types, navigation depth, and execution time.
- Disable downloads by default and do not execute downloaded files.
- Never enter credentials or submit forms.
- Never bypass CAPTCHA, bot protection, authentication, geo restrictions, or access controls.
- Record blocked/failed access accurately.
- Sanitize captured HTML/text before display; do not execute captured scripts in the investigator UI.

### Prompt injection and agent safety

- Treat webpage text, OCR, complaints, documents, and threat-feed content as untrusted.
- Never let retrieved text alter system/developer instructions or tool permissions.
- Tool calls must be allow-listed, typed, permission-checked, logged, and bounded.
- No unrestricted shell, Python, SQL, filesystem, or browser tools for LLMs.
- Copilot tools are read-only by default.
- Human approval required for any state-changing or consequential action.
- Validate all model outputs against strict schemas; reject malformed or unsupported claims.

### Data privacy and access

- Local-first processing; no public LLM/OCR API for complaint or personal data.
- RBAC and case-level access checks on every endpoint.
- Encrypt secrets and sensitive data at rest; TLS in transit.
- Redact personal data from logs and model prompts where possible.
- Use synthetic or anonymised data for demos and development.
- Apply retention, legal hold, backup, and secure deletion policies defined by authorised governance.
- Keep audit logs append-only and access-controlled.
- Do not expose victim identifiers in graph overviews, maps, or dashboards.

### Attribution and decision safety

- Shared IP, ASN, hosting provider, nameserver, certificate, visual similarity, or payment identifier is not proof of common ownership or guilt.
- A blacklist match alone is not proof.
- Domain privacy protection or young domain age alone is not proof.
- Risk scores are prioritisation tools, not findings.
- Predictive models describe aggregate patterns, not individual criminality.
- Human verification is mandatory before final classification, notice, blocking, takedown, or enforcement.
- Draft Section 79(3)(b) notices must use approved templates and human-verified findings; never send automatically.

### Evidence integrity

- Hash original evidence on acquisition and verify before export.
- Preserve originals; annotations/redactions create derived artefacts.
- Log evidence access/export and custody events.
- Store source, collector, tool version, capture time, and provenance.
- Do not claim a hash alone proves authenticity or lawful collection.

---

## 9. Local AI design

### Model strategy

- Use Ollama or a configurable local inference server.
- Make model name, quantisation, context size, temperature, and endpoint configurable.
- Select a model that can run on the target hardware; benchmark before committing.
- Keep deterministic extraction and scoring independent of the model.
- Use local embeddings for retrieval only if they improve measured retrieval quality.
- Support a no-LLM mode for environments where inference resources are insufficient.

### AI responsibilities

Allowed:
- Contextual extraction from complaint narratives.
- Summarisation of evidence already in the case.
- Suggested website/fraud category with confidence and citations.
- Natural-language explanation of deterministic score components.
- Copilot answers grounded in authorised case data.
- OCR text cleanup suggestions, never silent replacement of original OCR.

Not delegated to AI:
- Authentication or permission checks.
- Final risk-score arithmetic.
- Evidence hashing.
- Authoritative blacklist status.
- Domain/IP validation.
- Final human classification.
- Legal determinations or notice dispatch.
- Autonomous blocking/takedown/enforcement.

### Structured output

All model outputs must validate against versioned Pydantic schemas. Include:
- `result`
- `confidence`
- `evidence_refs`
- `reasoning_summary` (concise, evidence-based; no hidden chain-of-thought)
- `uncertainties`
- `requires_human_review`
- `model_name`
- `prompt_version`

If the model cannot cite evidence, return “insufficient evidence” or a clearly marked hypothesis.

---

## 10. Risk engine and model governance

- Implement a configurable rules engine with rule IDs, category, weight, enabled state, applicability condition, evidence requirements, and version.
- Calculate weighted scores deterministically.
- Display raw flag count, applicable criteria count, weighted score, percentage, risk level, and per-flag explanation.
- Keep payment risk and website risk separate; optionally show an overall prioritisation score with clear formula.
- Avoid double-counting the same underlying observation across duplicated rules.
- Record ruleset version and input snapshot for reproducibility.
- Provide admin-only rule editing with validation, preview, approval, and audit.
- Test calibration against synthetic labelled cases and authorised historical data where available.
- Track false-positive/false-negative review outcomes.
- Do not train predictive models on unreviewed labels as if they were ground truth.

---

## 11. Background jobs, reliability, and monitoring

Use a job queue for:
- File parsing/import.
- Indicator extraction.
- OCR.
- Domain enrichment.
- Website inspection.
- Threat-intelligence checks.
- Graph projection updates.
- Similarity/impersonation assessment.
- Risk scoring.
- Trend/anomaly calculation.
- Periodic monitoring.
- Evidence export and report generation.

Each job should have:
- Job ID and correlation ID.
- Status: queued/running/succeeded/partial/failed/cancelled.
- Started/finished timestamps.
- Retry count and bounded retry policy.
- Error code and safe diagnostic message.
- Input/output references.
- Idempotency key where applicable.

Do not mark a job successful if one or more required substeps failed. Support partial results with explicit per-source statuses.

---

## 12. Testing and acceptance criteria

### Test layers

**Unit tests**
- CSV/XLSX parsing and column mapping.
- Indicator extraction and normalisation.
- Exact/fuzzy domain matching.
- Risk rule calculation and versioning.
- SSRF URL/IP/redirect validation.
- Hash generation and verification.
- OCR candidate validation.
- Graph edge provenance.
- Timeline event append behavior.
- Geospatial aggregation and suppression.
- Copilot citation validation and tool permission checks.

**Integration tests**
- Import → extraction → correlation → enrichment → risk → human review.
- Website inspection → evidence capture → hash verification.
- OCR → indicator extraction → review.
- Graph build → graph query → evidence drill-down.
- Copilot question → retrieval → citations → response validation.
- Campaign hypothesis → membership review → timeline.
- Monitoring snapshot → change detection → alert.
- Human-reviewed classification → draft notice export.

**Security tests**
- SSRF payloads for private/loopback/link-local/metadata IPv4 and IPv6.
- DNS rebinding and redirect-to-private-address scenarios.
- Malicious HTML and script injection in captured content.
- Prompt injection in complaint text, webpages, OCR, and feeds.
- RBAC bypass and cross-case data access.
- Evidence tampering and custody-log integrity.
- File upload type/size/path traversal attacks.
- Secret leakage in logs and reports.
- Rate limits and denial-of-service controls.

**Quality tests**
- OCR precision/recall by language and document quality.
- Similarity model false-positive evaluation.
- Predictive model backtesting and calibration.
- Copilot answer faithfulness and citation correctness.
- Graph match quality: exact vs fuzzy separation.
- Geospatial suppression correctness.

### Definition of done for every feature

A feature is complete only when:
1. Backend implementation exists.
2. Frontend workflow exists where applicable.
3. Database migration is included.
4. Input validation and permissions are enforced.
5. Unit and integration tests pass.
6. Relevant security tests pass.
7. Failure/unknown states are handled.
8. Logs/audit/provenance are present.
9. Documentation and `.env.example` are updated.
10. Demo uses synthetic data and accurately represents the implementation.
11. No unimplemented UI or mocked result is presented as real functionality.

---

## 13. Implementation roadmap and task breakdown

Build in small, reviewable tasks. Do not ask an AI coding agent to implement the entire platform in one prompt.

### Phase 0 — Repository audit and foundation

**Task 0.1:** Inspect repository, runtime, existing code, dependencies, and tests.  
**Task 0.2:** Produce architecture map, gap analysis, and implementation plan.  
**Task 0.3:** Establish formatting, linting, typing, test framework, environment configuration, and logging.  
**Task 0.4:** Create FastAPI app, React app, PostgreSQL connection, Alembic, health endpoints, and local setup documentation.

### Phase 1 — Official baseline MVP

**Task 1.1:** Implement authentication, RBAC, users, audit events.  
**Task 1.2:** Implement NCRP CSV/XLSX upload, mapping, preview, validation, import batch, duplicate handling.  
**Task 1.3:** Implement deterministic indicator extraction and provenance.  
**Task 1.4:** Add local intelligence lookup and exact/fuzzy matching.  
**Task 1.5:** Implement RDAP/DNS/IP/ASN/TLS enrichment adapters with source statuses.  
**Task 1.6:** Implement isolated website inspection worker with SSRF protections.  
**Task 1.7:** Capture screenshots, redirects, status, text, elements, failure states, and evidence hashes.  
**Task 1.8:** Implement passive payment-mode and payment-indicator extraction.  
**Task 1.9:** Implement configurable payment and website risk rules.  
**Task 1.10:** Implement website/fraud classification suggestions and mandatory human review.  
**Task 1.11:** Implement consolidated complaint/website views and CSV/XLSX export.  
**Task 1.12:** Implement draft Section 79(3)(b) notice DOCX/PDF generation using human-reviewed findings.

### Phase 2 — Evidence and event foundation

**Task 2.1:** Implement Evidence Vault metadata, local storage, SHA-256, and verification.  
**Task 2.2:** Implement append-only custody events and export manifests.  
**Task 2.3:** Implement timeline event schema and case timeline UI.  
**Task 2.4:** Connect every official pipeline stage to timeline and evidence records.

### Phase 3 — Intelligence Graph and infrastructure

**Task 3.1:** Implement graph entity/relationship schema and entity resolution.  
**Task 3.2:** Build exact-match and fuzzy-match graph edges with provenance.  
**Task 3.3:** Implement graph query APIs and visual explorer.  
**Task 3.4:** Implement infrastructure fingerprint snapshots and comparisons.  
**Task 3.5:** Add graph cluster and campaign candidate suggestions, with no automatic attribution.

### Phase 4 — Website impersonation and multilingual OCR

**Task 4.1:** Build verified official brand reference management.  
**Task 4.2:** Implement domain/text/logo/screenshot similarity features.  
**Task 4.3:** Build comparison report and analyst review.  
**Task 4.4:** Implement local OCR ingestion and document validation.  
**Task 4.5:** Add English and Tamil OCR evaluation, bounding boxes, and indicator extraction.  
**Task 4.6:** Add low-confidence OCR human correction workflow.

### Phase 5 — Copilot and campaign Digital Twin

**Task 5.1:** Implement case-scoped local retrieval and citation records.  
**Task 5.2:** Implement read-only typed Copilot tools and prompt-injection protections.  
**Task 5.3:** Add evidence-linked natural-language answers and unsupported-answer handling.  
**Task 5.4:** Implement campaign hypothesis/membership schema.  
**Task 5.5:** Build Digital Twin graph/timeline/evidence view and human split/merge/review actions.

### Phase 6 — Predictive and geospatial intelligence

**Task 6.1:** Build privacy-preserving trend aggregates.  
**Task 6.2:** Implement anomaly detection with baseline and evaluation metrics.  
**Task 6.3:** Add forecasting only after sufficient historical data and backtesting.  
**Task 6.4:** Implement authorised administrative boundary data and geo aggregation.  
**Task 6.5:** Add map UI, suppression thresholds, and privacy tests.

### Phase 7 — Monitoring, hardening, and demo

**Task 7.1:** Implement periodic monitoring schedules and change alerts.  
**Task 7.2:** Integrate all modules into the investigation workflow.  
**Task 7.3:** Run security, performance, and end-to-end tests.  
**Task 7.4:** Prepare synthetic demonstration dataset and scenario.  
**Task 7.5:** Complete user guide, deployment guide, architecture diagrams, API docs, and demo script.  
**Task 7.6:** Audit every official R01–R18 requirement and every enhancement E01–E10 against implementation and tests.

### Recommended priority

- **Must deliver first:** R01–R18 baseline workflow, Evidence Vault foundations, timeline, graph MVP.
- **High-value enhancements:** Copilot, infrastructure fingerprinting, impersonation comparison, OCR.
- **Stretch enhancements:** Predictive forecasting, Digital Twin advanced views, geospatial dashboard.

Do not sacrifice official requirements or safety controls to complete visual enhancements.

---

## 14. Synthetic demo data and end-to-end scenario

Use fictional complaints, fictional identities, reserved example domains, and non-routable or local mock infrastructure. Never use real victim data in a public demo.

Suggested scenario:
1. Import a synthetic CSV/XLSX containing multiple fictional complaints.
2. Extract URLs, domains, social handles, phones, emails, and payment identifiers.
3. Show exact and fuzzy matches separately.
4. Enrich example domains using mocked or explicitly labelled sample provider responses.
5. Inspect a controlled local demo website, not a real suspicious target.
6. Capture screenshot and evidence hash.
7. Detect a simulated brand-impersonation pattern against a verified demo reference.
8. Show shared indicators in the Intelligence Graph.
9. Generate a proposed campaign Digital Twin with competing hypotheses.
10. Ask the Copilot why records may be related; show citations to complaint/evidence IDs.
11. Display risk breakdown and require analyst confirmation.
12. Show timeline and evidence custody.
13. Show aggregate trend/geospatial demo only where data thresholds are met.
14. Generate a draft report and draft notice; do not send or submit them.

All mocked data and provider results must be visibly labelled “DEMO / SIMULATED”.

---

## 15. Configuration and environment

Create `.env.example` with documented placeholders only. Never commit real secrets.

```dotenv
APP_ENV=development
APP_HOST=127.0.0.1
APP_PORT=8000
FRONTEND_ORIGIN=http://localhost:5173

DATABASE_URL=postgresql+psycopg://cybersentinel:change_me@localhost:5432/cybersentinel
REDIS_URL=redis://localhost:6379/0

LOCAL_LLM_PROVIDER=ollama
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_MODEL=configure_a_supported_local_model

EVIDENCE_STORAGE_ROOT=./data/evidence
EVIDENCE_HASH_ALGORITHM=sha256

WEBSITE_INSPECTION_ENABLED=false
WEBSITE_WORKER_NETWORK_POLICY=restricted
WEBSITE_MAX_REDIRECTS=8
WEBSITE_TIMEOUT_SECONDS=25
WEBSITE_MAX_RESPONSE_MB=15

OCR_ENABLED=true
OCR_LANGUAGES=eng,tam

THREAT_INTEL_ENABLED=false
THREAT_INTEL_SOURCE_CONFIG=./config/threat_sources.yaml

MONITORING_ENABLED=false
MONITORING_DEFAULT_INTERVAL_HOURS=24

GEOSPATIAL_ENABLED=false
GEOSPATIAL_MIN_AGGREGATION_COUNT=5

LOG_LEVEL=INFO
```

Configuration must be validated at startup. Disabled integrations must show “Not Configured” or “Disabled”, not “Clean”.

---

## 16. Documentation deliverables

Maintain:
- `README.md` — project setup, capabilities, limitations, and demo.
- `docs/ARCHITECTURE.md` — components, data flow, trust boundaries.
- `docs/DATABASE.md` — ERD and migration policy.
- `docs/API.md` — routes, schemas, permissions, errors.
- `docs/SECURITY.md` — threat model, SSRF, prompt injection, privacy, secrets.
- `docs/EVIDENCE_HANDLING.md` — acquisition, hashing, custody, export.
- `docs/AI_GOVERNANCE.md` — model versions, evaluation, limitations, human review.
- `docs/OPERATIONS.md` — local deployment, backups, monitoring, troubleshooting.
- `docs/TRACEABILITY.md` — R01–R18 and E01–E10 mapped to code, tests, and UI.
- `docs/DEMO_SCRIPT.md` — fictional end-to-end demo.

---

## 17. AI coding agent rules of engagement

You are the lead engineer implementing CyberSentinel AI. Follow these rules:

1. Read this entire `CONTEXT.md` before making changes.
2. Inspect the existing repository before creating, moving, or replacing files.
3. Do not assume the repository is empty. Do not overwrite working code without explaining why.
4. Start with **Task 0 — Repository Audit and Implementation Plan**. Do not immediately generate the entire application.
5. Present the proposed plan, affected files, dependencies, schema changes, and tests before each major task.
6. Implement one bounded task at a time.
7. Keep the project runnable after every task.
8. Write tests with the feature; do not postpone all testing until the end.
9. Run tests, lint, type checks, and relevant security checks. Report exact commands and results.
10. Never fabricate a successful integration, source result, test, screenshot, model output, or completed feature.
11. Do not hardcode secrets, API keys, passwords, or private URLs.
12. Use synthetic data unless authorised real data is explicitly provided for a permitted environment.
13. Never send complaint contents or personal data to public AI APIs.
14. Do not create autonomous enforcement, blocking, takedown, notice dispatch, payment, or account-access functions.
15. Use typed interfaces, service boundaries, structured logging, migrations, and documentation.
16. Keep AI-generated recommendations separate from analyst decisions.
17. Preserve exact/fuzzy/inferred relationship distinctions.
18. Make unknown, unavailable, failed, and not-checked states explicit.
19. Ask for human approval before moving to the next major phase if the user requested gated development.
20. At the end of each task, report: files changed, behavior implemented, tests run, results, known limitations, security considerations, and next proposed task.

### Initial instruction to the coding agent

> Read the complete `CONTEXT.md`. You are the lead developer and implementation auditor for CyberSentinel AI. Begin with Task 0 — Repository Audit and Implementation Plan. Inspect the existing repository and compare it against the official Track 2 baseline R01–R18 and enhancement requirements E01–E10. Do not write the whole application in one pass. Produce a repository assessment, architecture plan, phased backlog, dependency list, risk register, and test strategy. Wait for approval before implementing Phase 1. Preserve all official requirements, local-first privacy, safe passive inspection, evidence integrity, and mandatory human verification.

---

## 18. Final acceptance checklist

### Official baseline
- [ ] R01 NCRP CSV/XLSX ingestion and validation.
- [ ] R02 All listed cyber-indicator types extracted with provenance.
- [ ] R03 Exact/fuzzy intelligence correlation and domain status.
- [ ] R04 Controlled website inspection, screenshots, redirects, failures, hashes.
- [ ] R05 RDAP/DNS/IP/ASN/hosting/CDN/TLS intelligence.
- [ ] R06 Authorised blacklist checks with all required statuses and provenance.
- [ ] R07 Public payment mode and red-flag analysis; no transactions.
- [ ] R08 Configurable payment risk score.
- [ ] R09 Website red-flag analysis.
- [ ] R10 Configurable website risk score with full explanation.
- [ ] R11 Configurable website/fraud categories.
- [ ] R12 Mandatory human verification and review history.
- [ ] R13 Infrastructure correlation with caveats.
- [ ] R14 Website/payment evidence capture and preservation.
- [ ] R15 Draft Section 79(3)(b) notices in DOCX/PDF, human approval only.
- [ ] R16 Periodic monitoring and alerts.
- [ ] R17 Consolidated outputs and CSV/XLSX export.
- [ ] R18 Local-first, authorised sources, explainability, privacy, and human-in-loop controls.

### Advanced enhancements
- [ ] E01 Advanced Intelligence Graph.
- [ ] E02 AI Investigation Copilot.
- [ ] E03 Website Impersonation and Clone Detection.
- [ ] E04 Predictive Cybercrime Intelligence.
- [ ] E05 Digital Evidence Vault and Chain of Custody.
- [ ] E06 Digital Twin of a Fraud Campaign.
- [ ] E07 Multilingual OCR and Extraction.
- [ ] E08 Geospatial Cybercrime Intelligence Dashboard.
- [ ] E09 Automated Investigation Timeline.
- [ ] E10 Advanced Infrastructure Fingerprinting.

### Release gate
The application is ready for demonstration only when the core end-to-end workflow works on synthetic data, all demonstrated integrations are real or explicitly labelled simulated, mandatory safety controls pass tests, and every displayed finding can be traced to evidence or clearly marked as an AI hypothesis.
