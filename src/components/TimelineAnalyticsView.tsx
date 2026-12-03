import React, { useEffect, useState } from 'react';
import { Clock, TrendingUp, MapPin, Plus, Play, AlertTriangle } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { EmptyState, InlineBanner, PageHeader } from './ui/Primitives';
import type { AuthUser, UiLang } from '../types';

interface TimelineEventRow {
  id: string;
  event_type: string;
  event_time: string;
  recorded_at: string;
  actor_type: string;
  actor_id: string;
  object_type: string;
  object_id: string;
  source_ref: string | null;
  summary: string;
  annotations: Array<{ id: string; annotation_type: string; note: string; created_by: string; created_at: string }>;
}

interface GeoCell {
  adminCode: string;
  adminName: string;
  region: string;
  gridX: number;
  gridY: number;
  count: number | null;
  suppressed: boolean;
  suppressionReason: string | null;
  containsSynthetic: boolean;
}

interface TimelineAnalyticsViewProps {
  user: AuthUser;
  lang: UiLang;
}

export function TimelineAnalyticsView({ user, lang }: TimelineAnalyticsViewProps) {
  const [tab, setTab] = useState<'timeline' | 'trends' | 'geo'>('timeline');
  const [error, setError] = useState<string | null>(null);

  // Timeline state (E09)
  const [events, setEvents] = useState<TimelineEventRow[]>([]);
  const [eventTypeFilter, setEventTypeFilter] = useState('all');
  const [annotTarget, setAnnotTarget] = useState<string | null>(null);
  const [annotType, setAnnotType] = useState<'analyst_note' | 'time_correction' | 'corroboration'>('analyst_note');
  const [annotNote, setAnnotNote] = useState('');

  // Predictive Analytics state (E04)
  const [dimension, setDimension] = useState<'date' | 'indicator_type' | 'location'>('date');
  const [trends, setTrends] = useState<{
    series: Array<{ label: string; count: number; suppressed: boolean }>;
    repeatedVelocityIndicators: Array<{ normalized_value: string; indicator_type: string; complaint_hits: number }>;
    totalComplaints: number;
    nonSyntheticComplaints: number;
    syntheticComplaints: number;
    dataAdequacyWarning: string | null;
    caveat: string;
  } | null>(null);
  const [anomalies, setAnomalies] = useState<Array<{ id: string; observed_window: string; observed_value: number; anomaly_score: number; status: string }>>([]);
  const [forecastRun, setForecastRun] = useState<{ status: string; limitations: string; forecast?: Array<{ horizonDay: number; estimatedCount: number; lowerBound: number; upperBound: number }> } | null>(null);

  // Geospatial state (E08)
  const [geoData, setGeoData] = useState<{
    enabled?: boolean;
    status?: string;
    message?: string;
    datasetVersion: string;
    datasetSourceNote: string;
    minAggregationThreshold: number;
    suppressedCellCount: number;
    unspecifiedCount: number | null;
    unspecifiedSuppressed: boolean;
    privacyGuarantee: string;
    cells: GeoCell[];
  } | null>(null);
  const [geoCategory, setGeoCategory] = useState('all');

  const canAct = user.role === 'investigator' || user.role === 'reviewer';
  const canRunAnalytics = canAct || user.role === 'admin';

  const loadTimeline = async () => {
    const res = await apiRequest<{ events: TimelineEventRow[] }>(`/timeline?eventType=${encodeURIComponent(eventTypeFilter)}`);
    setEvents(res.events);
  };

  const loadTrends = async () => {
    const [tRes, aRes] = await Promise.all([
      apiRequest<NonNullable<typeof trends>>(`/analytics/trends?dimension=${dimension}`),
      apiRequest<{ alerts: typeof anomalies }>('/analytics/anomalies'),
    ]);
    setTrends(tRes);
    setAnomalies(aRes.alerts);
  };

  const loadGeo = async () => {
    const res = await apiRequest<NonNullable<typeof geoData>>(`/geo/aggregates?category=${encodeURIComponent(geoCategory)}`);
    setGeoData(res);
  };

  useEffect(() => {
    if (tab === 'timeline') loadTimeline();
    if (tab === 'trends') loadTrends();
    if (tab === 'geo') loadGeo();
  }, [tab, eventTypeFilter, dimension, geoCategory]);

  const handleAddAnnotation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annotTarget || !annotNote.trim()) return;
    setError(null);
    try {
      await apiRequest(`/timeline/events/${annotTarget}/annotations`, {
        method: 'POST',
        body: JSON.stringify({ annotationType: annotType, note: annotNote.trim() }),
      });
      setAnnotTarget(null);
      setAnnotNote('');
      await loadTimeline();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to append annotation.');
    }
  };

  const handleRunAnomaly = async () => {
    await apiRequest('/analytics/anomalies/run', { method: 'POST' });
    await loadTrends();
  };

  const handleRunForecast = async () => {
    const res = await apiRequest<NonNullable<typeof forecastRun>>('/analytics/forecasts/run', {
      method: 'POST',
      body: JSON.stringify({ targetSeries: 'daily_complaints' }),
    });
    setForecastRun(res);
  };

  const maxTrendVal = Math.max(1, ...(trends?.series.map((s) => s.count) || [1]));

  return (
    <div className="space-y-6">
      <PageHeader
        title={lang === 'ta' ? 'காலவரிசை, போக்கு & புவியியல் நுண்ணறிவு' : 'Timeline, Predictive Trends & Geospatial Intelligence'}
        subtitle="Chronological event reconstruction · Honest sparse-data trend analytics · Privacy-suppressed TN district aggregation"
        actions={
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
            {[
              { id: 'timeline' as const, label: 'Timeline', icon: Clock },
              { id: 'trends' as const, label: 'Trends & Anomalies', icon: TrendingUp },
              { id: 'geo' as const, label: 'TN Geo Heatmap', icon: MapPin },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 whitespace-nowrap ${
                    tab === item.id ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-50 shadow-xs' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        }
      />

      {error && <InlineBanner tone="error">{error}</InlineBanner>}

      {tab === 'timeline' && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-500">
              Separates original observed <span className="font-mono">event_time</span> from system <span className="font-mono">recorded_at</span>; corrections append non-destructively.
            </div>
            <select
              value={eventTypeFilter}
              onChange={(e) => setEventTypeFilter(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="all">All Event Types</option>
              <option value="complaint_imported">Complaint Imported</option>
              <option value="domain_observed">Domain / DNS Observed</option>
              <option value="website_inspected">Website Inspected</option>
              <option value="evidence_captured">Evidence Captured</option>
              <option value="impersonation_assessed">Impersonation Assessed</option>
              <option value="fingerprint_captured">Fingerprint Captured</option>
              <option value="risk_scored">Risk Scored</option>
              <option value="human_reviewed">Human Reviewed</option>
              <option value="campaign_updated">Campaign Updated</option>
              <option value="ocr_processed">OCR Processed</option>
              <option value="correction_appended">Correction Appended</option>
            </select>
          </div>

          <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
            {events.length === 0 ? (
              <EmptyState
                icon={Clock}
                title="No Timeline Events Recorded"
                description="Import complaints, capture evidence, inspect websites, or load synthetic fixtures to populate the automated timeline."
              />
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {events.map((ev) => (
                  <div key={ev.id} className="py-3.5 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{ev.summary}</div>
                        <div className="font-mono text-[11px] text-slate-500 flex flex-wrap items-center gap-2">
                          <span>{ev.event_type}</span>
                          <span>·</span>
                          <span>Actor: {ev.actor_id}</span>
                          <span>·</span>
                          <span>Event: {ev.event_time.slice(0, 19)}</span>
                          <span>·</span>
                          <span>Recorded: {ev.recorded_at.slice(0, 19)}</span>
                        </div>
                      </div>
                      {canAct && (
                        <button
                          onClick={() => setAnnotTarget(annotTarget === ev.id ? null : ev.id)}
                          className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Annotate</span>
                        </button>
                      )}
                    </div>

                    {ev.annotations?.length > 0 && (
                      <div className="ml-4 pl-3 border-l border-slate-200 dark:border-slate-700 space-y-1">
                        {ev.annotations.map((ann) => (
                          <div key={ann.id} className="text-[11px] text-slate-600 dark:text-slate-300">
                            <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">[{ann.annotation_type}]</span>{' '}
                            {ann.note} <span className="text-slate-400">({ann.created_by} · {ann.created_at.slice(0, 16)})</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {annotTarget === ev.id && (
                      <form onSubmit={handleAddAnnotation} className="flex flex-wrap items-center gap-2 pt-1">
                        <select
                          value={annotType}
                          onChange={(e) => setAnnotType(e.target.value as typeof annotType)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        >
                          <option value="analyst_note">Analyst Note</option>
                          <option value="corroboration">Corroboration</option>
                          <option value="time_correction">Time Correction (Appends Event)</option>
                        </select>
                        <input
                          required
                          placeholder="Enter append-only annotation note..."
                          value={annotNote}
                          onChange={(e) => setAnnotNote(e.target.value)}
                          className="flex-1 min-w-52 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                        <button type="submit" className="px-3 py-1.5 rounded-lg bg-blue-700 text-white font-semibold whitespace-nowrap">
                          Append
                        </button>
                      </form>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'trends' && (
        <div className="space-y-5">
          {trends?.dataAdequacyWarning && <InlineBanner tone="warning">{trends.dataAdequacyWarning}</InlineBanner>}

          <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-slate-900 dark:text-slate-100">Aggregate Complaint Velocity</span>
                <select
                  value={dimension}
                  onChange={(e) => setDimension(e.target.value as typeof dimension)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="date">By Date</option>
                  <option value="indicator_type">By Indicator Type</option>
                  <option value="location">By District (Privacy-Suppressed)</option>
                </select>
              </div>
              {canRunAnalytics && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleRunAnomaly}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Run Anomaly Check</span>
                  </button>
                  <button
                    onClick={handleRunForecast}
                    className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <TrendingUp className="w-3.5 h-3.5" />
                    <span>Run 7-Day Forecast</span>
                  </button>
                </div>
              )}
            </div>

            {trends && trends.series.length > 0 ? (
              <div className="space-y-2.5 text-xs">
                {trends.series.map((pt) => (
                  <div key={pt.label} className="space-y-1">
                    <div className="flex justify-between font-mono">
                      <span className="text-slate-700 dark:text-slate-300">{pt.label}</span>
                      <span className="tabular-nums font-semibold">
                        {pt.suppressed ? 'Suppressed (< privacy threshold)' : pt.count}
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full ${pt.suppressed ? 'bg-slate-400' : 'bg-blue-600 dark:bg-blue-500'}`}
                        style={{ width: pt.suppressed ? '8%' : `${Math.max(4, Math.round((pt.count / maxTrendVal) * 100))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">No trend series data available yet.</p>
            )}

            {forecastRun && (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-xs space-y-2">
                <div className="font-bold flex items-center gap-1.5 text-slate-900 dark:text-slate-100">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  <span>Forecast Status: {forecastRun.status === 'insufficient_data' ? 'Insufficient Data (Refused Honestly)' : 'Completed'}</span>
                </div>
                <p className="text-slate-600 dark:text-slate-400">{forecastRun.limitations}</p>
                {forecastRun.forecast && forecastRun.forecast.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono tabular-nums">
                    {forecastRun.forecast.map((f) => (
                      <div key={f.horizonDay} className="p-2 rounded border border-slate-200 dark:border-slate-800">
                        Day +{f.horizonDay}: {f.estimatedCount} ({f.lowerBound}–{f.upperBound})
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Repeated Indicator Velocity</h3>
              {trends?.repeatedVelocityIndicators.length ? (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {trends.repeatedVelocityIndicators.map((v) => (
                    <div key={v.normalized_value} className="py-2 flex items-center justify-between font-mono">
                      <span className="truncate">{v.normalized_value}</span>
                      <span className="tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                        {v.complaint_hits} complaints
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-slate-500">No repeated multi-complaint indicators detected yet.</p>
              )}
            </div>

            <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Statistical Anomaly Alerts ({anomalies.length})</h3>
              {anomalies.length === 0 ? (
                <p className="text-slate-500">No anomaly spikes triggered yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {anomalies.map((a) => (
                    <div key={a.id} className="py-2 flex items-center justify-between font-mono">
                      <span>Window {a.observed_window} · Observed {a.observed_value}</span>
                      <span className="text-red-700 dark:text-red-400 font-semibold">z={a.anomaly_score}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'geo' && geoData && (
        <div className="space-y-5">
          {geoData.enabled === false ? (
            <>
              <InlineBanner tone="warning">
                {geoData.message || 'Geospatial district analytics is currently disabled in environment configuration (GEOSPATIAL_ENABLED=false).'}
              </InlineBanner>
              <div className="p-6 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
                <EmptyState
                  icon={MapPin}
                  title="Geospatial Heatmap Disabled"
                  description={`Set GEOSPATIAL_ENABLED=true in .env once district privacy verification is approved (minimum aggregation threshold: >= ${geoData.minAggregationThreshold} complaints).`}
                />
              </div>
            </>
          ) : (
            <>
              <InlineBanner tone="info">
                {geoData.privacyGuarantee} Minimum cell suppression threshold: <strong>{geoData.minAggregationThreshold}</strong> complaints · Boundary Dataset: <span className="font-mono">{geoData.datasetVersion}</span>
              </InlineBanner>

              <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Tamil Nadu District Concentration Matrix (Admin-Level Only)
                    </h3>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Suppressed districts (&lt; {geoData.minAggregationThreshold} complaints): <span className="font-mono font-semibold">{geoData.suppressedCellCount}</span>
                    </div>
                  </div>
                  <select
                    value={geoCategory}
                    onChange={(e) => setGeoCategory(e.target.value)}
                    className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="all">All Categories</option>
                    <option value="fake_banking">Fake Banking / KYC</option>
                    <option value="investment_scam">Investment Scam</option>
                    <option value="loan_app_fraud">Loan App Fraud</option>
                    <option value="law_enforcement_impersonation">Govt / Police Impersonation</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                  {geoData.cells.map((cell) => (
                <div
                  key={cell.adminCode}
                  className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                    cell.suppressed
                      ? 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900/60'
                      : (cell.count || 0) >= geoData.minAggregationThreshold
                        ? 'bg-blue-50/80 dark:bg-blue-950/35 border-blue-200 dark:border-blue-800'
                        : 'bg-[#F6F8FB] dark:bg-slate-950/50 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="font-semibold text-slate-900 dark:text-slate-100">{cell.adminName}</div>
                  <div className="text-[11px] text-slate-500">{cell.region}</div>
                  <div className="font-mono tabular-nums font-bold text-sm pt-1">
                    {cell.suppressed ? (
                      <span className="text-amber-700 dark:text-amber-400 text-xs">Suppressed (&lt;{geoData.minAggregationThreshold})</span>
                    ) : (
                      <span className={(cell.count || 0) > 0 ? 'text-blue-700 dark:text-blue-300' : 'text-slate-400'}>
                        {cell.count} complaint(s)
                      </span>
                    )}
                  </div>
                </div>
              ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
