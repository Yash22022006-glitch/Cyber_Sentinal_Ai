import React, { useEffect, useState } from 'react';
import {
  Play,
  Globe,
  ShieldAlert,
  CreditCard,
  CheckSquare,
  ArrowLeft,
  Eye,
  Maximize2,
  Minimize2,
  SearchCheck,
} from 'lucide-react';
import { apiRequest, fetchAuthorizedBlobUrl } from '../lib/api';
import { t } from '../lib/i18n';
import { CopyTextButton, EmptyState, InlineBanner, RiskBar } from './ui/Primitives';
import type { AuthUser, SystemFeaturesHealth, UiLang } from '../types';

interface DossierResponse {
  indicator: {
    id: string;
    indicator_type: string;
    original_value: string;
    normalized_value: string;
    canonical_value: string | null;
    intel_status: string;
    extraction_method: string;
    confidence: number;
    first_seen_at: string;
    last_seen_at: string;
  };
  complaints: Array<{
    id: string;
    complaint_id_external: string;
    complaint_date: string | null;
    crime_additional_information: string;
    source_field: string;
    source_excerpt: string;
    is_synthetic: number;
  }>;
  intelligenceMatches: Array<{
    id: string;
    match_status: string;
    match_type: string;
    matched_value: string;
    reason: string;
    confidence: number;
    source_reference: string;
    is_synthetic: number;
  }>;
  domainObservations: Array<{
    id: string;
    observed_at: string;
    lookup_status: string;
    rdap_json: string | null;
    dns_json: string | null;
    ip_addresses_json: string | null;
    nameservers_json: string | null;
    mx_json: string | null;
    tls_json: string | null;
    error_message: string | null;
  }>;
  websiteInspections: Array<{
    id: string;
    requested_url: string;
    final_url: string | null;
    redirect_chain_json: string;
    inspected_at: string;
    status: string;
    http_status: number | null;
    page_title: string | null;
    visible_text_excerpt: string | null;
    detected_elements_json: string;
    failure_reason: string | null;
    ssrf_policy_decision: string;
  }>;
  paymentObservations: Array<{
    id: string;
    payment_mode: string;
    gateway_name: string | null;
    gateway_domain: string | null;
    public_identifier: string | null;
    beneficiary_visibility: string;
    gateway_authorized_state: string;
  }>;
  websiteRisk: {
    id: string;
    ruleset_version: string;
    normalized_score: number;
    red_flag_count: number;
    applicable_criteria_count: number;
    risk_level: string;
    flags: Array<{
      id: string;
      rule_key: string;
      name: string;
      category: string;
      severity: string;
      weight: number;
      detected: number;
      explanation: string;
      reviewer_status: string;
    }>;
  } | null;
  paymentRisk: {
    id: string;
    ruleset_version: string;
    normalized_score: number;
    red_flag_count: number;
    applicable_criteria_count: number;
    risk_level: string;
    flags: Array<{
      id: string;
      rule_key: string;
      name: string;
      severity: string;
      weight: number;
      detected: number;
      explanation: string;
      reviewer_status: string;
    }>;
  } | null;
  aiClassifications: Array<{
    id: string;
    category: string;
    confidence: number;
    model_name: string;
    model_version: string;
    explanation: string;
    evidence_references_json: string;
    created_at: string;
  }>;
  humanReviews: Array<{
    id: string;
    reviewer_name: string;
    decision: string;
    final_category: string;
    remarks: string;
    reviewed_at: string;
  }>;
  evidenceItems: Array<{
    id: string;
    evidence_type: string;
    original_filename: string;
    mime_type: string;
    sha256: string;
    acquired_at: string;
  }>;
  relationships: Array<{
    id: string;
    source_value: string;
    target_value: string;
    relationship_type: string;
    match_basis: string;
    confidence: number;
    explanation: string;
  }>;
  impersonationAssessments?: Array<{
    id: string;
    brand_name: string;
    official_domain: string;
    domain_similarity: number;
    text_similarity: number;
    overall_similarity: number;
    recommendation: string;
    human_status: string;
    created_at: string;
  }>;
  infrastructureFingerprints?: Array<{
    id: string;
    domain: string;
    retrieval_time: string;
    source_confidence: number;
    fingerprint_hash: string;
    normalized_fingerprint_json: string;
  }>;
  timelineEvents?: Array<{
    id: string;
    event_type: string;
    event_time: string;
    actor_id: string;
    summary: string;
  }>;
}

