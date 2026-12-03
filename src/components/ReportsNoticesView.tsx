import React, { useEffect, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { apiRequest, downloadAuthorizedFile } from '../lib/api';
import { t } from '../lib/i18n';
import type { IndicatorSummary } from './IndicatorsTriageView';
import { CopyTextButton, EmptyState, InlineBanner, PageHeader } from './ui/Primitives';
import type { AuthUser, UiLang } from '../types';

interface GeneratedDoc {
  id: string;
  document_type: string;
  title: string;
  version: number;
  template_version: string;
  mime_type: string;
  sha256: string;
  generated_by: string;
  generated_at: string;
  review_status: string;
}

interface TemplateRow {
  id: string;
  name: string;
  doc_type: string;
  body_template: string;
  version: string;
}

interface ReportsNoticesViewProps {
  user: AuthUser;
  lang: UiLang;
}

export function ReportsNoticesView({ user, lang }: ReportsNoticesViewProps) {
  const [docs, setDocs] = useState<GeneratedDoc[]>([]);
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [indicators, setIndicators] = useState<IndicatorSummary[]>([]);
  const [cases, setCases] = useState<Array<{ id: string; crime_number: string; station: string; district: string }>>([]);

  // Document Generation Form
  const [documentType, setDocumentType] = useState<'investigation_report' | 'section_79_notice' | 'telecom_letter' | 'bank_letter' | 'email_draft'>('section_79_notice');
  const [format, setFormat] = useState<'pdf' | 'docx' | 'txt'>('pdf');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [caseId, setCaseId] = useState('');
  const [indicatorId, setIndicatorId] = useState('');
  const [recipientEntity, setRecipientEntity] = useState('Nodal Officer / Registrar');
  const [targetNumber, setTargetNumber] = useState('');
  const [accountOrUpi, setAccountOrUpi] = useState('');
  const [dateRange, setDateRange] = useState('2026-11-01 to 2026-11-30');
  const [finalUrl, setFinalUrl] = useState('Captured in verified dossier');
  const [evidenceHash, setEvidenceHash] = useState('See verified Evidence Vault SHA-256');
  const [remarks, setRemarks] = useState('');
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // New Template Form
  const [tplName, setTplName] = useState('');
  const [tplBody, setTplBody] = useState('');

  const canGenerate = user.role === 'investigator' || user.role === 'reviewer';

  const loadAll = async () => {
    const [dRes, tRes, iRes, cRes] = await Promise.all([
      apiRequest<{ documents: GeneratedDoc[] }>('/documents'),
      apiRequest<{ templates: TemplateRow[] }>('/templates'),
      apiRequest<{ indicators: IndicatorSummary[] }>('/indicators'),
      apiRequest<{ cases: Array<{ id: string; crime_number: string; station: string; district: string }> }>('/cases'),
    ]);
    setDocs(dRes.documents);
    setTemplates(tRes.templates);
    setIndicators(iRes.indicators);
    setCases(cRes.cases);
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setPreviewText(null);
    setBusy(true);
    try {
      const selectedCase = cases.find((c) => c.id === caseId);
      const selectedInd = indicators.find((i) => i.id === indicatorId);
      const res = await apiRequest<{ document: { previewText: string; title: string; version: number } }>('/documents/generate', {
        method: 'POST',
        body: JSON.stringify({
          documentType,
          format: documentType === 'email_draft' ? 'txt' : format,
          templateId: selectedTemplateId || undefined,
          caseId: caseId || null,
          indicatorId: indicatorId || null,
          fields: {
            case_number: selectedCase?.crime_number || 'NCRP-CONSOLIDATED-2026',
            station: selectedCase?.station || 'Cyber Crime Wing',
            district: selectedCase?.district || 'Chennai',
            recipient_entity: recipientEntity,
            target_number: targetNumber || selectedInd?.normalized_value || '',
            target_identifier: targetNumber || accountOrUpi || selectedInd?.normalized_value || '',
            account_or_upi: accountOrUpi || selectedInd?.normalized_value || '',
            date_range: dateRange,
            final_url: finalUrl,
            evidence_hash: evidenceHash,
            remarks: remarks || 'Populated from verified investigation records.',
            officer_name: user.displayName,
          },
        }),
      });
      setPreviewText(res.document.previewText);
      setSuccessMsg(`Generated versioned output: ${res.document.title} (v${res.document.version})`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Document generation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/templates', {
        method: 'POST',
        body: JSON.stringify({ name: tplName, docType: documentType, bodyTemplate: tplBody }),
      });
      setTplName('');
      setTplBody('');
      setSuccessMsg('Reusable template saved.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save template.');
    }
  };

  const matchingTemplates = templates.filter((tpl) => tpl.doc_type === documentType);

  return (
    <div className="space-y-6">
      <PageHeader
        title={lang === 'ta' ? 'அறிக்கைகள் & பிரிவு 79(3)(b) வரைவு நோட்டீஸ்' : 'Reports, Letters & Section 79(3)(b) Draft Notices'}
        subtitle="Consolidated 22-column CSV/XLSX exports · Versioned PDF/DOCX reports · Human-verified Section 79(3)(b) notice drafts"
        actions={
          <>
            <button
              onClick={() => downloadAuthorizedFile('/exports/investigations?format=csv', 'investigations.csv')}
              className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('exportCsv', lang)}</span>
            </button>
            <button
              onClick={() => downloadAuthorizedFile('/exports/investigations?format=xlsx', 'investigations.xlsx')}
              className="px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('exportXlsx', lang)}</span>
            </button>
          </>
        }
      />

      {!canGenerate && (
        <InlineBanner tone="warning">
          Document generation is restricted to Investigating Officers and Reviewers. Administrators can download consolidated CSV/XLSX summaries and anonymised case datasets.
        </InlineBanner>
      )}

      {error && <InlineBanner tone="error">{error}</InlineBanner>}
      {successMsg && <InlineBanner tone="success">{successMsg}</InlineBanner>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {canGenerate && (
          <form
            onSubmit={handleGenerate}
            className="lg:col-span-6 p-5 sm:p-6 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Generate Versioned Output</h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Document Type</label>
                <select
                  value={documentType}
                  onChange={(e) => {
                    setDocumentType(e.target.value as typeof documentType);
                    setSelectedTemplateId('');
                  }}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="section_79_notice">Section 79(3)(b) Draft Notice</option>
                  <option value="investigation_report">Investigation Report (with SHA-256)</option>
                  <option value="telecom_letter">Telecom Nodal Officer Letter (CDR/CAF)</option>
                  <option value="bank_letter">Bank Nodal Officer Letter</option>
                  <option value="email_draft">Official Email Draft (Plain Text)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Output Format</label>
                <select
                  disabled={documentType === 'email_draft'}
                  value={documentType === 'email_draft' ? 'txt' : format}
                  onChange={(e) => setFormat(e.target.value as 'pdf' | 'docx' | 'txt')}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="pdf">PDF (.pdf)</option>
                  <option value="docx">Word (.docx)</option>
                  <option value="txt">Plain Text (.txt)</option>
                </select>
              </div>
            </div>

            {matchingTemplates.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Template</label>
                <select
                  value={selectedTemplateId}
                  onChange={(e) => setSelectedTemplateId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">Default System Template</option>
                  {matchingTemplates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name} (v{tpl.version})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Linked Case (Optional)</label>
                <select
                  value={caseId}
                  onChange={(e) => setCaseId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">(None / General)</option>
                  {cases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.crime_number}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Linked Indicator {documentType === 'section_79_notice' ? '(Human-Verified Required *)' : '(Optional)'}
                </label>
                <select
                  required={documentType === 'section_79_notice'}
                  value={indicatorId}
                  onChange={(e) => setIndicatorId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">Select indicator...</option>
                  {indicators.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.normalized_value} ({i.review_decision ? `Verified: ${i.verified_category}` : 'Unverified'})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Recipient / Nodal Authority</label>
                <input
                  required
                  value={recipientEntity}
                  onChange={(e) => setRecipientEntity(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Date Range</label>
                <input
                  value={dateRange}
                  onChange={(e) => setDateRange(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              {documentType === 'telecom_letter' && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Target Mobile Number</label>
                  <input
                    required
                    value={targetNumber}
                    onChange={(e) => setTargetNumber(e.target.value)}
                    placeholder="+9198..."
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              )}
              {documentType === 'bank_letter' && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Account / UPI Identifier</label>
                  <input
                    required
                    value={accountOrUpi}
                    onChange={(e) => setAccountOrUpi(e.target.value)}
                    placeholder="Account number or UPI ID"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              )}
              {documentType === 'section_79_notice' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Observed Final URL</label>
                    <input
                      value={finalUrl}
                      onChange={(e) => setFinalUrl(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Evidence SHA-256 Ref</label>
                    <input
                      value={evidenceHash}
                      onChange={(e) => setEvidenceHash(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Officer Remarks / Summary</label>
              <textarea
                rows={2}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Provide verification summary and requested preservation action..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{busy ? 'Generating...' : 'Generate Versioned Document'}</span>
            </button>

            {previewText && (
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Generated Document Preview</span>
                  <CopyTextButton value={previewText} label="Copy Text" />
                </div>
                <pre className="p-3.5 rounded-lg bg-[#F6F8FB] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono whitespace-pre-wrap max-h-60 overflow-y-auto leading-relaxed">
                  {previewText}
                </pre>
              </div>
            )}
          </form>
        )}

        <div className={`${canGenerate ? 'lg:col-span-6' : 'lg:col-span-12'} space-y-6`}>
          <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Generated Outputs ({docs.length})</h3>
            {docs.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="No Documents Generated"
                description="Versioned PDF, DOCX, and TXT outputs generated from verified investigations appear here."
              />
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {docs.map((d) => (
                  <div key={d.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {d.title} (v{d.version})
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 flex flex-wrap items-center gap-1.5">
                        <span>SHA-256: {d.sha256.slice(0, 14)}...</span>
                        <span>·</span>
                        <span>{d.review_status}</span>
                        <span>·</span>
                        <span>{d.generated_by}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <CopyTextButton value={d.sha256} label="Hash" />
                      <button
                        onClick={() => downloadAuthorizedFile(`/documents/${d.id}/download`, `${d.document_type}_v${d.version}`)}
                        className="px-3 py-1.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
                      >
                        <Download className="w-3 h-3" />
                        <span>Download</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={handleSaveTemplate}
            className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Reusable Notice & Letter Templates ({templates.length})
            </h3>
            <input
              required
              placeholder="Template name..."
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <textarea
              required
              rows={3}
              placeholder="Template body using {{case_number}}, {{recipient_entity}}, {{remarks}}, {{officer_name}}..."
              value={tplBody}
              onChange={(e) => setTplBody(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
            <button
              type="submit"
              className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold whitespace-nowrap"
            >
              Save Template for Reuse
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
