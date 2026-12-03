# CyberSentinel AI — Security Threat Model

## Protected Assets
- Case records (CDR, IPDR, CAF, bank statements) and NCRP complaint narratives
- Evidence artifacts and cryptographic SHA-256 hashes
- Append-only audit trail
- User credentials and active session tokens

## Trust Boundaries & Mitigations
1. **Untrusted Submitted URLs / Webpages (SSRF & Hostile Content)**:
   - `ssrfGuard.ts` allows only `http:` and `https:`, rejects embedded credentials, resolves DNS prior to connection, blocks IPv4/IPv6 loopback, RFC1918 private, link-local (`169.254.169.254`), and ULA ranges, and re-validates every redirect hop (`redirect: 'manual'`).
   - Fetched HTML is parsed passively with `cheerio` without executing page scripts, submitting forms, or bypassing CAPTCHA/authentication.
2. **Untrusted Prompt / Narrative Data**:
   - Complaint narratives, webpages, and case rows are treated strictly as data; local AI outputs are validated with Zod schemas and grounded to stored record IDs.
3. **Authentication & Role Separation**:
   - Passwords are salted and hashed with `crypto.scryptSync` and verified via `crypto.timingSafeEqual`.
   - Login attempts are rate-limited; bearer tokens are held only in client memory (never `localStorage`/`sessionStorage`).
   - Backend enforces RBAC: Administrator accounts are blocked (`403 Forbidden`) from case chat, file parsing, and document generation.
4. **Path Traversal & Evidence Integrity**:
   - Evidence and output downloads verify `path.resolve(target).startsWith(path.resolve(baseDir) + path.sep)`.
   - Original case files are written read-only (`0o444`) with SHA-256 computed on raw intake bytes; generated documents are saved in `./outputs/` separately from `./evidence/`.
5. **Audit Tamper Evidence**:
   - `audit_events` has no update/delete API routes and computes a sequential SHA-256 hash chain (`previous_hash` -> `event_hash`).
