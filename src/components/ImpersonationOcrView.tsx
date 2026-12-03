import React, { useEffect, useState } from 'react';
import { ScanSearch, Languages, Upload, CheckCircle2, XCircle, ShieldAlert, Plus, Edit3 } from 'lucide-react';
import { apiRequest, fetchAuthorizedBlobUrl } from '../lib/api';
import { EmptyState, InlineBanner, PageHeader } from './ui/Primitives';
import type { AuthUser, UiLang } from '../types';

interface BrandReferenceRow {
  id: string;
  brand_name: string;
  official_domain: string;
  reference_url: string;
  reference_title: string;
  verification_status: string;
  source_note: string;
  is_synthetic: number;
}

interface ImpersonationAssessmentRow {
  id: string;
  indicator_id: string;
  suspect_domain: string;
  brand_name: string;
  official_domain: string;
  domain_similarity: number;
  text_similarity: number;
  visual_similarity: number;
  layout_similarity: number;
  overall_similarity: number;
  recommendation: string;
  human_status: string;
  evidence_excerpts_json: string;
  uncertainties_json: string;
  created_at: string;
}

interface OcrDocumentSummary {
  id: string;
  evidence_id: string;
  original_filename: string;
  language_detected: string;
  ocr_engine: string;
  processing_status: string;
  extraction_count: number;
  created_at: string;
}

interface OcrDocumentDetail {
  asset: OcrDocumentSummary & { document_type: string; language_confidence: number };
  pages: Array<{ page_number: number; extracted_text: string; language: string; confidence: number }>;
  extractions: Array<{
    id: string;
    indicator_type: string;
    raw_text: string;
    normalised_candidate: string;
    bounding_box_json: string;
    confidence: number;
    review_status: string;
    corrected_value: string | null;
  }>;
}

interface ImpersonationOcrViewProps {
  user: AuthUser;
  lang: UiLang;
}

