import React, { useEffect, useState } from 'react';
import { Database, RefreshCw, ArrowRight, FileSpreadsheet, Target, CheckSquare, FileText, Bell, Activity } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { t } from '../lib/i18n';
import { EmptyState, InlineBanner, PageHeader } from './ui/Primitives';
import type { AuthUser, NavSection, UiLang } from '../types';

interface DashboardData {
  metrics: {
    complaintsImported: number;
    complaintsProcessed: number;
    indicatorsExtracted: number;
    domainsInvestigated: number;
    totalCases: number;
    awaitingReview: number;
  };
  indicatorStatuses: Array<{ intel_status: string; c: number }>;
  riskDistribution: Array<{ risk_level: string; c: number }>;
  openAlerts: Array<{ id: string; indicator_value: string; severity: string; title: string; created_at: string }>;
  recentActivity: Array<{ id: string; actor_username: string; action: string; entity_type: string; timestamp: string }>;
}

interface OverviewViewProps {
  user: AuthUser;
  lang: UiLang;
  onNavigate: (section: NavSection) => void;
}

export function OverviewView({ user, lang, onNavigate }: OverviewViewProps) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<DashboardData>('/dashboard');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, []);

  const handleSeedDemo = async () => {
    setSeeding(true);
    setStatusMessage(null);
    setError(null);
    try {
      const res = await apiRequest<{ complaintsImported: number; indicatorsProcessed: number }>('/demo/seed', {
        method: 'POST',
      });
      setStatusMessage(
        `Synthetic fixtures loaded: ${res.complaintsImported} fictional NCRP complaints, ${res.indicatorsProcessed} indicators, and 1 synthetic CDR/Bank case.`
      );
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load synthetic demo dataset.');
    } finally {
      setSeeding(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="h-14 border-b border-slate-200 dark:border-slate-800" />
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-24 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800" />
          ))}
        </div>
      </div>
    );
  }

  const m = data?.metrics || {
    complaintsImported: 0,
    complaintsProcessed: 0,
    indicatorsExtracted: 0,
    domainsInvestigated: 0,
    totalCases: 0,
    awaitingReview: 0,
  };

  const isEmptyWorkspace = m.complaintsImported === 0 && m.totalCases === 0;
  const totalStatuses = Math.max(1, (data?.indicatorStatuses || []).reduce((acc, s) => acc + s.c, 0));
  const totalRisks = Math.max(1, (data?.riskDistribution || []).reduce((acc, r) => acc + r.c, 0));

  const riskBarColor = (level: string) => {
    const l = level.toLowerCase();
    if (l === 'critical') return 'bg-red-600 dark:bg-red-500';
    if (l === 'high') return 'bg-amber-600 dark:bg-amber-500';
    if (l === 'medium') return 'bg-blue-600 dark:bg-blue-500';
    return 'bg-emerald-600 dark:bg-emerald-500';
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={lang === 'ta' ? 'விசாரணை மேற்பார்வை' : 'Investigation Workspace Overview'}
        subtitle="Real-time local database metrics · Traceable provenance · Mandatory officer verification"
        actions={
          <>
            {(user.role === 'admin' || user.role === 'investigator') && (
              <button
                onClick={handleSeedDemo}
                disabled={seeding}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Database className="w-3.5 h-3.5" />
                <span>{seeding ? 'Loading Fixtures...' : t('loadSyntheticDemo', lang)}</span>
              </button>
            )}
            <button
              onClick={loadDashboard}
              className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </>
        }
      />

      {error && <InlineBanner tone="error">{error}</InlineBanner>}
      {statusMessage && <InlineBanner tone="info">{statusMessage}</InlineBanner>}

      {isEmptyWorkspace && (
        <div className="p-6 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-1.5 max-w-2xl">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-50 font-display">
              Clean Local Database Ready
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              No NCRP complaints or investigation cases have been ingested yet. Upload an NCRP CSV/XLSX spreadsheet, open a Case CoWork folder, or load clearly labelled synthetic demo fixtures to explore the full pipeline.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              onClick={() => onNavigate('ncrp')}
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Import NCRP Spreadsheet
            </button>
            <button
              onClick={() => onNavigate('cases')}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              Open Cases & Chat
            </button>
          </div>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        {[
          { label: 'Complaints Imported', val: m.complaintsImported, hint: 'NCRP rows', nav: 'ncrp' as NavSection },
          { label: 'Indicators Extracted', val: m.indicatorsExtracted, hint: 'Deduplicated', nav: 'indicators' as NavSection },
          { label: 'Domains Investigated', val: m.domainsInvestigated, hint: 'DNS / TLS / RDAP', nav: 'indicators' as NavSection },
          { label: 'Awaiting Review', val: m.awaitingReview, hint: 'Officer sign-off', nav: 'review' as NavSection },
          { label: 'Active Cases', val: m.totalCases, hint: 'Case CoWork', nav: 'cases' as NavSection },
          { label: 'Open Alerts', val: data?.openAlerts.length || 0, hint: 'Monitor deltas', nav: 'monitoring' as NavSection },
        ].map((item) => (
          <button
            key={item.label}
            onClick={() => onNavigate(item.nav)}
            className="group text-left p-4 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-500 transition-colors flex flex-col justify-between"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">{item.label}</span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors shrink-0" />
            </div>
            <div className="mt-3 flex items-baseline justify-between gap-2">
              <span className="text-2xl font-bold text-slate-900 dark:text-slate-50 font-mono tabular-nums">
                {item.val}
              </span>
              <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate">{item.hint}</span>
            </div>
          </button>
        ))}
      </div>

      {/* Operational Workflow Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            step: '01.',
            title: 'Ingest & Preserve',
            desc: 'Upload NCRP spreadsheets or read-only case evidence folders (CDR, IPDR, CAF, Bank).',
            icon: FileSpreadsheet,
            nav: 'ncrp' as NavSection,
            cta: 'Go to Ingestion',
          },
          {
            step: '02.',
            title: 'Correlate & Enrich',
            desc: 'Run local watchlist correlation, fuzzy look-alike matching, DNS/RDAP & safe page inspection.',
            icon: Target,
            nav: 'indicators' as NavSection,
            cta: 'Triage Indicators',
          },
          {
            step: '03.',
            title: 'Officer Verification',
            desc: 'Confirm or override 16 payment flags and AI fraud category recommendations.',
            icon: CheckSquare,
            nav: 'review' as NavSection,
            cta: 'Open Review Queue',
          },
          {
            step: '04.',
            title: 'Notices & Reports',
            desc: 'Generate versioned PDF/DOCX reports, 22-column CSV/XLSX exports, and Section 79(3)(b) drafts.',
            icon: FileText,
            nav: 'reports' as NavSection,
            cta: 'Generate Documents',
          },
        ].map((stage) => {
          const Icon = stage.icon;
          return (
            <button
              key={stage.step}
              onClick={() => onNavigate(stage.nav)}
              className="text-left p-4 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors space-y-2"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{stage.step}</span>
                <Icon className="w-4 h-4 text-slate-400" />
              </div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{stage.title}</div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{stage.desc}</p>
              <div className="pt-1 text-xs font-semibold text-blue-700 dark:text-blue-400 inline-flex items-center gap-1">
                <span>{stage.cta}</span>
                <ArrowRight className="w-3 h-3" />
              </div>
            </button>
          );
        })}
      </div>

      {/* Analytics, Open Alerts & Audit Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-6">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
              Local Intelligence Status Breakdown
            </h3>
            {data?.indicatorStatuses.length ? (
              <div className="space-y-3">
                {data.indicatorStatuses.map((s) => {
                  const pct = Math.round((s.c / totalStatuses) * 100);
                  return (
                    <div key={s.intel_status} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-700 dark:text-slate-300">{s.intel_status}</span>
                        <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {s.c} ({pct}%)
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div className="h-full bg-blue-600 dark:bg-blue-500" style={{ width: `${Math.max(4, pct)}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-500">No indicators extracted yet.</p>
            )}
          </div>

          <div className="pt-5 border-t border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
              Website Risk Level Distribution
            </h3>
            {data?.riskDistribution.length ? (
              <div className="space-y-3">
                {data.riskDistribution.map((r) => {
                  const pct = Math.round((r.c / totalRisks) * 100);
                  return (
                    <div key={r.risk_level} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-700 dark:text-slate-300">{r.risk_level}</span>
                        <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {r.c} ({pct}%)
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div className={`h-full ${riskBarColor(r.risk_level)}`} style={{ width: `${Math.max(4, pct)}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-500">No risk assessments recorded yet.</p>
            )}
          </div>
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Recent Monitoring Alerts</h3>
            <button
              onClick={() => onNavigate('monitoring')}
              className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
            >
              <span>View all</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          {data?.openAlerts.length ? (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.openAlerts.map((a) => (
                <div key={a.id} className="py-3 space-y-1">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{a.title}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-slate-700 dark:text-slate-300">{a.indicator_value}</span>
                    <span>·</span>
                    <span className="text-amber-700 dark:text-amber-400 font-semibold">{a.severity}</span>
                    <span>·</span>
                    <span className="font-mono tabular-nums">{a.created_at.slice(0, 16)}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={Bell}
              title="No open alerts"
              description="Enable monitoring on an indicator to capture DNS, IP, or page availability deltas."
            />
          )}
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Recent Audit Events</h3>
            {(user.role === 'admin' || user.role === 'reviewer') && (
              <button
                onClick={() => onNavigate('governance')}
                className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
              >
                <span>Audit log</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
          {data?.recentActivity.length ? (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.recentActivity.map((ev) => (
                <div key={ev.id} className="py-2.5 text-xs flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-800 dark:text-slate-200 truncate">{ev.action}</div>
                    <div className="text-slate-500 dark:text-slate-400 truncate">
                      {ev.actor_username} · {ev.entity_type}
                    </div>
                  </div>
                  <div className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                    {ev.timestamp.slice(11, 19)}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={Activity}
              title="No events recorded"
              description="Every case access, import, review, and document action logs here."
            />
          )}
        </div>
      </div>
    </div>
  );
}
