import React, { useEffect, useState } from 'react';
import { Bot, Send, Plus, Flag, Terminal, FileCheck2, AlertTriangle, ArrowUpRight } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { EmptyState, InlineBanner, PageHeader } from './ui/Primitives';
import type { AuthUser, UiLang } from '../types';

interface CopilotSessionRow {
  id: string;
  title: string;
  case_scope_json: string;
  created_at: string;
}

interface CopilotCitationRow {
  id: string;
  source_type: string;
  source_id: string;
  source_label: string;
  excerpt_hash: string;
  citation_order: number;
}

interface CopilotToolRunRow {
  id: string;
  tool_name: string;
  input_summary_redacted: string;
  output_ref: string;
  status: string;
  started_at: string;
}

interface CopilotMessageRow {
  id: string;
  role: 'user' | 'assistant';
  content_redacted: string;
  model_name: string | null;
  prompt_version: string | null;
  uncertainties_json: string;
  safety_status: string;
  flagged_unsupported: number;
  flag_reason: string | null;
  created_at: string;
  citations: CopilotCitationRow[];
  toolRuns: CopilotToolRunRow[];
}

interface CopilotViewProps {
  user: AuthUser;
  lang: UiLang;
  onSelectIndicator: (id: string) => void;
}

export function CopilotView({ user, lang, onSelectIndicator }: CopilotViewProps) {
  const [sessions, setSessions] = useState<CopilotSessionRow[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<CopilotMessageRow[]>([]);
  const [indicators, setIndicators] = useState<Array<{ id: string; normalized_value: string; indicator_type: string }>>([]);
  const [cases, setCases] = useState<Array<{ id: string; crime_number: string }>>([]);

  // Create session form
  const [newTitle, setNewTitle] = useState('');
  const [scopeIndicatorId, setScopeIndicatorId] = useState('');
  const [scopeCaseId, setScopeCaseId] = useState('');

  // Question input
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [flagTargetId, setFlagTargetId] = useState<string | null>(null);
  const [flagReason, setFlagReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const canAsk = user.role === 'investigator' || user.role === 'reviewer';

  const loadBootstrap = async () => {
    try {
      const [sRes, iRes, cRes] = await Promise.all([
        apiRequest<{ sessions: CopilotSessionRow[] }>('/copilot/sessions'),
        apiRequest<{ indicators: Array<{ id: string; normalized_value: string; indicator_type: string }> }>('/indicators'),
        apiRequest<{ cases: Array<{ id: string; crime_number: string }> }>('/cases'),
      ]);
      setSessions(sRes.sessions);
      setIndicators(iRes.indicators);
      setCases(cRes.cases);
      if (!activeSessionId && sRes.sessions.length > 0) {
        setActiveSessionId(sRes.sessions[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load copilot workspace.');
    }
  };

  const loadMessages = async (sid: string) => {
    try {
      const res = await apiRequest<{ messages: CopilotMessageRow[] }>(`/copilot/sessions/${sid}/messages`);
      setMessages(res.messages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load session messages.');
    }
  };

  useEffect(() => {
    loadBootstrap();
  }, []);

  useEffect(() => {
    if (activeSessionId) {
      loadMessages(activeSessionId);
    } else {
      setMessages([]);
    }
  }, [activeSessionId]);

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ session: { id: string } }>('/copilot/sessions', {
        method: 'POST',
        body: JSON.stringify({
          title: newTitle.trim() || 'Investigation Copilot Briefing',
          indicatorId: scopeIndicatorId || null,
          caseId: scopeCaseId || null,
        }),
      });
      setNewTitle('');
      await loadBootstrap();
      setActiveSessionId(res.session.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create copilot session.');
    }
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSessionId || !question.trim()) return;
    setAsking(true);
    setError(null);
    try {
      await apiRequest(`/copilot/sessions/${activeSessionId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ question: question.trim() }),
      });
      setQuestion('');
      await loadMessages(activeSessionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Copilot query failed.');
    } finally {
      setAsking(false);
    }
  };

  const handleFlagMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!flagTargetId || !flagReason.trim()) return;
    try {
      await apiRequest(`/copilot/messages/${flagTargetId}/feedback`, {
        method: 'POST',
        body: JSON.stringify({ reason: flagReason.trim() }),
      });
      setFlagTargetId(null);
      setFlagReason('');
      if (activeSessionId) await loadMessages(activeSessionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record feedback.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={lang === 'ta' ? 'AI விசாரணைத் துணைவர் (ஆதார அடிப்படையில்)' : 'Evidence-Grounded AI Investigation Copilot'}
        subtitle="Read-only local tool execution · Mandatory source citations · Strict refusal on insufficient evidence · Prompt-injection neutralization"
      />

      {error && <InlineBanner tone="error">{error}</InlineBanner>}

      {!canAsk && (
        <InlineBanner tone="info">
          Copilot prompt submission is restricted to Investigators and Reviewers. You are viewing authorised sessions in read-only mode.
        </InlineBanner>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 4 Cols: Sessions & Scope */}
        <div className="lg:col-span-4 space-y-5">
          {canAsk && (
            <form
              onSubmit={handleCreateSession}
              className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">New Copilot Session</h3>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Session title (e.g. KYC Cluster Triage)..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <select
                value={scopeIndicatorId}
                onChange={(e) => setScopeIndicatorId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">All Authorised Indicators (Global Scope)</option>
                {indicators.map((ind) => (
                  <option key={ind.id} value={ind.id}>
                    [{ind.indicator_type}] {ind.normalized_value}
                  </option>
                ))}
              </select>
              <select
                value={scopeCaseId}
                onChange={(e) => setScopeCaseId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">No Specific Case Filter</option>
                {cases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.crime_number}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="w-full py-2 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Start Grounded Session</span>
              </button>
            </form>
          )}

          <div className="p-4 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="text-xs font-bold text-slate-900 dark:text-slate-100 px-1">
              Investigation Sessions ({sessions.length})
            </div>
            {sessions.length === 0 ? (
              <p className="text-xs text-slate-500 p-2">No copilot sessions created yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {sessions.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => setActiveSessionId(s.id)}
                    className={`w-full text-left p-3 rounded-lg transition-colors text-xs space-y-1 ${
                      activeSessionId === s.id
                        ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <div className="font-semibold truncate">{s.title}</div>
                    <div className="text-[11px] font-mono text-slate-500">{s.created_at.slice(0, 16)}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right 8 Cols: Grounded Dialogue + Tool Traces & Citations */}
        <div className="lg:col-span-8 space-y-4">
          {!activeSessionId ? (
            <div className="p-6 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
              <EmptyState
                icon={Bot}
                title="Start or Select a Copilot Session"
                description="Ask grounded questions across NCRP complaints, deterministic risk scores, shared UPIs, impersonation checks, and campaign twins."
              />
            </div>
          ) : (
            <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
              {canAsk && (
                <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <span className="text-[11px] text-slate-500 font-medium">Suggested Queries:</span>
                  {[
                    'Why was sbi-kyc-update.example.net flagged high risk?',
                    'Which complaints share UPI kycverify99@okaxis?',
                    'Summarize proposed fraud campaigns and impersonation evidence.',
                  ].map((promptText) => (
                    <button
                      key={promptText}
                      type="button"
                      onClick={() => setQuestion(promptText)}
                      className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] text-slate-700 dark:text-slate-300"
                    >
                      {promptText}
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-4 max-h-[540px] overflow-y-auto pr-1">
                {messages.length === 0 ? (
                  <p className="text-xs text-slate-500 py-8 text-center">
                    No queries sent in this session yet. Submit a question below to invoke read-only investigative tools.
                  </p>
                ) : (
                  messages.map((m) => {
                    const uncertainties: string[] = m.uncertainties_json ? JSON.parse(m.uncertainties_json) : [];
                    return (
                      <div
                        key={m.id}
                        className={`p-4 rounded-xl border text-xs space-y-3 ${
                          m.role === 'user'
                            ? 'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 ml-8'
                            : m.safety_status === 'insufficient_evidence'
                              ? 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-200 dark:border-amber-900/70'
                              : 'bg-white dark:bg-[#0B1220] border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                            <span>{m.role === 'user' ? 'Investigator Query' : 'Copilot Advisory Answer'}</span>
                            {m.role === 'assistant' && (
                              <span
                                className={`font-mono text-[11px] ${
                                  m.safety_status === 'grounded'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                {m.safety_status === 'grounded' ? 'Grounded · Cited' : 'Insufficient Evidence'}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 flex items-center gap-2">
                            {m.model_name && <span>{m.model_name}</span>}
                            <span>{m.created_at.slice(11, 19)}</span>
                          </div>
                        </div>

                        <div className="whitespace-pre-wrap text-slate-700 dark:text-slate-200 leading-relaxed">
                          {m.content_redacted}
                        </div>

                        {m.role === 'assistant' && uncertainties.length > 0 && (
                          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-1 text-[11px] text-slate-600 dark:text-slate-400">
                            <div className="font-semibold flex items-center gap-1 text-amber-700 dark:text-amber-400">
                              <AlertTriangle className="w-3 h-3" />
                              <span>Uncertainty & Limitations</span>
                            </div>
                            {uncertainties.map((u, idx) => (
                              <div key={idx}>• {u}</div>
                            ))}
                          </div>
                        )}

                        {m.role === 'assistant' && m.citations.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1">
                              <FileCheck2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                              <span>Verified Evidence Citations ({m.citations.length})</span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {m.citations.map((c) => (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() => {
                                    if (c.source_type === 'indicator') onSelectIndicator(c.source_id);
                                  }}
                                  className={`px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11px] font-mono inline-flex items-center gap-1 ${
                                    c.source_type === 'indicator'
                                      ? 'hover:border-blue-500 text-blue-700 dark:text-blue-300 cursor-pointer'
                                      : 'text-slate-600 dark:text-slate-300 cursor-default'
                                  }`}
                                >
                                  <span>[{c.citation_order}] {c.source_label}</span>
                                  {c.source_type === 'indicator' && <ArrowUpRight className="w-3 h-3" />}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {m.role === 'assistant' && m.toolRuns.length > 0 && (
                          <div className="space-y-1">
                            <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                              <Terminal className="w-3 h-3" />
                              <span>Read-Only Tool Trace ({m.toolRuns.length})</span>
                            </div>
                            <div className="flex flex-wrap gap-2 font-mono text-[10.5px] text-slate-500">
                              {m.toolRuns.map((tr) => (
                                <span key={tr.id} className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-800">
                                  {tr.tool_name}({tr.status}) → {tr.output_ref}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        {m.role === 'assistant' && (
                          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                            {m.flagged_unsupported ? (
                              <span className="text-[11px] text-red-700 dark:text-red-400 font-medium">
                                Flagged as unsupported by analyst: {m.flag_reason}
                              </span>
                            ) : canAsk ? (
                              <button
                                type="button"
                                onClick={() => setFlagTargetId(flagTargetId === m.id ? null : m.id)}
                                className="text-[11px] text-slate-500 hover:text-red-600 inline-flex items-center gap-1"
                              >
                                <Flag className="w-3 h-3" />
                                <span>Flag Unsupported Answer</span>
                              </button>
                            ) : (
                              <span />
                            )}
                          </div>
                        )}

                        {flagTargetId === m.id && (
                          <form onSubmit={handleFlagMessage} className="flex items-center gap-2 pt-1">
                            <input
                              required
                              type="text"
                              value={flagReason}
                              onChange={(e) => setFlagReason(e.target.value)}
                              placeholder="Describe missing evidence or inaccurate statement..."
                              className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-slate-950"
                            />
                            <button
                              type="submit"
                              className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-semibold whitespace-nowrap"
                            >
                              Submit Flag
                            </button>
                          </form>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {canAsk && (
                <form onSubmit={handleAsk} className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2">
                  <input
                    required
                    type="text"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="Ask grounded question referencing complaints, indicators, UPIs, or campaigns..."
                    className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <button
                    type="submit"
                    disabled={asking}
                    className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{asking ? 'Querying...' : 'Ask Copilot'}</span>
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
