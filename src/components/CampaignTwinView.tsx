import React, { useEffect, useState } from 'react';
import { GitBranch, Plus, Sparkles, CheckCircle2, XCircle, Split, Merge, ArrowUpRight, Clock } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { EmptyState, InlineBanner, PageHeader } from './ui/Primitives';
import type { AuthUser, UiLang } from '../types';

interface CampaignSummary {
  id: string;
  title: string;
  summary: string;
  hypothesis_status: string;
  confidence: number;
  member_count: number;
  hypothesis_count: number;
  is_synthetic: number;
  updated_at: string;
}

interface CampaignDetail {
  campaign: CampaignSummary;
  memberships: Array<{
    id: string;
    indicator_id: string | null;
    entity_label: string;
    entity_type: string;
    membership_type: string;
    confidence: number;
    risk_score: number | null;
    risk_level: string | null;
  }>;
  hypotheses: Array<{
    id: string;
    hypothesis_text: string;
    supporting_evidence_json: string;
    contradicting_evidence_json: string;
    created_by: string;
    created_at: string;
  }>;
  monitoringChanges: Array<{
    id: string;
    indicator_id: string;
    change_summary: string;
    observed_at: string;
  }>;
  evidenceGallery: Array<{
    id: string;
    original_filename: string;
    evidence_type: string;
    sha256: string;
    acquired_at: string;
  }>;
  timeline: Array<{
    id: string;
    event_type: string;
    event_time: string;
    summary: string;
    actor_id: string;
  }>;
}

interface CampaignTwinViewProps {
  user: AuthUser;
  lang: UiLang;
  onSelectIndicator: (id: string) => void;
}