interface InvestigationWorkspaceViewProps {
  indicatorId: string | null;
  user: AuthUser;
  lang: UiLang;
  onBack: () => void;
}

export function InvestigationWorkspaceView({ indicatorId, user, lang, onBack }: InvestigationWorkspaceViewProps) {
  const [dossier, setDossier] = useState<DossierResponse | null>(null);
  const [categories, setCategories] = useState<Array<{ key: string; label: string }>>([]);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [snapshotZoomed, setSnapshotZoomed] = useState(false);
  const [leftTab, setLeftTab] = useState<'evidence' | 'domain' | 'payments' | 'infra_timeline'>('evidence');
  const [flagFilter, setFlagFilter] = useState<'triggered' | 'all'>('triggered');
  const [busyStep, setBusyStep] = useState<string | null>(null);
  const [websiteInspectionEnabled, setWebsiteInspectionEnabled] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Human Verification form
  const [decision, setDecision] = useState<'accept' | 'reject' | 'modify' | 'further_examination' | 'benign'>('accept');
  const [finalCategory, setFinalCategory] = useState('phishing');
  const [remarks, setRemarks] = useState('');

  const loadDossier = async () => {
    if (!indicatorId) return;
    setError(null);
    const [dRes, catRes, hRes] = await Promise.all([
      apiRequest<DossierResponse>(`/indicators/${indicatorId}`),
      apiRequest<{ categories: Array<{ key: string; label: string }> }>('/categories'),
      apiRequest<{ features?: SystemFeaturesHealth }>('/health'),
    ]);
    setDossier(dRes);
    setCategories(catRes.categories);
    if (hRes.features) {
      setWebsiteInspectionEnabled(Boolean(hRes.features.websiteInspectionEnabled));
    }
    if (dRes.aiClassifications[0]?.category) {
      setFinalCategory(dRes.aiClassifications[0].category);
    }

    const snap = dRes.evidenceItems.find((e) => e.evidence_type === 'website_snapshot');
    if (snap) {
      try {
        const blobUrl = await fetchAuthorizedBlobUrl(`/evidence/${snap.id}/download`);
        setSnapshotUrl(blobUrl);
      } catch {
        setSnapshotUrl(null);
      }
    } else {
      setSnapshotUrl(null);
    }
  };

  useEffect(() => {
    loadDossier();
    return () => {
      if (snapshotUrl) URL.revokeObjectURL(snapshotUrl);
    };
  }, [indicatorId]);

  if (!indicatorId) {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
        <EmptyState
          icon={SearchCheck}
          title="No Indicator Dossier Open"
          description="Select any indicator from Indicators & Triage to inspect linked NCRP complaints, DNS/TLS/RDAP telemetry, safe page snapshots, and 16-flag payment scoring."
          action={
            <button
              onClick={onBack}
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold"
            >
              Browse Indicators
            </button>
          }
        />
      </div>
    );
  }

  if (!dossier) {
    return (
      <div className="p-8 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-sm text-slate-500">
        Loading investigation dossier...
      </div>
    );
  }

  const canAct = user.role === 'investigator' || user.role === 'reviewer';

  const runAction = async (endpoint: string, label: string) => {
    setBusyStep(label);
    setError(null);
    try {
      await apiRequest(`/indicators/${indicatorId}/${endpoint}`, { method: 'POST' });
      await loadDossier();
    } catch (err) {
      setError(err instanceof Error ? err.message : `${label} failed.`);
    } finally {
      setBusyStep(null);
    }
  };

  const handleFlagDecision = async (flagId: string, reviewerStatus: 'Confirmed' | 'Rejected') => {
    await apiRequest(`/risk-flags/${flagId}/review`, {
      method: 'PATCH',
      body: JSON.stringify({ reviewerStatus }),
    });
    await loadDossier();
  };

  const handleHumanReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyStep('review');
    setError(null);
    try {
      await apiRequest(`/indicators/${indicatorId}/reviews`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          finalCategory,
          remarks,
          classificationId: dossier.aiClassifications[0]?.id,
        }),
      });
      setRemarks('');
      await loadDossier();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save human review.');
    } finally {
      setBusyStep(null);
    }
  };

  const domObs = dossier.domainObservations[0];
  const rdapObj = domObs?.rdap_json ? JSON.parse(domObs.rdap_json) : null;
  const ips: string[] = domObs?.ip_addresses_json ? JSON.parse(domObs.ip_addresses_json) : [];
  const ns: string[] = domObs?.nameservers_json ? JSON.parse(domObs.nameservers_json) : [];
  const tlsObj = domObs?.tls_json ? JSON.parse(domObs.tls_json) : null;
  const webInsp = dossier.websiteInspections[0];
  const webElems = webInsp ? JSON.parse(webInsp.detected_elements_json) : null;
  const latestAi = dossier.aiClassifications[0];
  const latestHuman = dossier.humanReviews[0];
  const allFlags = [...(dossier.websiteRisk?.flags || []), ...(dossier.paymentRisk?.flags || [])];
  const visibleFlags = flagFilter === 'triggered' ? allFlags.filter((f) => f.detected === 1) : allFlags;
  const snapEvidence = dossier.evidenceItems.find((e) => e.evidence_type === 'website_snapshot');

  return (
    <div className="space-y-6">
      {/* Executive Dossier Header */}
      <div className="p-5 sm:p-6 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <button
              onClick={onBack}
              aria-label="Back to indicators"
              className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-lg sm:text-xl font-bold font-mono text-slate-900 dark:text-slate-50 break-all">
                  {dossier.indicator.normalized_value}
                </h1>
                <CopyTextButton value={dossier.indicator.normalized_value} label="Copy Value" />
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
                <span className="font-mono">{dossier.indicator.indicator_type}</span>
                <span>·</span>
                <span className="font-semibold text-slate-700 dark:text-slate-200">{dossier.indicator.intel_status}</span>
                <span>·</span>
                <span className="font-mono tabular-nums">{dossier.complaints.length} linked complaint(s)</span>
                <span>·</span>
                <span className="font-mono tabular-nums">First seen {dossier.indicator.first_seen_at.slice(0, 10)}</span>
              </div>
            </div>
          </div>

          {canAct && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                onClick={() => runAction('investigate', 'full')}
                disabled={Boolean(busyStep)}
                className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{busyStep === 'full' ? 'Running Pipeline...' : 'Run Full Investigation'}</span>
              </button>
              {(dossier.indicator.indicator_type === 'domain' || dossier.indicator.indicator_type === 'url') && (
                <>
                  <button
                    onClick={() => runAction('domain-enrichment', 'domain')}
                    disabled={Boolean(busyStep)}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                  >
                    {busyStep === 'domain' ? 'Enriching...' : 'DNS / RDAP'}
                  </button>
                  <button
                    onClick={() => runAction('website-inspection', 'inspect')}
                    disabled={!websiteInspectionEnabled || Boolean(busyStep)}
                    title={
                      websiteInspectionEnabled
                        ? 'Run SSRF-guarded safe public page inspection'
                        : 'Disabled by environment configuration (WEBSITE_INSPECTION_ENABLED=false)'
                    }
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap disabled:opacity-50"
                  >
                    {busyStep === 'inspect' ? 'Inspecting...' : 'Safe Page Inspect'}
                  </button>
                  <button
                    onClick={async () => {
                      setBusyStep('fp');
                      try {
                        await apiRequest('/infrastructure/fingerprints/run', { method: 'POST', body: JSON.stringify({ indicatorId }) });
                        await loadDossier();
                        setLeftTab('infra_timeline');
                      } finally {
                        setBusyStep(null);
                      }
                    }}
                    disabled={Boolean(busyStep)}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                  >
                    {busyStep === 'fp' ? 'Snapshotting...' : 'Capture Fingerprint'}
                  </button>
                  <button
                    onClick={async () => {
                      setBusyStep('imp');
                      try {
                        await apiRequest('/impersonation/assessments', { method: 'POST', body: JSON.stringify({ indicatorId }) });
                        await loadDossier();
                        setLeftTab('infra_timeline');
                      } finally {
                        setBusyStep(null);
                      }
                    }}
                    disabled={Boolean(busyStep)}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                  >
                    {busyStep === 'imp' ? 'Checking Clone...' : 'Clone Check'}
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* Summary Score & Status Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs">
          <div className="space-y-1">
            <div className="text-slate-500">Website Technical Risk</div>
            <RiskBar score={dossier.websiteRisk?.normalized_score ?? null} level={dossier.websiteRisk?.risk_level} />
          </div>
          <div className="space-y-1">
            <div className="text-slate-500">Payment Infrastructure Risk (16 Criteria)</div>
            <RiskBar score={dossier.paymentRisk?.normalized_score ?? null} level={dossier.paymentRisk?.risk_level} />
          </div>
          <div className="space-y-1">
            <div className="text-slate-500">Authorised Officer Status</div>
            <div className="font-semibold text-sm">
              {latestHuman ? (
                <span className="text-emerald-700 dark:text-emerald-400">
                  {latestHuman.decision.toUpperCase()} · {latestHuman.final_category}
                </span>
              ) : (
                <span className="text-amber-700 dark:text-amber-400">Awaiting Human Verification</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {error && <InlineBanner tone="error">{error}</InlineBanner>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 Cols: Tabbed Technical Intelligence */}
        <div className="lg:col-span-7 space-y-5">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg w-fit">
            {[
              { id: 'evidence' as const, label: `Complaints & Correlation (${dossier.complaints.length + dossier.intelligenceMatches.length})` },
              { id: 'domain' as const, label: 'Domain DNS / RDAP & Capture' },
              { id: 'payments' as const, label: `Payments & Red Flags (${allFlags.filter((f) => f.detected === 1).length})` },
              { id: 'infra_timeline' as const, label: `Fingerprints, Clones & Timeline (${(dossier.timelineEvents || []).length})` },
            ].map((tabItem) => (
              <button
                key={tabItem.id}
                type="button"
                onClick={() => setLeftTab(tabItem.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  leftTab === tabItem.id
                    ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-50 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tabItem.label}
              </button>
            ))}
          </div>

          {leftTab === 'evidence' && (
            <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-5">
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Source NCRP Complaints ({dossier.complaints.length})
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {dossier.complaints.map((c) => (
                    <div key={c.id} className="p-3.5 text-xs space-y-1.5">
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 flex items-center justify-between gap-2">
                        <span>
                          {c.complaint_id_external} · {c.source_field}
                          {c.is_synthetic ? ' (Synthetic)' : ''}
                        </span>
                        <span className="text-slate-400 font-normal">{c.complaint_date || 'N/A'}</span>
                      </div>
                      <div className="text-slate-600 dark:text-slate-300 leading-relaxed">"{c.source_excerpt}"</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Local Intelligence Matches ({dossier.intelligenceMatches.length})
                </h3>
                {dossier.intelligenceMatches.length === 0 ? (
                  <p className="text-xs text-slate-500">No repeat complaint, watchlist, or look-alike matches recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                    {dossier.intelligenceMatches.map((m) => (
                      <div key={m.id} className="p-3.5 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2 font-semibold">
                          <span className={m.match_type === 'fuzzy_lookalike' ? 'text-amber-700 dark:text-amber-400' : 'text-red-700 dark:text-red-400'}>
                            {m.match_status} · {m.match_type === 'fuzzy_lookalike' ? 'Fuzzy Look-Alike Candidate (Advisory)' : 'Exact Match'}
                          </span>
                          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            {Math.round(m.confidence * 100)}%
                          </span>
                        </div>
                        <div className="text-slate-600 dark:text-slate-300">{m.reason}</div>
                        <div className="text-[11px] font-mono text-slate-400">Source: {m.source_reference}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {leftTab === 'domain' && (
            <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-5">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Domain DNS / TLS / RDAP Telemetry
                </h3>
              </div>

              {domObs ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-[#F6F8FB] dark:bg-slate-950/60">
                  <div className="space-y-1.5">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">DNS & Hosting</div>
                    <div>Lookup Status: <span className="font-mono">{domObs.lookup_status}</span></div>
                    <div className="font-mono break-all">IPs: {ips.length ? ips.join(', ') : 'Unavailable'}</div>
                    <div className="font-mono break-all">NS: {ns.length ? ns.join(', ') : 'Unavailable'}</div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">RDAP & TLS Certificate</div>
                    <div>RDAP: {rdapObj?.status || 'Not Checked'} {rdapObj?.data?.registrar ? `(${rdapObj.data.registrar})` : ''}</div>
                    <div className="font-mono tabular-nums">Domain Age: {rdapObj?.data?.domainAgeDays ?? 'Unavailable'} days</div>
                    <div>TLS Issuer: {tlsObj?.issuer || tlsObj?.status || 'Unavailable'}</div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">Domain intelligence not checked yet (unverified domains are never assumed clean).</p>
              )}

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Safe Public Page Inspection</h4>
                {!websiteInspectionEnabled && (
                  <InlineBanner tone="warning">
                    Live public website inspection is currently disabled (WEBSITE_INSPECTION_ENABLED=false) until authorised target controls are verified.
                  </InlineBanner>
                )}
                {webInsp ? (
                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-3.5 rounded-xl bg-[#F6F8FB] dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                      <div><span className="text-slate-500">Outcome:</span> <span className="font-semibold">{webInsp.status}</span></div>
                      <div><span className="text-slate-500">HTTP Status:</span> <span className="font-mono tabular-nums">{webInsp.http_status ?? 'N/A'}</span></div>
                      <div className="sm:col-span-2 font-mono truncate"><span className="text-slate-500">Final URL:</span> {webInsp.final_url || 'None'}</div>
                      <div className="sm:col-span-2"><span className="text-slate-500">SSRF Policy:</span> <span className="font-mono">{webInsp.ssrf_policy_decision}</span></div>
                    </div>
                    {webInsp.failure_reason && <InlineBanner tone="warning">Inspection Outcome: {webInsp.failure_reason}</InlineBanner>}
                    {webElems && (
                      <div className="text-slate-600 dark:text-slate-400">
                        Login Form: {webElems.hasLoginForm ? 'Detected' : 'No'} · Payment Elements: {webElems.hasPaymentForm ? 'Detected' : 'No'} · Claims: {(webElems.suspiciousClaims || []).join(', ') || 'None'}
                      </div>
                    )}
                    {snapshotUrl && (
                      <div className="space-y-2 pt-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                            <Eye className="w-3.5 h-3.5" />
                            <span>Preserved Capture Snapshot</span>
                            {snapEvidence && (
                              <span className="font-mono text-[11px] font-normal text-slate-400">
                                ({snapEvidence.sha256.slice(0, 12)}...)
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => setSnapshotZoomed(!snapshotZoomed)}
                            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium flex items-center gap-1"
                          >
                            {snapshotZoomed ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
                            <span>{snapshotZoomed ? 'Standard View' : 'Expand'}</span>
                          </button>
                        </div>
                        <img
                          src={snapshotUrl}
                          alt="Website inspection evidence snapshot"
                          referrerPolicy="no-referrer"
                          className={`rounded-xl border border-slate-200 dark:border-slate-800 transition-all ${
                            snapshotZoomed ? 'w-full max-h-[600px] object-contain bg-slate-950' : 'w-full max-h-72 object-cover'
                          }`}
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">Safe public website inspection has not been run yet.</p>
                )}
              </div>
            </div>
          )}

          {leftTab === 'payments' && (
            <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-5">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Public Payment Mechanisms ({dossier.paymentObservations.length})
                </h3>
              </div>

              {dossier.paymentObservations.length > 0 ? (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {dossier.paymentObservations.map((p) => (
                    <div key={p.id} className="p-3.5 text-xs space-y-1">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {p.payment_mode} {p.gateway_name ? `(${p.gateway_name})` : ''} {p.public_identifier ? `· ${p.public_identifier}` : ''}
                      </div>
                      <div className="text-slate-500">
                        Beneficiary Visibility: {p.beneficiary_visibility} · Gateway Authorisation: {p.gateway_authorized_state}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">No public payment mechanisms detected yet.</p>
              )}

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Explainable Risk Criteria (Ruleset v{dossier.websiteRisk?.ruleset_version || '2026.1.0'})
                  </div>
                  <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setFlagFilter('triggered')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium ${
                        flagFilter === 'triggered' ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-50 shadow-xs' : 'text-slate-500'
                      }`}
                    >
                      Triggered ({allFlags.filter((f) => f.detected === 1).length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setFlagFilter('all')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium ${
                        flagFilter === 'all' ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-50 shadow-xs' : 'text-slate-500'
                      }`}
                    >
                      All Rules ({allFlags.length})
                    </button>
                  </div>
                </div>

                {visibleFlags.length === 0 ? (
                  <p className="text-xs text-slate-500">Run investigation pipeline to evaluate risk criteria.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                    {visibleFlags.map((flag) => (
                      <div key={flag.id} className="p-3.5 text-xs flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-2">
                            <span className="font-mono text-slate-500">{flag.rule_key}</span>
                            <span>{flag.name}</span>
                            <span className="font-mono tabular-nums text-slate-500">Weight {flag.weight}</span>
                            <span className={flag.detected === 1 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}>
                              {flag.detected === 1 ? 'Triggered' : 'Not Detected'}
                            </span>
                          </div>
                          <div className="text-slate-600 dark:text-slate-400">{flag.explanation}</div>
                        </div>
                        {flag.detected === 1 && canAct ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="font-mono text-[11px] text-slate-500 mr-1">{flag.reviewer_status}</span>
                            <button
                              onClick={() => handleFlagDecision(flag.id, 'Confirmed')}
                              className="px-2.5 py-1 rounded-md border border-emerald-300 dark:border-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 text-[11px] font-medium"
                            >
                              Confirm
                            </button>
                            <button
                              onClick={() => handleFlagDecision(flag.id, 'Rejected')}
                              className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 text-[11px] font-medium"
                            >
                              Reject
                            </button>
                          </div>
                        ) : (
                          <span className="font-mono text-[11px] text-slate-400 shrink-0">{flag.reviewer_status}</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {leftTab === 'infra_timeline' && (
            <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-5 text-xs">
              <div className="space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Brand Impersonation Assessments ({dossier.impersonationAssessments?.length || 0})
                </h3>
                {!dossier.impersonationAssessments?.length ? (
                  <p className="text-slate-500">No clone checks run yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                    {dossier.impersonationAssessments.map((ia) => (
                      <div key={ia.id} className="p-3 space-y-1">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {ia.recommendation} vs {ia.brand_name} ({ia.official_domain})
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          Composite: {Math.round(ia.overall_similarity * 100)}% · Domain: {Math.round(ia.domain_similarity * 100)}% · Text: {Math.round(ia.text_similarity * 100)}% · Review: {ia.human_status}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Infrastructure Fingerprint Snapshots ({dossier.infrastructureFingerprints?.length || 0})
                </h3>
                {!dossier.infrastructureFingerprints?.length ? (
                  <p className="text-slate-500">No infrastructure fingerprint snapshots captured yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                    {dossier.infrastructureFingerprints.map((fp) => {
                      const norm = JSON.parse(fp.normalized_fingerprint_json || '{}');
                      return (
                        <div key={fp.id} className="p-3 space-y-1 font-mono">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            Hash {fp.fingerprint_hash.slice(0, 16)}... · Conf {Math.round(fp.source_confidence * 100)}%
                          </div>
                          <div className="text-[11px] text-slate-500">
                            IPs: {(norm.ipSet || []).join(', ') || 'None'} · NS: {(norm.nameservers || []).join(', ') || 'None'} · Registrar: {norm.registrar || 'Unavailable'}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Indicator Timeline ({dossier.timelineEvents?.length || 0})
                </h3>
                {!dossier.timelineEvents?.length ? (
                  <p className="text-slate-500">No timeline events recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                    {dossier.timelineEvents.map((ev) => (
                      <div key={ev.id} className="p-3 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{ev.summary}</div>
                          <div className="font-mono text-[11px] text-slate-500">{ev.event_type} · {ev.actor_id}</div>
                        </div>
                        <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">{ev.event_time.slice(0, 19)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right 5 Cols: AI Advisory + Mandatory Officer Verification */}
        <div className="lg:col-span-5 space-y-5 lg:sticky lg:top-20">
          <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  AI Recommendation (Advisory Only)
                </h3>
              </div>
              {latestAi && (
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  Conf: {Math.round(latestAi.confidence * 100)}%
                </span>
              )}
            </div>

            {latestAi ? (
              <div className="space-y-2 text-xs">
                <div className="text-base font-bold text-slate-900 dark:text-slate-50 font-mono">{latestAi.category}</div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{latestAi.explanation}</p>
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 font-mono text-[11px] text-slate-500">
                  {latestAi.model_name}@{latestAi.model_version} · Refs: {JSON.parse(latestAi.evidence_references_json).join(', ')}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">Run investigation pipeline to generate an unverified local AI recommendation.</p>
            )}
          </div>

          <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center gap-2">
              <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Authorised Human Verification
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{t('advisoryBanner', lang)}</p>

            {canAct && (
              <form onSubmit={handleHumanReview} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Reviewer Decision</label>
                  <select
                    value={decision}
                    onChange={(e) => setDecision(e.target.value as typeof decision)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="accept">Accept AI Recommendation</option>
                    <option value="modify">Modify Category</option>
                    <option value="reject">Reject AI Recommendation</option>
                    <option value="further_examination">Mark for Further Examination</option>
                    <option value="benign">Mark Benign / False Positive</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Final Verified Category</label>
                  <select
                    value={finalCategory}
                    onChange={(e) => setFinalCategory(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {categories.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Officer Remarks *</label>
                  <textarea
                    required
                    rows={3}
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Record verification rationale and supporting evidence notes..."
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busyStep === 'review'}
                  className="w-full py-2.5 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  {busyStep === 'review' ? 'Recording Audit Decision...' : 'Record Verified Human Decision'}
                </button>
              </form>
            )}

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Verification History ({dossier.humanReviews.length})
              </div>
              {dossier.humanReviews.length === 0 ? (
                <p className="text-xs text-slate-500">No human review recorded yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {dossier.humanReviews.map((r) => (
                    <div key={r.id} className="py-2.5 text-xs space-y-0.5">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {r.decision.toUpperCase()} → {r.final_category}
                      </div>
                      <div className="text-slate-600 dark:text-slate-400">{r.remarks}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {r.reviewer_name} · {r.reviewed_at.slice(0, 19)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
