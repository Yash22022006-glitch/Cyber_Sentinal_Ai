import React, { useEffect, useState } from 'react';
import { Bell, Play, Plus, Check, Activity } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { IndicatorSummary } from './IndicatorsTriageView';
import { EmptyState, InlineBanner, PageHeader } from './ui/Primitives';
import type { AuthUser, SystemFeaturesHealth, UiLang } from '../types';

interface MonitoringJob {
  id: string;
  indicator_id: string;
  indicator_value: string;
  indicator_type: string;
  interval_minutes: number;
  last_run_at: string | null;
  next_run_at: string;
  baseline_json: string;
}

interface AlertRow {
  id: string;
  indicator_value: string;
  severity: string;
  title: string;
  description: string;
  status: string;
  created_at: string;
  acknowledged_by: string | null;
}

interface MonitoringAlertsViewProps {
  user: AuthUser;
  lang: UiLang;
}

export function MonitoringAlertsView({ user, lang }: MonitoringAlertsViewProps) {
  const [jobs, setJobs] = useState<MonitoringJob[]>([]);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [indicators, setIndicators] = useState<IndicatorSummary[]>([]);
  const [selectedIndicatorId, setSelectedIndicatorId] = useState('');
  const [intervalMinutes, setIntervalMinutes] = useState(60);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [monitoringEnabled, setMonitoringEnabled] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadAll = async () => {
    setError(null);
    try {
      const [jRes, aRes, iRes, hRes] = await Promise.all([
        apiRequest<{ jobs: MonitoringJob[] }>('/monitoring/jobs'),
        apiRequest<{ alerts: AlertRow[] }>('/alerts'),
        apiRequest<{ indicators: IndicatorSummary[] }>('/indicators'),
        apiRequest<{ features?: SystemFeaturesHealth }>('/health'),
      ]);
      setJobs(jRes.jobs);
      setAlerts(aRes.alerts);
      setIndicators(iRes.indicators);
      if (hRes.features) {
        setMonitoringEnabled(Boolean(hRes.features.monitoringEnabled));
      }
      if (!selectedIndicatorId && iRes.indicators.length > 0) {
        setSelectedIndicatorId(iRes.indicators[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load monitoring state.');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const canAct = user.role !== 'viewer';

  const handleCreateJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedIndicatorId) return;
    setError(null);
    try {
      await apiRequest('/monitoring/jobs', {
        method: 'POST',
        body: JSON.stringify({ indicatorId: selectedIndicatorId, intervalMinutes }),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not enable monitoring.');
    }
  };

  const handleRunJob = async (jobId: string, simulateChange = false) => {
    setBusyJobId(jobId);
    setError(null);
    try {
      await apiRequest(`/monitoring/jobs/${jobId}/run`, {
        method: 'POST',
        body: JSON.stringify(
          simulateChange
            ? {
                simulatedDelta: {
                  field: 'ips',
                  newValue: [`203.0.113.${Math.floor(10 + Math.random() * 200)}`],
                },
              }
            : {}
        ),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Monitoring check failed.');
    } finally {
      setBusyJobId(null);
    }
  };

  const handleAck = async (alertId: string) => {
    setError(null);
    try {
      await apiRequest(`/alerts/${alertId}/acknowledge`, { method: 'POST' });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not acknowledge alert.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={lang === 'ta' ? 'கண்காணிப்பு & மாற்ற எச்சரிக்கைகள்' : 'Periodic Monitoring & Change Alerts'}
        subtitle="Authorised baseline capture and delta detection across DNS, IPs, TLS certificates, page availability, and payment identifiers"
      />

      {error && <InlineBanner tone="error">{error}</InlineBanner>}
      {!monitoringEnabled && (
        <InlineBanner tone="warning">
          Automated Periodic Monitoring is intentionally disabled (MONITORING_ENABLED=false). Scheduling new jobs and executing checks remain blocked until live inspection and scheduler controls are verified.
        </InlineBanner>
      )}

      {canAct && (
        <form
          onSubmit={handleCreateJob}
          className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-wrap items-end gap-3"
        >
          <div className="flex-1 min-w-56">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Select Authorised Indicator
            </label>
            <select
              value={selectedIndicatorId}
              onChange={(e) => setSelectedIndicatorId(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {indicators.length === 0 ? (
                <option value="">No indicators available yet</option>
              ) : (
                indicators.map((i) => (
                  <option key={i.id} value={i.id}>
                    [{i.indicator_type}] {i.normalized_value}
                  </option>
                ))
              )}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Interval (mins)</label>
            <input
              type="number"
              min={5}
              max={10080}
              value={intervalMinutes}
              onChange={(e) => setIntervalMinutes(Number(e.target.value))}
              className="w-28 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <button
            type="submit"
            disabled={!selectedIndicatorId || !monitoringEnabled}
            className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Enable Monitoring</span>
          </button>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Active Monitoring Jobs ({jobs.length})</h3>
          {jobs.length === 0 ? (
            <EmptyState
              icon={Activity}
              title="No Active Monitoring Jobs"
              description="Enable monitoring on any extracted domain or URL above to track infrastructure changes."
            />
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {jobs.map((job) => (
                <div key={job.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {job.indicator_value}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                      Every {job.interval_minutes}m · Last check: {job.last_run_at ? job.last_run_at.slice(0, 19) : 'Never'}
                    </div>
                  </div>
                  {canAct && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => handleRunJob(job.id, false)}
                        disabled={!monitoringEnabled || busyJobId === job.id}
                        className="px-2.5 py-1.5 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                      >
                        <Play className="w-3 h-3" />
                        <span>{busyJobId === job.id ? 'Checking...' : 'Run Check'}</span>
                      </button>
                      <button
                        onClick={() => handleRunJob(job.id, true)}
                        disabled={!monitoringEnabled || busyJobId === job.id}
                        className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-medium whitespace-nowrap disabled:opacity-50"
                        title="Tests change detection using synthetic RFC 5737 documentation IP delta"
                      >
                        Test Delta
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Change Alerts ({alerts.length})</h3>
          </div>
          {alerts.length === 0 ? (
            <EmptyState
              icon={Bell}
              title="No Alerts Generated"
              description="Monitoring alerts appear whenever a baseline check detects an IP, DNS, TLS, or page availability change."
            />
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {alerts.map((a) => (
                <div key={a.id} className="py-3.5 flex items-start justify-between gap-3 text-xs">
                  <div className="space-y-1 min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{a.title}</div>
                    <div className="text-slate-600 dark:text-slate-300 font-mono break-all">{a.description}</div>
                    <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5">
                      <span className={a.status === 'open' ? 'text-amber-700 dark:text-amber-400 font-semibold' : 'text-emerald-700 dark:text-emerald-400 font-medium'}>
                        {a.status === 'open' ? 'Open Alert' : `Acknowledged by ${a.acknowledged_by}`}
                      </span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">{a.created_at.slice(0, 19)}</span>
                    </div>
                  </div>
                  {a.status === 'open' && canAct && (
                    <button
                      onClick={() => handleAck(a.id)}
                      className="px-2.5 py-1.5 rounded-md border border-emerald-300 dark:border-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 text-[11px] font-semibold flex items-center gap-1 shrink-0 whitespace-nowrap"
                    >
                      <Check className="w-3 h-3" />
                      <span>Acknowledge</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
