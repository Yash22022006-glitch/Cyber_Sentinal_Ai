import React, { useEffect, useState } from 'react';
import { ArrowUpRight, CheckSquare } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { IndicatorSummary } from './IndicatorsTriageView';
import { EmptyState, PageHeader, RiskBar, SkeletonRows } from './ui/Primitives';
import type { UiLang } from '../types';

interface HumanReviewQueueViewProps {
  lang: UiLang;
  onSelectIndicator: (id: string) => void;
}

export function HumanReviewQueueView({ lang, onSelectIndicator }: HumanReviewQueueViewProps) {
  const [indicators, setIndicators] = useState<IndicatorSummary[]>([]);
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiRequest<{ indicators: IndicatorSummary[] }>('/indicators')
      .then((res) => setIndicators(res.indicators))
      .finally(() => setLoading(false));
  }, []);

  const list =
    filter === 'pending'
      ? indicators.filter((i) => !i.review_decision || i.review_decision === 'further_examination')
      : indicators;

  return (
    <div className="space-y-6">
      <PageHeader
        title={lang === 'ta' ? 'மனித சரிபார்ப்பு வரிசை' : 'Human Review Queue'}
        subtitle="Authorised officer verification required before any classification is finalised or Section 79(3)(b) notice drafted"
        actions={
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
            <button
              onClick={() => setFilter('pending')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                filter === 'pending'
                  ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-50 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Awaiting Review
            </button>
            <button
              onClick={() => setFilter('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                filter === 'all'
                  ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-50 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              All Indicators
            </button>
          </div>
        }
      />

      <div className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-x-auto">
        {loading ? (
          <SkeletonRows rows={5} />
        ) : list.length === 0 ? (
          <EmptyState
            icon={CheckSquare}
            title="Review Queue Clear"
            description="All extracted indicators have either been verified or none have been ingested yet."
          />
        ) : (
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-950/60">
                <th className="px-4 py-3 font-semibold">Indicator</th>
                <th className="px-3 py-3 font-semibold">Type</th>
                <th className="px-3 py-3 font-semibold">AI Advisory Category</th>
                <th className="px-3 py-3 font-semibold text-right">Website Risk</th>
                <th className="px-3 py-3 font-semibold">Verification Status</th>
                <th className="px-4 py-3 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {list.map((ind) => (
                <tr
                  key={ind.id}
                  onClick={() => onSelectIndicator(ind.id)}
                  className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {ind.normalized_value}
                  </td>
                  <td className="px-3 py-3 font-mono text-slate-500">{ind.indicator_type}</td>
                  <td className="px-3 py-3 text-slate-700 dark:text-slate-300">
                    {ind.ai_category || <span className="text-slate-400">Not classified</span>}
                  </td>
                  <td className="px-3 py-3 text-right">
                    <RiskBar score={ind.website_risk_score} level={ind.website_risk_level} />
                  </td>
                  <td className="px-3 py-3">
                    {ind.review_decision ? (
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {ind.review_decision.toUpperCase()} · {ind.verified_category}
                      </span>
                    ) : (
                      <span className="text-amber-700 dark:text-amber-400 font-medium">Pending Human Review</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectIndicator(ind.id);
                      }}
                      className="px-3 py-1.5 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <span>Review Dossier</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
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