export function CampaignTwinView({ user, lang, onSelectIndicator }: CampaignTwinViewProps) {
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CampaignDetail | null>(null);
  const [indicators, setIndicators] = useState<Array<{ id: string; normalized_value: string; indicator_type: string }>>([]);

  // Create manual campaign
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [initialHyp, setInitialHyp] = useState('');
  const [selectedIndId, setSelectedIndId] = useState('');

  // Hypotheses / Member / Split / Merge inputs
  const [hypText, setHypText] = useState('');
  const [supportingText, setSupportingText] = useState('');
  const [contradictingText, setContradictingText] = useState('');
  const [addMemberId, setAddMemberId] = useState('');
  const [splitMemberIds, setSplitMemberIds] = useState<string[]>([]);
  const [splitTitle, setSplitTitle] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [actionNote, setActionNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const canMutate = user.role === 'investigator' || user.role === 'reviewer';

  const loadList = async () => {
    const [cRes, iRes] = await Promise.all([
      apiRequest<{ campaigns: CampaignSummary[] }>('/campaigns'),
      apiRequest<{ indicators: Array<{ id: string; normalized_value: string; indicator_type: string }> }>('/indicators'),
    ]);
    setCampaigns(cRes.campaigns);
    setIndicators(iRes.indicators);
    if (!selectedId && cRes.campaigns.length > 0) {
      setSelectedId(cRes.campaigns[0].id);
    }
  };

  const loadDetail = async (id: string) => {
    const res = await apiRequest<CampaignDetail>(`/campaigns/${id}`);
    setDetail(res);
    setSplitMemberIds([]);
  };

  useEffect(() => {
    loadList();
  }, []);

  useEffect(() => {
    if (selectedId) loadDetail(selectedId);
  }, [selectedId]);

  const handlePropose = async () => {
    setError(null);
    setStatusMsg(null);
    const res = await apiRequest<{ proposedCampaigns: Array<{ id: string; title: string }> }>('/campaigns/propose', {
      method: 'POST',
    });
    setStatusMsg(`Cluster scan completed: ${res.proposedCampaigns.length} new proposed campaign(s) added.`);
    await loadList();
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ campaign: { id: string } }>('/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          title,
          summary,
          indicatorIds: selectedIndId ? [selectedIndId] : [],
          initialHypothesis: initialHyp || undefined,
        }),
      });
      setTitle('');
      setSummary('');
      setInitialHyp('');
      setShowCreate(false);
      await loadList();
      setSelectedId(res.campaign.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create campaign.');
    }
  };

  const handleAddHypothesis = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !hypText.trim()) return;
    await apiRequest(`/campaigns/${selectedId}/hypotheses`, {
      method: 'POST',
      body: JSON.stringify({
        hypothesisText: hypText,
        supportingEvidence: supportingText ? supportingText.split(',').map((s) => s.trim()).filter(Boolean) : [],
        contradictingEvidence: contradictingText ? contradictingText.split(',').map((s) => s.trim()).filter(Boolean) : [],
      }),
    });
    setHypText('');
    setSupportingText('');
    setContradictingText('');
    await loadDetail(selectedId);
  };

  const handleAddMember = async () => {
    if (!selectedId || !addMemberId) return;
    await apiRequest(`/campaigns/${selectedId}/members`, {
      method: 'POST',
      body: JSON.stringify({ indicatorId: addMemberId, membershipType: 'analyst_linked', confidence: 0.8 }),
    });
    setAddMemberId('');
    await loadDetail(selectedId);
    await loadList();
  };

  const handleReview = async (decision: 'analyst_confirmed' | 'rejected') => {
    if (!selectedId) return;
    await apiRequest(`/campaigns/${selectedId}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision, note: actionNote || `Marked ${decision}` }),
    });
    setActionNote('');
    await loadList();
    await loadDetail(selectedId);
  };

  const handleSplit = async () => {
    if (!selectedId || splitMemberIds.length === 0 || !splitTitle.trim()) return;
    const res = await apiRequest<{ newCampaignId: string }>(`/campaigns/${selectedId}/split`, {
      method: 'POST',
      body: JSON.stringify({
        memberIdsToSplit: splitMemberIds,
        newTitle: splitTitle,
        reason: actionNote || 'Analyst separated distinct infrastructure cluster.',
      }),
    });
    setSplitTitle('');
    setSplitMemberIds([]);
    await loadList();
    setSelectedId(res.newCampaignId);
  };

  const handleMerge = async () => {
    if (!selectedId || !mergeTargetId) return;
    await apiRequest(`/campaigns/${selectedId}/merge`, {
      method: 'POST',
      body: JSON.stringify({
        targetCampaignId: mergeTargetId,
        reason: actionNote || 'Analyst consolidated overlapping operational campaigns.',
      }),
    });
    setSelectedId(mergeTargetId);
    setMergeTargetId('');
    await loadList();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={lang === 'ta' ? 'மோசடிப் பிரசார டிஜிட்டல் இரட்டை' : 'Fraud Campaign Digital Twin'}
        subtitle="Proposed vs Analyst-Confirmed operational models · Competing hypotheses · Split/Merge controls · Monitoring deltas"
        actions={
          canMutate && (
            <>
              <button
                onClick={handlePropose}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Propose Clusters from Graph</span>
              </button>
              <button
                onClick={() => setShowCreate(!showCreate)}
                className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Proposed Campaign</span>
              </button>
            </>
          )
        }
      />

      {error && <InlineBanner tone="error">{error}</InlineBanner>}
      {statusMsg && <InlineBanner tone="info">{statusMsg}</InlineBanner>}

      {showCreate && canMutate && (
        <form
          onSubmit={handleCreate}
          className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3"
        >
          <div className="text-sm font-bold text-slate-900 dark:text-slate-100">Create Proposed Fraud Campaign</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              required
              placeholder="Campaign Title..."
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <select
              value={selectedIndId}
              onChange={(e) => setSelectedIndId(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="">Optional Seed Indicator...</option>
              {indicators.map((ind) => (
                <option key={ind.id} value={ind.id}>
                  {ind.indicator_type}: {ind.normalized_value}
                </option>
              ))}
            </select>
          </div>
          <textarea
            required
            rows={2}
            placeholder="Operational summary & observed fraud lure pattern..."
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <input
            placeholder="Initial Working Hypothesis (Optional)..."
            value={initialHyp}
            onChange={(e) => setInitialHyp(e.target.value)}
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold whitespace-nowrap"
          >
            Create Proposed Twin
          </button>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 p-4 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-2">
          <div className="text-xs font-bold text-slate-900 dark:text-slate-100 px-1">
            Campaign Models ({campaigns.length})
          </div>
          {campaigns.length === 0 ? (
            <EmptyState
              icon={GitBranch}
              title="No Campaigns Yet"
              description="Load synthetic demo data or click Propose Clusters from Graph to organize correlated entities into campaign digital twins."
            />
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {campaigns.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setSelectedId(c.id)}
                  className={`w-full text-left p-3 rounded-lg transition-colors text-xs space-y-1 ${
                    selectedId === c.id
                      ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div className="font-semibold truncate">{c.title}</div>
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span
                      className={
                        c.hypothesis_status === 'analyst_confirmed'
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : c.hypothesis_status === 'rejected'
                            ? 'text-red-600'
                            : 'text-amber-700 dark:text-amber-400 font-semibold'
                      }
                    >
                      {c.hypothesis_status === 'analyst_confirmed'
                        ? 'Analyst Confirmed'
                        : c.hypothesis_status === 'proposed'
                          ? 'Proposed Campaign'
                          : c.hypothesis_status}
                    </span>
                    <span className="tabular-nums text-slate-500">{c.member_count} entities</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-8 space-y-5">
          {detail ? (
            <>
              {/* Header & Governance Decisions */}
              <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h2 className="text-base font-bold text-slate-900 dark:text-slate-50">{detail.campaign.title}</h2>
                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2 font-mono">
                      <span
                        className={
                          detail.campaign.hypothesis_status === 'analyst_confirmed'
                            ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                            : 'text-amber-700 dark:text-amber-400 font-semibold'
                        }
                      >
                        State: {detail.campaign.hypothesis_status === 'analyst_confirmed' ? 'Analyst Confirmed' : detail.campaign.hypothesis_status}
                      </span>
                      <span>·</span>
                      <span>Confidence: {Math.round(detail.campaign.confidence * 100)}%</span>
                      <span>·</span>
                      <span>{detail.memberships.length} linked entity(ies)</span>
                    </div>
                  </div>
                  {canMutate && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => handleReview('analyst_confirmed')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Confirm Campaign</span>
                      </button>
                      <button
                        onClick={() => handleReview('rejected')}
                        className="px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-400 text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  )}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{detail.campaign.summary}</p>
              </div>

              {/* Member Entities + Split / Merge */}
              <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Member Infrastructure & Payment Entities ({detail.memberships.length})
                  </h3>
                  {canMutate && (
                    <div className="flex items-center gap-2">
                      <select
                        value={addMemberId}
                        onChange={(e) => setAddMemberId(e.target.value)}
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 max-w-52"
                      >
                        <option value="">Attach indicator...</option>
                        {indicators.map((ind) => (
                          <option key={ind.id} value={ind.id}>
                            {ind.normalized_value}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={handleAddMember}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold whitespace-nowrap"
                      >
                        Add Entity
                      </button>
                    </div>
                  )}
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl text-xs">
                  {detail.memberships.map((m) => (
                    <div key={m.id} className="p-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {canMutate && (
                          <input
                            type="checkbox"
                            checked={splitMemberIds.includes(m.id)}
                            onChange={(e) =>
                              setSplitMemberIds(
                                e.target.checked ? [...splitMemberIds, m.id] : splitMemberIds.filter((x) => x !== m.id)
                              )
                            }
                          />
                        )}
                        <div className="min-w-0">
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {m.entity_label}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {m.entity_type} · {m.membership_type} · Risk: {m.risk_score !== null ? `${m.risk_score}% (${m.risk_level})` : 'Unscored'}
                          </div>
                        </div>
                      </div>
                      {m.indicator_id && (
                        <button
                          onClick={() => onSelectIndicator(m.indicator_id!)}
                          className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <span>Dossier</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {canMutate && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="flex items-center gap-2">
                      <input
                        placeholder="New title for checked members..."
                        value={splitTitle}
                        onChange={(e) => setSplitTitle(e.target.value)}
                        className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      <button
                        type="button"
                        onClick={handleSplit}
                        disabled={splitMemberIds.length === 0 || !splitTitle.trim()}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-40"
                      >
                        <Split className="w-3 h-3" />
                        <span>Split ({splitMemberIds.length})</span>
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={mergeTargetId}
                        onChange={(e) => setMergeTargetId(e.target.value)}
                        className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="">Merge into target campaign...</option>
                        {campaigns
                          .filter((c) => c.id !== detail.campaign.id && c.hypothesis_status !== 'merged')
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.title}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        onClick={handleMerge}
                        disabled={!mergeTargetId}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold flex items-center gap-1 whitespace-nowrap disabled:opacity-40"
                      >
                        <Merge className="w-3 h-3" />
                        <span>Merge</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Competing Hypotheses */}
              <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Competing Hypotheses ({detail.hypotheses.length})
                </h3>
                <div className="space-y-3">
                  {detail.hypotheses.map((h) => {
                    const sup: string[] = JSON.parse(h.supporting_evidence_json || '[]');
                    const con: string[] = JSON.parse(h.contradicting_evidence_json || '[]');
                    return (
                      <div key={h.id} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F6F8FB] dark:bg-slate-950/60 text-xs space-y-1.5">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{h.hypothesis_text}</div>
                        {sup.length > 0 && (
                          <div className="text-emerald-700 dark:text-emerald-400">Supporting: {sup.join(' · ')}</div>
                        )}
                        {con.length > 0 && (
                          <div className="text-amber-700 dark:text-amber-400">Contradicting / Caveat: {con.join(' · ')}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {canMutate && (
                  <form onSubmit={handleAddHypothesis} className="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
                    <input
                      required
                      placeholder="Add competing or supporting hypothesis..."
                      value={hypText}
                      onChange={(e) => setHypText(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <input
                      placeholder="Supporting evidence (comma-sep)..."
                      value={supportingText}
                      onChange={(e) => setSupportingText(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        placeholder="Contradicting notes..."
                        value={contradictingText}
                        onChange={(e) => setContradictingText(e.target.value)}
                        className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold whitespace-nowrap"
                      >
                        Add
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Monitoring Deltas & Embedded Timeline */}
              <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Campaign Timeline & Monitoring Deltas ({detail.timeline.length})
                  </h3>
                </div>
                {detail.timeline.length === 0 ? (
                  <p className="text-xs text-slate-500">No campaign timeline events recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {detail.timeline.slice(0, 12).map((ev) => (
                      <div key={ev.id} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{ev.summary}</div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {ev.event_type} · {ev.actor_id}
                          </div>
                        </div>
                        <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                          {ev.event_time.slice(0, 16)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="p-6 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
              <EmptyState
                icon={GitBranch}
                title="Select a Campaign Digital Twin"
                description="Choose a campaign on the left to inspect member entities, competing hypotheses, split/merge options, and monitoring history."
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
