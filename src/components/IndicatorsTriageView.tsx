import React, { useEffect, useState } from 'react';
import { Search, Play, ArrowUpRight, Target } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { t } from '../lib/i18n';
import { EmptyState, InlineBanner, PageHeader, RiskBar, SkeletonRows } from './ui/Primitives';
import type { AuthUser, UiLang } from '../types';

export interface IndicatorSummary {
  id: string;
  indicator_type: string;
  original_value: string;
  normalized_value: string;
  intel_status: string;
  complaint_count: number;
  website_risk_score: number | null;
  website_risk_level: string | null;
  payment_risk_score: number | null;
  review_decision: string | null;
  verified_category: string | null;
  ai_category: string | null;
  is_synthetic: number;
  last_seen_at: string;
}

interface IndicatorsTriageViewProps {
  user: AuthUser;
  lang: UiLang;
  onSelectIndicator: (id: string) => void;
}

const QUICK_TYPE_TABS = [
  { value: '', label: 'All' },
  { value: 'domain', label: 'Domains' },
  { value: 'url', label: 'URLs' },
  { value: 'upi_id', label: 'UPI IDs' },
  { value: 'phone', label: 'Phones' },
  { value: 'telegram', label: 'Telegram' },
];

export function IndicatorsTriageView({ user, lang, onSelectIndicator }: IndicatorsTriageViewProps) {
  const [indicators, setIndicators] = useState<IndicatorSummary[]>([]);
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [query, setQuery] = useState('');
  const [runningId, setRunningId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadIndicators = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (typeFilter) params.set('type', typeFilter);
      if (statusFilter) params.set('status', statusFilter);
      if (query) params.set('q', query);
      const res = await apiRequest<{ indicators: IndicatorSummary[] }>(`/indicators?${params.toString()}`);
      setIndicators(res.indicators);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch indicators.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadIndicators();
  }, [typeFilter, statusFilter]);

  const handleRunPipeline = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setRunningId(id);
    setError(null);
    try {
      await apiRequest(`/indicators/${id}/investigate`, { method: 'POST' });
      await loadIndicators();
      onSelectIndicator(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pipeline investigation failed.');
    } finally {
      setRunningId(null);
    }
  };

  const canInvestigate = user.role === 'investigator' || user.role === 'reviewer';

  return (
    <div className="space-y-6">
      <PageHeader
        title={lang === 'ta' ? 'டிஜிட்டல் குறிகாட்டிகள் & முன்னுரிமைப் பட்டியல்' : 'Digital Indicators & Triage'}
        subtitle="Deduplicated URLs, domains, UPI IDs, social handles, phones, and wallets correlated across NCRP complaints"
      />

      {error && <InlineBanner tone="error">{error}</InlineBanner>}

      {/* Filter Bar */}
      <div className="p-4 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
            {QUICK_TYPE_TABS.map((tab) => (
              <button
                key={tab.label}
                type="button"
                onClick={() => setTypeFilter(tab.value)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  typeFilter === tab.value
                    ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-50 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="text-xs text-slate-500 font-mono tabular-nums">
            Showing {indicators.length} indicator{indicators.length === 1 ? '' : 's'}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-52">
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadIndicators()}
              placeholder="Search normalized indicator value..."
              className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="">All Indicator Types</option>
            <option value="domain">Domain</option>
            <option value="url">URL</option>
            <option value="upi_id">UPI ID</option>
            <option value="phone">Phone</option>
            <option value="email">Email</option>
            <option value="telegram">Telegram</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="instagram">Instagram</option>
            <option value="facebook">Facebook</option>
            <option value="crypto_wallet">Crypto Wallet</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="">All Intelligence Statuses</option>
            <option value="New">New</option>
            <option value="Previously Reported">Previously Reported</option>
            <option value="Blacklisted">Blacklisted</option>
            <option value="Under Monitoring">Under Monitoring</option>
            <option value="Previously Actioned">Previously Actioned</option>
            <option value="Whitelisted or Benign">Whitelisted or Benign</option>
          </select>
          <button
            onClick={loadIndicators}
            className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold whitespace-nowrap shrink-0"
          >
            Apply Filter
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-x-auto">
        {loading ? (
          <SkeletonRows rows={6} />
        ) : indicators.length === 0 ? (
          <EmptyState
            icon={Target}
            title="No Matching Indicators"
            description="Adjust filters, upload an NCRP complaint spreadsheet, or load synthetic demo fixtures from Overview."
          />
        ) : (
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-950/60">
                <th className="px-4 py-3 font-semibold">Indicator</th>
                <th className="px-3 py-3 font-semibold">Type</th>
                <th className="px-3 py-3 font-semibold">Local Status</th>
                <th className="px-3 py-3 font-semibold text-right">Complaints</th>
                <th className="px-3 py-3 font-semibold text-right">Web Risk</th>
                <th className="px-3 py-3 font-semibold text-right">Pay Risk</th>
                <th className="px-3 py-3 font-semibold">Category (AI / Human)</th>
                <th className="px-4 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {indicators.map((ind) => (
                <tr
                  key={ind.id}
                  onClick={() => onSelectIndicator(ind.id)}
                  className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100 max-w-xs truncate">
                    {ind.normalized_value}
                    {ind.is_synthetic === 1 && (
                      <span className="ml-1.5 font-sans text-[11px] font-normal text-amber-600 dark:text-amber-400">
                        (Synthetic)
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-slate-600 dark:text-slate-400 font-mono">{ind.indicator_type}</td>
                  <td className="px-3 py-3">
                    <span
                      className={
                        ind.intel_status === 'Blacklisted'
                          ? 'text-red-700 dark:text-red-400 font-semibold'
                          : ind.intel_status === 'Previously Reported'
                            ? 'text-amber-700 dark:text-amber-400 font-semibold'
                            : ind.intel_status === 'Whitelisted or Benign'
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : 'text-slate-700 dark:text-slate-300'
                      }
                    >
                      {ind.intel_status}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-right font-mono tabular-nums font-medium">{ind.complaint_count}</td>
                  <td className="px-3 py-3 text-right">
                    <RiskBar score={ind.website_risk_score} level={ind.website_risk_level} />
                  </td>
                  <td className="px-3 py-3 text-right">
                    <RiskBar score={ind.payment_risk_score} />
                  </td>
                  <td className="px-3 py-3 text-slate-700 dark:text-slate-300">
                    {ind.verified_category ? (
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                        Verified: {ind.verified_category}
                      </span>
                    ) : ind.ai_category ? (
                      <span>AI Advisory: {ind.ai_category}</span>
                    ) : (
                      <span className="text-slate-400">Pending assessment</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-2">
                      {canInvestigate && (
                        <button
                          onClick={(e) => handleRunPipeline(e, ind.id)}
                          disabled={runningId === ind.id}
                          className="px-2.5 py-1.5 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          <Play className="w-3 h-3" />
                          <span>{runningId === ind.id ? 'Running...' : t('investigateNow', lang)}</span>
                        </button>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectIndicator(ind.id);
                        }}
                        className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <span>Dossier</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
