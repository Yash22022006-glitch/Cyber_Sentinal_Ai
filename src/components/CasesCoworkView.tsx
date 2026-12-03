import React, { useEffect, useMemo, useState } from 'react';
import {
  FolderPlus,
  Upload,
  Play,
  Send,
  Link2,
  FileText,
  Search,
  Briefcase,
  MessageSquare,
  Table2,
  FolderOpen,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { t } from '../lib/i18n';
import { CopyTextButton, EmptyState, InlineBanner, PageHeader } from './ui/Primitives';
import type { AuthUser, NavSection, UiLang } from '../types';

interface CaseItem {
  id: string;
  crime_number: string;
  incident_date: string;
  station: string;
  district: string;
  description: string;
  assigned_folder_label: string;
  status: string;
  file_count: number;
  record_count: number;
  updated_at: string;
}

interface CaseFileRow {
  id: string;
  filename: string;
  file_type: string;
  detected_record_type: 'CDR' | 'IPDR' | 'CAF' | 'BANK' | 'OTHER';
  confirmed_record_type: 'CDR' | 'IPDR' | 'CAF' | 'BANK' | 'OTHER';
  size_bytes: number;
  sha256: string;
  status: string;
  error_reason: string | null;
  import_summary_json: string | null;
}

interface CaseSampleRecord {
  id: string;
  record_type: string;
  row_number: number;
  primary_identifier: string | null;
  secondary_identifier: string | null;
  record_timestamp: string | null;
  amount: number | null;
  is_ocr_extract: number;
  ocr_confidence: number | null;
  filename: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  language: string;
  content: string;
  citations_json: string;
  model_version: string | null;
  created_at: string;
}

interface CaseDetail {
  case: CaseItem;
  files: CaseFileRow[];
  recordSummary: Array<{ record_type: string; count: number }>;
  sampleRecords: CaseSampleRecord[];
  messages: ChatMessage[];
  crossMatches: Array<{
    identifier: string;
    matchedCrimeNumber: string;
    recordType: string;
    filename: string;
    rowNumber: number;
  }>;
  generatedDocs: Array<{ id: string; title: string; version: number; sha256: string; generated_at: string }>;
}

interface CasesCoworkViewProps {
  user: AuthUser;
  lang: UiLang;
  onNavigate: (section: NavSection) => void;
}

export function CasesCoworkView({ user, lang, onNavigate }: CasesCoworkViewProps) {
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [caseQuery, setCaseQuery] = useState('');
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [activeTab, setActiveTab] = useState<'chat' | 'files' | 'records' | 'cross'>('chat');
  const [showNewForm, setShowNewForm] = useState(false);

  // New Case Form
  const [crimeNumber, setCrimeNumber] = useState('');
  const [incidentDate, setIncidentDate] = useState(new Date().toISOString().slice(0, 10));
  const [station, setStation] = useState('');
  const [district, setDistrict] = useState('');
  const [description, setDescription] = useState('');
  const [folderLabel, setFolderLabel] = useState('');

  // File Selection & Type Override
  const [selectedFileIds, setSelectedFileIds] = useState<Record<string, boolean>>({});
  const [typeOverrides, setTypeOverrides] = useState<Record<string, string>>({});
  const [parseSummaries, setParseSummaries] = useState<Array<Record<string, unknown>>>([]);
  const [dragActive, setDragActive] = useState(false);
  const [recordFilter, setRecordFilter] = useState<string>('ALL');

  // Chat
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [parseBusy, setParseBusy] = useState(false);
  const [lastDocAction, setLastDocAction] = useState<{ docType: string; recipientHint: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isAdminRestricted = user.role === 'admin';
  const canInvestigate = user.role === 'investigator' || user.role === 'reviewer';

  const loadCases = async () => {
    const res = await apiRequest<{ cases: CaseItem[] }>('/cases');
    setCases(res.cases);
    if (!selectedCaseId && res.cases.length > 0) {
      setSelectedCaseId(res.cases[0].id);
    }
  };

  const loadDetail = async (id: string) => {
    const res = await apiRequest<CaseDetail>(`/cases/${id}`);
    setDetail(res);
    const sel: Record<string, boolean> = {};
    const ovr: Record<string, string> = {};
    for (const f of res.files) {
      if (f.status === 'ready' || f.status === 'needs_ocr') sel[f.id] = true;
      ovr[f.id] = f.confirmed_record_type;
    }
    setSelectedFileIds(sel);
    setTypeOverrides(ovr);
  };

  useEffect(() => {
    loadCases();
  }, []);

  useEffect(() => {
    if (selectedCaseId) {
      loadDetail(selectedCaseId);
    }
  }, [selectedCaseId]);

  const filteredCases = useMemo(() => {
    const q = caseQuery.trim().toLowerCase();
    if (!q) return cases;
    return cases.filter(
      (c) =>
        c.crime_number.toLowerCase().includes(q) ||
        c.station.toLowerCase().includes(q) ||
        c.district.toLowerCase().includes(q)
    );
  }, [cases, caseQuery]);

  const filteredSampleRecords = useMemo(() => {
    const rows = detail?.sampleRecords || [];
    if (recordFilter === 'ALL') return rows;
    return rows.filter((r) => r.record_type === recordFilter);
  }, [detail, recordFilter]);

  const handleCreateCase = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const created = await apiRequest<{ id: string }>('/cases', {
        method: 'POST',
        body: JSON.stringify({
          crimeNumber,
          incidentDate,
          station,
          district,
          description,
          assignedFolderLabel: folderLabel || `/evidence/${crimeNumber}`,
        }),
      });
      setShowNewForm(false);
      setCrimeNumber('');
      setStation('');
      setDistrict('');
      setDescription('');
      setFolderLabel('');
      await loadCases();
      setSelectedCaseId(created.id);
      setActiveTab('files');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create case.');
    }
  };

  const uploadCaseFiles = async (fileList: FileList | File[]) => {
    if (!selectedCaseId || !fileList.length) return;
    setError(null);
    const fd = new FormData();
    Array.from(fileList).forEach((f) => fd.append('files', f));
    try {
      await apiRequest(`/cases/${selectedCaseId}/intake`, { method: 'POST', body: fd });
      await loadDetail(selectedCaseId);
      await loadCases();
      setActiveTab('files');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File scan failed.');
    }
  };

  const handleConfirmParse = async () => {
    if (!selectedCaseId) return;
    const ids = Object.entries(selectedFileIds)
      .filter(([, checked]) => checked)
      .map(([id]) => id);
    if (!ids.length) {
      setError('Select at least one ready file to parse.');
      return;
    }
    setError(null);
    setParseBusy(true);
    try {
      const res = await apiRequest<{ summaries: Array<Record<string, unknown>> }>(`/cases/${selectedCaseId}/parse`, {
        method: 'POST',
        body: JSON.stringify({ fileIds: ids, typeOverrides }),
      });
      setParseSummaries(res.summaries);
      await loadDetail(selectedCaseId);
      await loadCases();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Parse failed.');
    } finally {
      setParseBusy(false);
    }
  };

  const sendChat = async (text: string) => {
    if (!selectedCaseId || !text.trim()) return;
    setError(null);
    setChatBusy(true);
    setLastDocAction(null);
    try {
      const res = await apiRequest<{ reply: { suggestedDocumentAction?: { docType: string; recipientHint: string } | null } }>(
        `/cases/${selectedCaseId}/chat`,
        {
          method: 'POST',
          body: JSON.stringify({ message: text }),
        }
      );
      setChatInput('');
      if (res.reply.suggestedDocumentAction) {
        setLastDocAction(res.reply.suggestedDocumentAction);
      }
      await loadDetail(selectedCaseId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chat query failed.');
    } finally {
      setChatBusy(false);
    }
  };

  const totalParsedRecords = detail?.recordSummary.reduce((sum, r) => sum + r.count, 0) || 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title={lang === 'ta' ? 'வழக்குகள் & இருமொழி AI உரையாடல்' : 'Case Management & Bilingual CoWork Chat'}
        subtitle="Read-only SHA-256 folder intake · Confirm-before-parse (CDR/IPDR/CAF/Bank) · Per-case isolated Tamil & English assistant"
        actions={
          canInvestigate ? (
            <button
              onClick={() => setShowNewForm(!showNewForm)}
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <FolderPlus className="w-4 h-4" />
              <span>{t('newCase', lang)}</span>
            </button>
          ) : undefined
        }
      />

      {isAdminRestricted && (
        <InlineBanner tone="warning">
          Role Separation Active: Administrator accounts manage users, audit logs, and anonymised exports, and are blocked by the backend from parsing case files, using case chat, or generating investigation documents.
        </InlineBanner>
      )}

      {error && <InlineBanner tone="error">{error}</InlineBanner>}

      {showNewForm && canInvestigate && (
        <form onSubmit={handleCreateCase} className="p-6 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Register New Investigation Case</h3>
            <span className="text-xs text-slate-500">All fields are stored locally in SQLite</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Crime Number *</label>
              <input
                required
                placeholder="e.g. CR-2026-401"
                value={crimeNumber}
                onChange={(e) => setCrimeNumber(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Incident Date *</label>
              <input
                type="date"
                required
                value={incidentDate}
                onChange={(e) => setIncidentDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Police Station *</label>
              <input
                required
                placeholder="e.g. Cyber Crime PS"
                value={station}
                onChange={(e) => setStation(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">District *</label>
              <input
                required
                placeholder="e.g. Chennai"
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Assigned Local Evidence Folder *</label>
              <input
                required
                placeholder="e.g. /evidence/CR-2026-401"
                value={folderLabel}
                onChange={(e) => setFolderLabel(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Case Synopsis & Modus Operandi *</label>
            <textarea
              required
              rows={2}
              placeholder="Summarize initial complaint details..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div className="flex items-center gap-2">
            <button type="submit" className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold whitespace-nowrap">
              Save Case
            </button>
            <button
              type="button"
              onClick={() => setShowNewForm(false)}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium whitespace-nowrap"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Case Directory Sidebar */}
        <div className="lg:col-span-4 xl:col-span-3 space-y-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={caseQuery}
              onChange={(e) => setCaseQuery(e.target.value)}
              placeholder="Filter crime number or station..."
              className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827]"
            />
          </div>

          <div className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
            {filteredCases.length === 0 ? (
              <div className="p-5 text-xs text-slate-500 text-center">No matching cases found.</div>
            ) : (
              filteredCases.map((c) => {
                const active = selectedCaseId === c.id;
                return (
                  <button
                    key={c.id}
                    onClick={() => setSelectedCaseId(c.id)}
                    className={`w-full text-left p-4 transition-colors ${
                      active
                        ? 'bg-blue-50/80 dark:bg-blue-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-sm font-bold font-mono ${active ? 'text-blue-700 dark:text-blue-400' : 'text-slate-900 dark:text-slate-100'}`}>
                        {c.crime_number}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {c.incident_date}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400 truncate mt-1">
                      {c.station} · {c.district}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1.5 font-mono tabular-nums">
                      {c.file_count} files · {c.record_count} parsed rows
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Active Case Workspace */}
        <div className="lg:col-span-8 xl:col-span-9 space-y-5">
          {!detail ? (
            <div className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
              <EmptyState
                icon={Briefcase}
                title="No Case Selected"
                description="Select an existing investigation case on the left or register a new case to scan evidence folders and open the bilingual AI assistant."
              />
            </div>
          ) : (
            <>
              {/* Case Summary Header & Tab Navigation */}
              <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-lg font-bold font-mono text-slate-900 dark:text-slate-50">
                        {detail.case.crime_number}
                      </h2>
                      <span className="text-xs text-slate-500">
                        {detail.case.station}, {detail.case.district} · Incident {detail.case.incident_date}
                      </span>
                    </div>
                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{detail.case.description}</p>
                    <div className="text-xs text-slate-500 font-mono">
                      Folder: {detail.case.assigned_folder_label}
                      {detail.recordSummary.length > 0 && (
                        <>
                          {' · '}
                          {detail.recordSummary.map((r) => `${r.record_type}: ${r.count}`).join(' / ')}
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Segmented Sub-Workspace Tabs */}
                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg w-fit">
                  {[
                    { id: 'chat' as const, label: `Bilingual AI Chat · ${detail.messages.length}`, icon: MessageSquare },
                    { id: 'files' as const, label: `Files & Parse · ${detail.files.length}`, icon: FolderOpen },
                    { id: 'records' as const, label: `Parsed Records · ${totalParsedRecords}`, icon: Table2 },
                    { id: 'cross' as const, label: `Cross-Case Links · ${detail.crossMatches.length}`, icon: Link2 },
                  ].map((tabItem) => {
                    const Icon = tabItem.icon;
                    const active = activeTab === tabItem.id;
                    return (
                      <button
                        key={tabItem.id}
                        type="button"
                        onClick={() => setActiveTab(tabItem.id)}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-50 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{tabItem.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* TAB 1: Bilingual AI Chat */}
              {activeTab === 'chat' && (
                <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {lang === 'ta' ? 'வழக்கு AI விசாரணை உரையாடல் (தமிழ் / English)' : 'Case Investigation Assistant (Tamil & English)'}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Isolated exclusively to {detail.case.crime_number} · Every factual claim cites exact file & row · Legal sections on request only
                      </p>
                    </div>
                  </div>

                  {/* Quick Prompt Chips (Interactive Buttons) */}
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      'What next?',
                      'Top contacts & night calls',
                      'Analyze rapid bank transfers',
                      'அடுத்து என்ன?',
                      'சட்டப் பிரிவுகள் (Legal)',
                      'Generate notice to Airtel',
                    ].map((promptText) => (
                      <button
                        key={promptText}
                        type="button"
                        disabled={!canInvestigate || chatBusy}
                        onClick={() => sendChat(promptText)}
                        className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap transition-colors"
                      >
                        {promptText}
                      </button>
                    ))}
                  </div>

                  {/* Conversation History */}
                  <div className="space-y-3 max-h-[460px] overflow-y-auto p-4 rounded-xl bg-[#F6F8FB] dark:bg-[#090E17] border border-slate-200 dark:border-slate-800">
                    {detail.messages.length === 0 ? (
                      <EmptyState
                        icon={MessageSquare}
                        title="Start Case-Grounded Investigation Dialogue"
                        description="Ask about call frequency, night activity, bank outflow timing, 'what next?', legal provisions, or type directly in தமிழ்."
                      />
                    ) : (
                      detail.messages.map((msg) => {
                        const cites = JSON.parse(msg.citations_json || '[]') as Array<{
                          caseNumber: string;
                          filename: string;
                          rowNumber: number;
                          recordType: string;
                          isOcr?: boolean;
                          ocrConfidence?: number | null;
                        }>;
                        const isUser = msg.role === 'user';
                        return (
                          <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                            <div
                              className={`max-w-[90%] rounded-xl p-4 text-sm ${
                                isUser
                                  ? 'bg-blue-700 text-white'
                                  : 'bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100 w-full'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-3 mb-1.5 text-[11px] opacity-80">
                                <span className="font-semibold">
                                  {isUser ? user.displayName : 'CyberSentinel Local Analyst'}
                                </span>
                                <div className="flex items-center gap-2">
                                  <span className="font-mono tabular-nums">{msg.created_at.slice(11, 19)}</span>
                                  {!isUser && <CopyTextButton value={msg.content} label="Copy" />}
                                </div>
                              </div>
                              <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>
                              {cites.length > 0 && (
                                <div className="mt-3 pt-2.5 border-t border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-500 dark:text-slate-400 space-y-1">
                                  <div className="font-semibold text-slate-700 dark:text-slate-300">
                                    Evidence Citations ({cites.length})
                                  </div>
                                  {cites.map((c, idx) => (
                                    <div key={idx}>
                                      {c.caseNumber} · {c.filename} · Row {c.rowNumber} ({c.recordType})
                                      {c.isOcr ? ` [OCR Extract conf: ${c.ocrConfidence ?? 'N/A'}]` : ''}
                                    </div>
                                  ))}
                                </div>
                              )}
                              {msg.model_version && (
                                <div className="mt-2 text-[11px] text-slate-400 font-mono">
                                  {msg.model_version} · Lang: {msg.language}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {lastDocAction && (
                    <InlineBanner tone="info">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <span>Ready to prepare {lastDocAction.docType} for {lastDocAction.recipientHint}.</span>
                        <button
                          onClick={() => onNavigate('reports')}
                          className="px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>Open Document Generator</span>
                        </button>
                      </div>
                    </InlineBanner>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      sendChat(chatInput);
                    }}
                    className="flex items-center gap-2.5"
                  >
                    <input
                      type="text"
                      disabled={!canInvestigate || chatBusy}
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder={
                        canInvestigate
                          ? 'Ask about a number, call-bank timing, "what next?", legal sections, or type in தமிழ்...'
                          : 'Case chat restricted to Investigating Officers / Reviewers'
                      }
                      className="flex-1 px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={!canInvestigate || chatBusy || !chatInput.trim()}
                      className="px-4 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{chatBusy ? 'Analyzing...' : t('sendQuery', lang)}</span>
                    </button>
                  </form>
                </div>
              )}

              {/* TAB 2: Files & Confirm-Before-Parse */}
              {activeTab === 'files' && (
                <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-5">
                  {canInvestigate && (
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragActive(true);
                      }}
                      onDragLeave={() => setDragActive(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragActive(false);
                        if (e.dataTransfer.files?.length) uploadCaseFiles(e.dataTransfer.files);
                      }}
                      className={`p-5 rounded-xl border border-dashed transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                        dragActive
                          ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                          : 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/40'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          Scan Evidence Files into Case Folder (Read-Only Intake)
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Drop CDR, IPDR, CAF, Bank Statement CSV/XLSX, PDF, or Image files here. Raw SHA-256 is computed prior to parsing.
                        </p>
                      </div>
                      <label className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{t('uploadFolder', lang)}</span>
                        <input
                          type="file"
                          multiple
                          className="hidden"
                          onChange={(e) => e.target.files && uploadCaseFiles(e.target.files)}
                        />
                      </label>
                    </div>
                  )}

                  {detail.files.length === 0 ? (
                    <EmptyState
                      icon={FolderOpen}
                      title="No Evidence Files Scanned"
                      description="Upload files from the local case folder to inspect file types, compute SHA-256 digests, and confirm before parsing."
                    />
                  ) : (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          Folder File Inventory · Confirm record types and parse selected files
                        </h3>
                        {canInvestigate && (
                          <button
                            onClick={handleConfirmParse}
                            disabled={parseBusy}
                            className="px-3.5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            <Play className="w-3.5 h-3.5" />
                            <span>{parseBusy ? 'Parsing...' : t('confirmParse', lang)}</span>
                          </button>
                        )}
                      </div>

                      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                        <table className="w-full text-xs text-left">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-950/60">
                              <th className="px-3 py-2.5">Parse</th>
                              <th className="px-3 py-2.5">File Name</th>
                              <th className="px-3 py-2.5">Format</th>
                              <th className="px-3 py-2.5">Record Type</th>
                              <th className="px-3 py-2.5 text-right">Size</th>
                              <th className="px-3 py-2.5">SHA-256</th>
                              <th className="px-3 py-2.5">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {detail.files.map((f) => (
                              <tr key={f.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                <td className="px-3 py-2.5">
                                  <input
                                    type="checkbox"
                                    disabled={f.status === 'unsupported' || !canInvestigate}
                                    checked={Boolean(selectedFileIds[f.id])}
                                    onChange={(e) => setSelectedFileIds({ ...selectedFileIds, [f.id]: e.target.checked })}
                                  />
                                </td>
                                <td className="px-3 py-2.5 font-medium text-slate-900 dark:text-slate-100">{f.filename}</td>
                                <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400">{f.file_type}</td>
                                <td className="px-3 py-2.5">
                                  <select
                                    disabled={!canInvestigate}
                                    value={typeOverrides[f.id] || f.confirmed_record_type}
                                    onChange={(e) => setTypeOverrides({ ...typeOverrides, [f.id]: e.target.value })}
                                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                                  >
                                    <option value="CDR">CDR</option>
                                    <option value="IPDR">IPDR</option>
                                    <option value="CAF">CAF</option>
                                    <option value="BANK">Bank Statement</option>
                                    <option value="OTHER">Other</option>
                                  </select>
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-500">
                                  {Math.max(1, Math.round(f.size_bytes / 1024))} KB
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-500">
                                    <span>{f.sha256.slice(0, 12)}...</span>
                                    <CopyTextButton value={f.sha256} label="Hash" />
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <span
                                    className={
                                      f.status === 'parsed'
                                        ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                        : f.status === 'unsupported'
                                          ? 'text-red-600 font-medium'
                                          : 'text-amber-700 dark:text-amber-400 font-medium'
                                    }
                                  >
                                    {f.status}
                                  </span>
                                  {f.error_reason && <div className="text-[11px] text-slate-500 mt-0.5">{f.error_reason}</div>}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {parseSummaries.length > 0 && (
                    <InlineBanner tone="success">
                      <div className="space-y-1 text-xs">
                        <div className="font-semibold">Latest Parse Summary</div>
                        {parseSummaries.map((s, idx) => (
                          <div key={idx}>
                            <span className="font-semibold">{String(s.filename)}</span> ({String(s.recordType)}): Read {String(s.rowsRead)} · Imported {String(s.rowsImported)} · Rejected {String(s.rowsRejected)}
                            {Array.isArray(s.warnings) && s.warnings.length > 0 && (
                              <div className="text-amber-800 dark:text-amber-300 mt-0.5">
                                {(s.warnings as string[]).join(' | ')}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </InlineBanner>
                  )}
                </div>
              )}

              {/* TAB 3: Parsed Records Inspector */}
              {activeTab === 'records' && (
                <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        Parsed Structured Records Preview
                      </h3>
                      <p className="text-xs text-slate-500">Showing up to 60 normalized rows from parsed evidence files</p>
                    </div>
                    <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                      {['ALL', 'CDR', 'IPDR', 'CAF', 'BANK'].map((rt) => (
                        <button
                          key={rt}
                          type="button"
                          onClick={() => setRecordFilter(rt)}
                          className={`px-2.5 py-1 rounded-md text-xs font-medium ${
                            recordFilter === rt
                              ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {rt}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredSampleRecords.length === 0 ? (
                    <EmptyState
                      icon={Table2}
                      title="No Parsed Records Yet"
                      description="Confirm and parse files in the Files & Parse tab to view structured CDR, IPDR, CAF, and Bank statement records."
                    />
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                      <table className="w-full text-xs text-left">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-950/60">
                            <th className="px-3 py-2.5">Source File</th>
                            <th className="px-3 py-2.5 text-right">Row</th>
                            <th className="px-3 py-2.5">Type</th>
                            <th className="px-3 py-2.5">Primary Identifier</th>
                            <th className="px-3 py-2.5">Secondary / Counterparty</th>
                            <th className="px-3 py-2.5">Timestamp</th>
                            <th className="px-3 py-2.5 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {filteredSampleRecords.map((rec) => (
                            <tr key={rec.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                              <td className="px-3 py-2 font-medium text-slate-800 dark:text-slate-200">{rec.filename}</td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500">{rec.row_number}</td>
                              <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-400">{rec.record_type}</td>
                              <td className="px-3 py-2 font-mono text-slate-900 dark:text-slate-100">{rec.primary_identifier || '—'}</td>
                              <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-400 max-w-xs truncate">
                                {rec.secondary_identifier || '—'}
                              </td>
                              <td className="px-3 py-2 font-mono tabular-nums text-slate-500">{rec.record_timestamp || '—'}</td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">
                                {rec.amount !== null ? rec.amount.toLocaleString('en-IN') : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: Cross-Case Connections */}
              {activeTab === 'cross' && (
                <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Cross-Case Shared Identifiers
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Automated overlap detection across separate case workspaces (chat context remains strictly isolated per case)
                    </p>
                  </div>
                  {detail.crossMatches.length === 0 ? (
                    <EmptyState
                      icon={Link2}
                      title="No Cross-Case Overlaps Found"
                      description="No phone numbers, IPs, or payment identifiers from this case appear in other local cases."
                    />
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                      <table className="w-full text-xs text-left">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-950/60">
                            <th className="px-4 py-2.5">Shared Identifier</th>
                            <th className="px-3 py-2.5">Matched Case</th>
                            <th className="px-3 py-2.5">Record Type</th>
                            <th className="px-3 py-2.5">Source File</th>
                            <th className="px-4 py-2.5 text-right">Row</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {detail.crossMatches.map((m, idx) => (
                            <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                              <td className="px-4 py-2.5 font-mono font-semibold text-blue-700 dark:text-blue-400">{m.identifier}</td>
                              <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100">{m.matchedCrimeNumber}</td>
                              <td className="px-3 py-2.5">{m.recordType}</td>
                              <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400">{m.filename}</td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums">{m.rowNumber}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
