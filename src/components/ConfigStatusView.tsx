import React, { useEffect, useState } from 'react';
import { RefreshCw, CheckCircle2, Ban, AlertCircle, HelpCircle, ShieldCheck, Server } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { InlineBanner, PageHeader, SkeletonRows } from './ui/Primitives';
import type {
  AuthUser,
  IntegrationStatusValue,
  SystemConfigStatusResponse,
  UiLang,
} from '../types';

interface ConfigStatusViewProps {
  user: AuthUser;
  lang: UiLang;
}

const STATUS_ORDER: IntegrationStatusValue[] = ['Enabled', 'Disabled', 'Not Configured', 'Unavailable'];

function statusVisual(status: IntegrationStatusValue) {
  switch (status) {
    case 'Enabled':
      return {
        dot: 'bg-emerald-500',
        text: 'text-emerald-700 dark:text-emerald-400',
        tileBorder: 'border-emerald-200 dark:border-emerald-900/60',
        Icon: CheckCircle2,
      };
    case 'Disabled':
      return {
        dot: 'bg-slate-400',
        text: 'text-slate-600 dark:text-slate-400',
        tileBorder: 'border-slate-200 dark:border-slate-800',
        Icon: Ban,
      };
    case 'Not Configured':
      return {
        dot: 'bg-amber-500',
        text: 'text-amber-700 dark:text-amber-400',
        tileBorder: 'border-amber-200 dark:border-amber-900/60',
        Icon: HelpCircle,
      };
    case 'Unavailable':
      return {
        dot: 'bg-red-500',
        text: 'text-red-700 dark:text-red-400',
        tileBorder: 'border-red-200 dark:border-red-900/60',
        Icon: AlertCircle,
      };
  }
}

export function ConfigStatusView({ user, lang }: ConfigStatusViewProps) {
  const [data, setData] = useState<SystemConfigStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [probing, setProbing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = async (runProbe = true) => {
    setProbing(true);
    setError(null);
    try {
      const res = await apiRequest<SystemConfigStatusResponse>(`/system/config-status?probe=${runProbe ? 'true' : 'false'}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load runtime configuration status.');
    } finally {
      setLoading(false);
      setProbing(false);
    }
  };

  useEffect(() => {
    loadStatus(true);
  }, []);

  const rs = data?.runtimeSummary;

  return (
    <div className="space-y-6">
      <PageHeader
        title={lang === 'ta' ? 'அமைப்பு & ஒருங்கிணைப்பு நிலை' : 'Configuration & Integration Status'}
        subtitle="Live runtime verification probes · Security-gated feature controls · Non-sensitive environment summary"
        actions={
          <button
            onClick={() => loadStatus(true)}
            disabled={probing}
            className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
            <span>{probing ? 'Probing Runtime...' : 'Run Live Verification Probe'}</span>
          </button>
        }
      />

      {error && <InlineBanner tone="error">{error}</InlineBanner>}

      {data && (
        <InlineBanner tone="info">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{data.verificationStatement}</span>
            <span className="font-mono text-[11px] opacity-80">Last verified: {data.checkedAt.slice(0, 19)}Z</span>
          </div>
        </InlineBanner>
      )}

      {/* 4 Status Summary Tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {STATUS_ORDER.map((statusKey) => {
          const vis = statusVisual(statusKey);
          const Icon = vis.Icon;
          const count = data ? data.counts[statusKey] : 0;
          return (
            <div
              key={statusKey}
              className={`p-4 rounded-xl bg-white dark:bg-[#111827] border ${vis.tileBorder} flex items-center justify-between gap-3`}
            >
              <div>
                <div className={`text-xs font-semibold flex items-center gap-1.5 ${vis.text}`}>
                  <span className={`w-2 h-2 rounded-full ${vis.dot}`} />
                  <span>{statusKey}</span>
                </div>
                <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
                  {loading ? '—' : count}
                </div>
              </div>
              <Icon className={`w-5 h-5 shrink-0 opacity-75 ${vis.text}`} />
            </div>
          );
        })}
      </div>

      {/* Integration Status Table */}
      <div className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Integration Readiness & Security-Gated Controls
            </h2>
          </div>
          <span className="text-xs text-slate-500 font-mono">
            Signed in as {user.username} ({user.role})
          </span>
        </div>

        {loading && !data ? (
          <div className="p-5">
            <SkeletonRows rows={6} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-500">
                  <th className="px-4 py-3 font-semibold">Integration</th>
                  <th className="px-3 py-3 font-semibold">Environment Variables</th>
                  <th className="px-3 py-3 font-semibold">Runtime Verification & Details</th>
                  <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Runtime Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(data?.integrations || []).map((item) => {
                  const vis = statusVisual(item.runtimeStatus);
                  return (
                    <tr key={item.key} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 align-top">
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{item.name}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{item.category}</div>
                      </td>
                      <td className="px-3 py-3.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {item.configuredFlag}
                      </td>
                      <td className="px-3 py-3.5 space-y-1 max-w-xl">
                        <div className="text-slate-700 dark:text-slate-300 leading-relaxed">{item.detail}</div>
                        <div className="text-[11px] font-mono text-slate-400">
                          Probe: {item.verificationMethod}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1.5 font-semibold ${vis.text}`}>
                          <span className={`w-2 h-2 rounded-full ${vis.dot}`} />
                          <span>{item.runtimeStatus}</span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Non-Sensitive Runtime Operational Parameters */}
      {rs && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-blue-700 dark:text-blue-400" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Validated Non-Sensitive Runtime Parameters
              </h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {[
                { k: 'Application Mode', v: `${rs.appName} (${rs.appEnv})` },
                { k: 'Env Config File', v: rs.envFileLoaded ? 'Loaded & Validated' : 'Process Env Validated' },
                { k: 'Storage & SQLite WAL', v: rs.storageWritable && rs.databaseHealthy ? 'Directories Writable & Healthy' : 'Check Needed' },
                { k: 'Max Upload Limit', v: `${rs.maxUploadMb} MB` },
                { k: 'Inactivity Auto-Lock', v: `${rs.inactivityLockMinutes} minutes` },
                { k: 'Inspection Timeout', v: `${rs.inspectionTimeoutMs} ms` },
                { k: 'Configured Ollama Model', v: rs.ollamaModelConfigured ? `${rs.ollamaModelConfigured} (${rs.ollamaTimeoutSeconds}s timeout)` : 'Not Configured' },
                { k: 'OCR Languages & Geo Min', v: `${rs.ocrLanguages.join(', ')} · Geo >= ${rs.geospatialMinAggregationCount}` },
              ].map((row) => (
                <div
                  key={row.k}
                  className="p-3 rounded-lg bg-[#F6F8FB] dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-1"
                >
                  <div className="text-[11px] text-slate-500">{row.k}</div>
                  <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 break-words">{row.v}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Secret Hygiene & Activation Policy
            </h3>
            <p>
              Sensitive credentials, API keys, and local filesystem paths are validated exclusively on the server during startup and are never transmitted to frontend bundles, audit exports, or browser logs.
            </p>
            <p>
              Active network and high-impact integrations (<strong>Live Website Inspection</strong>, <strong>Periodic Monitoring</strong>, <strong>Geospatial District Analytics</strong>, and <strong>External Threat Intelligence</strong>) remain strictly gated off until their security controls and upstream dependencies are verified in <span className="font-mono">.env</span> (see <span className="font-mono">.env.example</span> and <span className="font-mono">README.md</span>).
            </p>
            <p className="text-[11px] text-slate-500">
              Note: Enabling a toggle in environment variables alone never reports an integration as Enabled unless its live runtime check succeeds.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