export function ImpersonationOcrView({ user, lang }: ImpersonationOcrViewProps) {
  const [subTab, setSubTab] = useState<'impersonation' | 'ocr'>('impersonation');
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // E03 State
  const [assessments, setAssessments] = useState<ImpersonationAssessmentRow[]>([]);
  const [brandRefs, setBrandRefs] = useState<BrandReferenceRow[]>([]);
  const [domainIndicators, setDomainIndicators] = useState<Array<{ id: string; normalized_value: string }>>([]);
  const [targetIndicatorId, setTargetIndicatorId] = useState('');
  const [newBrandName, setNewBrandName] = useState('');
  const [newBrandDomain, setNewBrandDomain] = useState('');
  const [newBrandUrl, setNewBrandUrl] = useState('');
  const [newBrandTitle, setNewBrandTitle] = useState('');
  const [newBrandKeywords, setNewBrandKeywords] = useState('');
  const [newBrandNote, setNewBrandNote] = useState('');

  // E07 State
  const [ocrDocs, setOcrDocs] = useState<OcrDocumentSummary[]>([]);
  const [selectedOcrId, setSelectedOcrId] = useState<string | null>(null);
  const [ocrDetail, setOcrDetail] = useState<OcrDocumentDetail | null>(null);
  const [previewImgUrl, setPreviewImgUrl] = useState<string | null>(null);
  const [manualHint, setManualHint] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [uploadingOcr, setUploadingOcr] = useState(false);

  const canAnalyze = user.role === 'investigator' || user.role === 'reviewer';
  const isAdmin = user.role === 'admin';

  const loadAll = async () => {
    const [aRes, rRes, iRes, oRes] = await Promise.all([
      apiRequest<{ assessments: ImpersonationAssessmentRow[] }>('/impersonation/assessments'),
      apiRequest<{ references: BrandReferenceRow[] }>('/brand-references'),
      apiRequest<{ indicators: Array<{ id: string; indicator_type: string; normalized_value: string }> }>('/indicators'),
      apiRequest<{ documents: OcrDocumentSummary[] }>('/documents/ocr'),
    ]);
    setAssessments(aRes.assessments);
    setBrandRefs(rRes.references);
    const doms = iRes.indicators.filter((i) => i.indicator_type === 'domain' || i.indicator_type === 'url');
    setDomainIndicators(doms);
    if (!targetIndicatorId && doms.length > 0) setTargetIndicatorId(doms[0].id);
    setOcrDocs(oRes.documents);
    if (!selectedOcrId && oRes.documents.length > 0) setSelectedOcrId(oRes.documents[0].id);
  };

  useEffect(() => {
    loadAll();
    return () => {
      if (previewImgUrl) URL.revokeObjectURL(previewImgUrl);
    };
  }, []);

  useEffect(() => {
    if (!selectedOcrId) {
      setOcrDetail(null);
      return;
    }
    apiRequest<OcrDocumentDetail>(`/documents/${selectedOcrId}/ocr`).then(async (res) => {
      setOcrDetail(res);
      if (previewImgUrl) URL.revokeObjectURL(previewImgUrl);
      if (res.asset.evidence_id && /\.(png|jpg|jpeg|svg|gif)$/i.test(res.asset.original_filename)) {
        try {
          const url = await fetchAuthorizedBlobUrl(`/evidence/${res.asset.evidence_id}/download?preview=1`);
          setPreviewImgUrl(url);
        } catch {
          setPreviewImgUrl(null);
        }
      } else {
        setPreviewImgUrl(null);
      }
    });
  }, [selectedOcrId]);

  const handleRunImpersonation = async () => {
    if (!targetIndicatorId) return;
    setError(null);
    try {
      await apiRequest('/impersonation/assessments', {
        method: 'POST',
        body: JSON.stringify({ indicatorId: targetIndicatorId }),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impersonation assessment failed.');
    }
  };

  const handleReviewImpersonation = async (id: string, humanStatus: 'confirmed_impersonation' | 'inconclusive' | 'no_impersonation') => {
    await apiRequest(`/impersonation/assessments/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ humanStatus }),
    });
    await loadAll();
  };

  const handleAddBrandRef = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/brand-references', {
        method: 'POST',
        body: JSON.stringify({
          brandName: newBrandName,
          officialDomain: newBrandDomain,
          referenceUrl: newBrandUrl,
          referenceTitle: newBrandTitle,
          keywords: newBrandKeywords.split(',').map((k) => k.trim()).filter(Boolean),
          sourceNote: newBrandNote,
        }),
      });
      setNewBrandName('');
      setNewBrandDomain('');
      setNewBrandUrl('');
      setNewBrandTitle('');
      setNewBrandKeywords('');
      setNewBrandNote('');
      setMsg('Official brand reference registered and verified.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create brand reference.');
    }
  };

  const handleUploadOcr = async (file: File) => {
    setError(null);
    setUploadingOcr(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (manualHint.trim()) fd.append('manualTranscriptHint', manualHint.trim());
      const res = await apiRequest<{ document: { id: string } }>('/documents/ocr', { method: 'POST', body: fd });
      setManualHint('');
      await loadAll();
      setSelectedOcrId(res.document.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OCR processing failed.');
    } finally {
      setUploadingOcr(false);
    }
  };

  const handleOcrCandidateReview = async (
    extractionId: string,
    decision: 'approved' | 'corrected' | 'rejected',
    correctedValue?: string
  ) => {
    if (!selectedOcrId) return;
    await apiRequest(`/documents/${selectedOcrId}/extractions/${extractionId}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision, correctedValue }),
    });
    setEditId(null);
    setEditValue('');
    const detailRes = await apiRequest<OcrDocumentDetail>(`/documents/${selectedOcrId}/ocr`);
    setOcrDetail(detailRes);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={lang === 'ta' ? 'ஆள்மாறாட்டக் கண்டறிதல் & தமிழ் OCR' : 'Brand Impersonation & Multilingual OCR (EN / தமிழ்)'}
        subtitle="Advisory clone similarity with explicit uncertainty · Local English/Tamil document & screenshot extraction without fabricated text"
        actions={
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
            <button
              onClick={() => setSubTab('impersonation')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 whitespace-nowrap ${
                subTab === 'impersonation' ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-50 shadow-xs' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <ScanSearch className="w-3.5 h-3.5" />
              <span>Impersonation Detection</span>
            </button>
            <button
              onClick={() => setSubTab('ocr')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 whitespace-nowrap ${
                subTab === 'ocr' ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-50 shadow-xs' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Languages className="w-3.5 h-3.5" />
              <span>Multilingual OCR (EN / தமிழ்)</span>
            </button>
          </div>
        }
      />

      {error && <InlineBanner tone="error">{error}</InlineBanner>}
      {msg && <InlineBanner tone="info">{msg}</InlineBanner>}

      {subTab === 'impersonation' && (
        <div className="space-y-6">
          {canAnalyze && (
            <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-600 dark:text-slate-400">
                Compare suspect domain/URL against locally verified official brand references:
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={targetIndicatorId}
                  onChange={(e) => setTargetIndicatorId(e.target.value)}
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {domainIndicators.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.normalized_value}
                    </option>
                  ))}
                </select>
                <button
                  onClick={handleRunImpersonation}
                  disabled={!targetIndicatorId}
                  className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                >
                  Assess Clone Similarity
                </button>
              </div>
            </div>
          )}

          <div className="space-y-4">
            {assessments.length === 0 ? (
              <div className="p-6 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
                <EmptyState
                  icon={ShieldAlert}
                  title="No Impersonation Assessments Yet"
                  description="Select a domain indicator above to compare domain homoglyphs, text cues, layout elements, and visual similarity against verified official portals."
                />
              </div>
            ) : (
              assessments.map((a) => {
                const caveats: string[] = JSON.parse(a.uncertainties_json || '[]');
                return (
                  <div key={a.id} className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="font-mono font-bold text-sm text-slate-900 dark:text-slate-100">
                          {a.suspect_domain} → {a.brand_name} ({a.official_domain})
                        </div>
                        <div className="text-slate-500 mt-0.5 font-mono">
                          Recommendation:{' '}
                          <span className={a.recommendation === 'Possible impersonation' ? 'text-red-700 dark:text-red-400 font-semibold' : 'text-amber-700 dark:text-amber-400 font-semibold'}>
                            {a.recommendation}
                          </span>{' '}
                          · Composite: {Math.round(a.overall_similarity * 100)}% · Review: {a.human_status}
                        </div>
                      </div>
                      {canAnalyze && (
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => handleReviewImpersonation(a.id, 'confirmed_impersonation')}
                            className="px-2.5 py-1 rounded-md border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 font-medium"
                          >
                            Confirm Clone
                          </button>
                          <button
                            onClick={() => handleReviewImpersonation(a.id, 'inconclusive')}
                            className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-medium"
                          >
                            Inconclusive
                          </button>
                          <button
                            onClick={() => handleReviewImpersonation(a.id, 'no_impersonation')}
                            className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-medium"
                          >
                            Not Clone
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 font-mono tabular-nums">
                      <div>Domain Sim: {Math.round(a.domain_similarity * 100)}%</div>
                      <div>Text Sim: {Math.round(a.text_similarity * 100)}%</div>
                      <div>Layout Sim: {Math.round(a.layout_similarity * 100)}%</div>
                      <div>Visual Sim: {Math.round(a.visual_similarity * 100)}%</div>
                    </div>

                    {caveats.length > 0 && (
                      <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-400 space-y-0.5">
                        {caveats.map((c, i) => (
                          <div key={i}>• {c}</div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Official Brand Reference Catalog */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Verified Official Brand References ({brandRefs.length})
            </h3>
            {isAdmin && (
              <form onSubmit={handleAddBrandRef} className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs pb-3 border-b border-slate-200 dark:border-slate-800">
                <input required placeholder="Brand Name (e.g. State Bank of India)" value={newBrandName} onChange={(e) => setNewBrandName(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                <input required placeholder="Official Domain (e.g. sbi.co.in)" value={newBrandDomain} onChange={(e) => setNewBrandDomain(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                <input required placeholder="Official Reference URL" value={newBrandUrl} onChange={(e) => setNewBrandUrl(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                <input required placeholder="Official Portal Title" value={newBrandTitle} onChange={(e) => setNewBrandTitle(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                <input placeholder="Keywords (comma-sep)" value={newBrandKeywords} onChange={(e) => setNewBrandKeywords(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                <div className="flex gap-2">
                  <input required placeholder="Verification note..." value={newBrandNote} onChange={(e) => setNewBrandNote(e.target.value)} className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
                  <button type="submit" className="px-3 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold flex items-center gap-1 whitespace-nowrap">
                    <Plus className="w-3.5 h-3.5" />
                    <span>Register</span>
                  </button>
                </div>
              </form>
            )}
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {brandRefs.map((ref) => (
                <div key={ref.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{ref.brand_name}</span>{' '}
                    <span className="font-mono text-slate-500">({ref.official_domain})</span>
                    <div className="text-[11px] text-slate-500">{ref.source_note}</div>
                  </div>
                  <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                    {ref.verification_status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'ocr' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 space-y-4">
            {canAnalyze && (
              <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Upload Screenshot / Document</h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Supports PNG, JPG, SVG, PDF, and TXT (English + தமிழ்). Original artifact is archived immutably in the Evidence Vault before extraction.
                </p>
                <textarea
                  rows={2}
                  value={manualHint}
                  onChange={(e) => setManualHint(e.target.value)}
                  placeholder="Optional analyst transcript fallback (used only if local Tesseract binary is absent for raster images)..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <label className="w-full py-2.5 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploadingOcr ? 'Extracting Locally...' : 'Select File for Local OCR'}</span>
                  <input
                    type="file"
                    accept=".png,.jpg,.jpeg,.tif,.tiff,.bmp,.svg,.pdf,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadOcr(f);
                    }}
                  />
                </label>
              </div>
            )}

            <div className="p-4 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                Processed OCR Assets ({ocrDocs.length})
              </div>
              {ocrDocs.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">No OCR documents uploaded yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {ocrDocs.map((d) => (
                    <button
                      key={d.id}
                      onClick={() => setSelectedOcrId(d.id)}
                      className={`w-full text-left p-2.5 rounded-lg text-xs space-y-1 ${
                        selectedOcrId === d.id
                          ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <div className="font-mono font-semibold truncate">{d.original_filename}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        Lang: {d.language_detected} · {d.processing_status} · {d.extraction_count} candidates
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-8 space-y-5">
            {!ocrDetail ? (
              <div className="p-6 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
                <EmptyState
                  icon={Languages}
                  title="Select or Upload an OCR Asset"
                  description="Inspect side-by-side source captures, extracted English and Tamil text spans, bounding box coordinates, and approve or correct extracted indicators."
                />
              </div>
            ) : (
              <>
                <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100">
                        {ocrDetail.asset.original_filename}
                      </h3>
                      <div className="text-xs font-mono text-slate-500 mt-0.5">
                        Language: {ocrDetail.asset.language_detected} ({Math.round((ocrDetail.asset.language_confidence || 0) * 100)}%) · Engine: {ocrDetail.asset.ocr_engine} · Status: {ocrDetail.asset.processing_status}
                      </div>
                    </div>
                  </div>

                  {ocrDetail.asset.processing_status === 'needs_manual_transcription' && (
                    <InlineBanner tone="warning">
                      Local Tesseract OCR engine is not installed in this runtime for raster image files. Zero text was fabricated; upload SVG/PDF/TXT or provide an analyst-verified transcript alongside the image.
                    </InlineBanner>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">Preserved Source Document</div>
                      {previewImgUrl ? (
                        <img
                          src={previewImgUrl}
                          alt={ocrDetail.asset.original_filename}
                          className="w-full max-h-64 object-contain rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950"
                        />
                      ) : (
                        <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
                          Binary/PDF original archived securely in Evidence Vault ({ocrDetail.asset.document_type}).
                        </div>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">Extracted Text (EN / தமிழ்)</div>
                      <pre className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-[#F6F8FB] dark:bg-slate-950 text-xs font-mono whitespace-pre-wrap max-h-64 overflow-y-auto text-slate-800 dark:text-slate-200">
                        {ocrDetail.pages[0]?.extracted_text || '[No machine text extracted]'}
                      </pre>
                    </div>
                  </div>
                </div>

                <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Human-Reviewed Extraction Candidates ({ocrDetail.extractions.length})
                  </h3>
                  {ocrDetail.extractions.length === 0 ? (
                    <p className="text-xs text-slate-500">No indicator or Tamil/English scam phrase candidates extracted.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl text-xs">
                      {ocrDetail.extractions.map((ext) => {
                        const bbox = JSON.parse(ext.bounding_box_json || '{}');
                        return (
                          <div key={ext.id} className="p-3 flex flex-wrap items-center justify-between gap-3">
                            <div className="space-y-1 min-w-0 flex-1">
                              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 break-all">
                                [{ext.indicator_type}] {ext.corrected_value || ext.normalised_candidate}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500">
                                Raw: "{ext.raw_text}" · Box: ({bbox.x},{bbox.y},{bbox.width}x{bbox.height}) · Conf: {Math.round(ext.confidence * 100)}% · Status: {ext.review_status}
                              </div>
                              {editId === ext.id && (
                                <div className="flex items-center gap-2 pt-1">
                                  <input
                                    value={editValue}
                                    onChange={(e) => setEditValue(e.target.value)}
                                    className="flex-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                                  />
                                  <button
                                    onClick={() => handleOcrCandidateReview(ext.id, 'corrected', editValue)}
                                    className="px-2.5 py-1 rounded bg-blue-700 text-white font-semibold"
                                  >
                                    Save Correction
                                  </button>
                                </div>
                              )}
                            </div>
                            {canAnalyze && (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  onClick={() => handleOcrCandidateReview(ext.id, 'approved')}
                                  className="px-2.5 py-1 rounded border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 font-medium inline-flex items-center gap-1"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Approve</span>
                                </button>
                                <button
                                  onClick={() => {
                                    setEditId(editId === ext.id ? null : ext.id);
                                    setEditValue(ext.corrected_value || ext.normalised_candidate);
                                  }}
                                  className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium inline-flex items-center gap-1"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  <span>Correct</span>
                                </button>
                                <button
                                  onClick={() => handleOcrCandidateReview(ext.id, 'rejected')}
                                  className="px-2.5 py-1 rounded border border-red-300 dark:border-red-800 text-red-700 dark:text-red-400 font-medium inline-flex items-center gap-1"
                                >
                                  <XCircle className="w-3 h-3" />
                                  <span>Reject</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
