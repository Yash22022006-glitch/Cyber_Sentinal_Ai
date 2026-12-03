import React, { useEffect, useMemo, useState } from 'react';
import { ShieldCheck, Download, CheckCircle2, XCircle, Eye, Search, Shield, X, Lock, CopyPlus, FileArchive, History } from 'lucide-react';
import { apiRequest, downloadAuthorizedFile, fetchAuthorizedBlobUrl } from '../lib/api';
import { CopyTextButton, EmptyState, InlineBanner, PageHeader, SkeletonRows } from './ui/Primitives';
import type { AuthUser, UiLang } from '../types';

interface EvidenceRow {
  id: string;
  case_id: string | null;
  indicator_id: string | null;
  indicator_value: string | null;
  evidence_type: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  acquired_at: string;
  source_url: string | null;
  acquisition_method: string;
  parent_evidence_id: string | null;
  sealed_at: string | null;
}

interface CustodyResponse {
  evidence: EvidenceRow;
  events: Array<{
    id: string;
    event_type: string;
    actor_username: string;
    occurred_at: string;
    reason: string;
    event_hash: string;
  }>;
  derivedCopies: Array<{ id: string; original_filename: string; evidence_type: string; sha256: string; acquired_at: string }>;
  chainIntegrity: { valid: boolean; totalEvents: number };
}

interface EvidenceVaultViewProps {
  user: AuthUser;
  lang: UiLang;
}

export function EvidenceVaultView({ user, lang }: EvidenceVaultViewProps) {
  const [items, setItems] = useState<EvidenceRow[]>([]);
  const [typeFilter, setTypeFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [verifyMap, setVerifyMap] = useState<Record<string, { verified: boolean; verifiedAt: string }>>({});
  const [previewModal, setPreviewModal] = useState<{ title: string; url: string } | null>(null);
  const [custodyModal, setCustodyModal] = useState<CustodyResponse | null>(null);
  const [deriveType, setDeriveType] = useState<'redacted_copy' | 'analyst_annotation'>('analyst_annotation');
  const [deriveNote, setDeriveNote] = useState('');
  const [deriveText, setDeriveText] = useState('');
  const [manifestNotice, setManifestNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadEvidence = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ evidence: EvidenceRow[] }>('/evidence');
      setItems(res.evidence);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEvidence();
    return () => {
      if (previewModal?.url) URL.revokeObjectURL(previewModal.url);
    };
  }, []);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (typeFilter !== 'all' && item.evidence_type !== typeFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${item.original_filename} ${item.indicator_value || ''} ${item.source_url || ''} ${item.sha256}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, typeFilter, searchQuery]);

  const verifyHash = async (id: string) => {
    setError(null);
    try {
      const res = await apiRequest<{ verified: boolean; verifiedAt: string }>(`/evidence/${id}/verify-integrity`);
      setVerifyMap((prev) => ({ ...prev, [id]: { verified: res.verified, verifiedAt: res.verifiedAt } }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Integrity verification failed.');
    }
  };

  const openPreview = async (item: EvidenceRow) => {
    setError(null);
    try {
      if (previewModal?.url) URL.revokeObjectURL(previewModal.url);
      const url = await fetchAuthorizedBlobUrl(`/evidence/${item.id}/download?preview=1`);
      setPreviewModal({ title: item.original_filename, url });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load snapshot preview.');
    }
  };

  const openCustody = async (id: string) => {
    setError(null);
    try {
      const res = await apiRequest<CustodyResponse>(`/evidence/${id}/custody?logView=true`);
      setCustodyModal(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load custody chain.');
    }
  };

  const handleSeal = async (id: string) => {
    setError(null);
    await apiRequest(`/evidence/${id}/seal`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Sealed for prosecution / Section 79 evidentiary continuity.' }),
    });
    await openCustody(id);
    await loadEvidence();
  };

  const handleCreateDerived = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!custodyModal) return;
    setError(null);
    await apiRequest(`/evidence/${custodyModal.evidence.id}/derived`, {
      method: 'POST',
      body: JSON.stringify({
        derivationType: deriveType,
        note: deriveNote,
        redactedText: deriveText || undefined,
      }),
    });
    setDeriveNote('');
    setDeriveText('');
    await openCustody(custodyModal.evidence.id);
    await loadEvidence();
  };

  const handleExportManifest = async () => {
    setError(null);
    const ids = filteredItems.slice(0, 25).map((i) => i.id);
    const res = await apiRequest<{ manifestSha256: string; manifest: { totalItems: number; allVerified: boolean } }>(
      '/evidence/exports',
      {
        method: 'POST',
        body: JSON.stringify({ evidenceIds: ids }),
      }
    );
    setManifestNotice(
      `Signed Export Manifest preserved (${res.manifest.totalItems} artifacts verified=${String(res.manifest.allVerified)}, SHA-256 ${res.manifestSha256.slice(0, 16)}...).`
    );
    await loadEvidence();
  };

  const canDownload = user.role !== 'viewer';
  const canMutateCustody = user.role === 'investigator' || user.role === 'reviewer';

  return (
    <div className="space-y-6">
      <PageHeader
        title={lang === 'ta' ? 'ஆதாரப் பெட்டகம் & காவல் சங்கிலி' : 'Digital Evidence Vault & Chain of Custody'}
        subtitle="Immutable originals · Hash-chained custody log · Derived redacted copies & signed export manifests"
        actions={
          canDownload && (
            <button
              onClick={handleExportManifest}
              disabled={filteredItems.length === 0}
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <FileArchive className="w-3.5 h-3.5" />
              <span>Export Verified Manifest</span>
            </button>
          )
        }
      />

      {error && <InlineBanner tone="error">{error}</InlineBanner>}
      {manifestNotice && <InlineBanner tone="success">{manifestNotice}</InlineBanner>}

      {previewModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-6">
          <div className="w-full max-w-4xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100 truncate">
                {previewModal.title}
              </div>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(previewModal.url);
                  setPreviewModal(null);
                }}
                aria-label="Close preview"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={previewModal.url}
              alt={previewModal.title}
              referrerPolicy="no-referrer"
              className="w-full max-h-[75vh] object-contain rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950"
            />
          </div>
        </div>
      )}

      {custodyModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-3xl max-h-[88vh] overflow-y-auto bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 text-xs">
            <div className="flex items-start justify-between gap-4 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100">
                  {custodyModal.evidence.original_filename}
                </div>
                <div className="text-slate-500 mt-0.5 font-mono">
                  SHA-256: {custodyModal.evidence.sha256.slice(0, 24)}... · Custody Chain:{' '}
                  <span className={custodyModal.chainIntegrity.valid ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-red-600 font-semibold'}>
                    {custodyModal.chainIntegrity.valid ? `Valid (${custodyModal.chainIntegrity.totalEvents} events)` : 'Broken Chain'}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {canMutateCustody && !custodyModal.evidence.sealed_at && (
                  <button
                    onClick={() => handleSeal(custodyModal.evidence.id)}
                    className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold flex items-center gap-1 whitespace-nowrap"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Seal Evidence</span>
                  </button>
                )}
                <button
                  onClick={() => setCustodyModal(null)}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {custodyModal.evidence.sealed_at && (
              <InlineBanner tone="success">
                Sealed for legal preservation at {custodyModal.evidence.sealed_at.slice(0, 19)} UTC. Original bytes remain read-only.
              </InlineBanner>
            )}

            <div className="space-y-2">
              <div className="font-bold text-slate-900 dark:text-slate-100">Hash-Chained Custody Events</div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {custodyModal.events.map((ev) => (
                  <div key={ev.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {ev.event_type.toUpperCase()} · {ev.actor_username}
                      </div>
                      <div className="text-slate-600 dark:text-slate-400">{ev.reason}</div>
                    </div>
                    <div className="font-mono text-[11px] text-slate-400 text-right">
                      <div>{ev.occurred_at.slice(0, 19)}</div>
                      <div>{ev.event_hash.slice(0, 12)}...</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {custodyModal.derivedCopies.length > 0 && (
              <div className="space-y-2">
                <div className="font-bold text-slate-900 dark:text-slate-100">Derived Copies & Annotations</div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {custodyModal.derivedCopies.map((dc) => (
                    <div key={dc.id} className="p-2.5 flex items-center justify-between font-mono text-[11px]">
                      <span>{dc.original_filename}</span>
                      <span className="text-slate-500">{dc.sha256.slice(0, 14)}...</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {canMutateCustody && (
              <form onSubmit={handleCreateDerived} className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <CopyPlus className="w-3.5 h-3.5" />
                  <span>Create Derived Working Copy (Original Never Altered)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={deriveType}
                    onChange={(e) => setDeriveType(e.target.value as typeof deriveType)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="analyst_annotation">Analyst Annotation</option>
                    <option value="redacted_copy">Redacted Working Copy</option>
                  </select>
                  <input
                    required
                    placeholder="Reason / annotation note..."
                    value={deriveNote}
                    onChange={(e) => setDeriveNote(e.target.value)}
                    className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                {deriveType === 'redacted_copy' && (
                  <textarea
                    rows={2}
                    placeholder="Redacted excerpt..."
                    value={deriveText}
                    onChange={(e) => setDeriveText(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                )}
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold whitespace-nowrap"
                >
                  Save Immutable Derived Copy
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="p-4 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
          {[
            { value: 'all', label: 'All Evidence' },
            { value: 'website_snapshot', label: 'Page Snapshots' },
            { value: 'ocr_source', label: 'OCR Captures' },
            { value: 'derived_copy', label: 'Derived Copies' },
            { value: 'export_manifest', label: 'Manifests' },
            { value: 'ncrp_import', label: 'NCRP Sheets' },
          ].map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setTypeFilter(tab.value)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                typeFilter === tab.value
                  ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-50 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative min-w-56">
          <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search filename, URL, or SHA-256..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
      </div>

      <div className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-x-auto">
        {loading ? (
          <SkeletonRows rows={5} />
        ) : filteredItems.length === 0 ? (
          <EmptyState
            icon={Shield}
            title="No Preserved Evidence Found"
            description="Evidence artifacts appear automatically when NCRP spreadsheets, case files, OCR uploads, or safe website snapshots are captured."
          />
        ) : (
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-950/60">
                <th className="px-4 py-3 font-semibold">File / Artifact</th>
                <th className="px-3 py-3 font-semibold">Type</th>
                <th className="px-3 py-3 font-semibold">Linked Indicator / Source</th>
                <th className="px-3 py-3 font-semibold">SHA-256 Digest</th>
                <th className="px-3 py-3 font-semibold">Acquired (UTC)</th>
                <th className="px-4 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredItems.map((item) => {
                const ver = verifyMap[item.id];
                const isImage = item.mime_type.startsWith('image/');
                return (
                  <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                      <div>{item.original_filename}</div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                        {Math.max(1, Math.round(item.size_bytes / 1024))} KB · {item.acquisition_method}
                        {item.sealed_at ? ' · SEALED' : ''}
                      </div>
                    </td>
                    <td className="px-3 py-3 font-mono text-slate-600 dark:text-slate-400">{item.evidence_type}</td>
                    <td className="px-3 py-3 font-mono text-slate-600 dark:text-slate-400 max-w-xs truncate">
                      {item.source_url || item.indicator_value || 'Case / System Artifact'}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        <span>{item.sha256.slice(0, 16)}...</span>
                        <CopyTextButton value={item.sha256} label="Hash" />
                      </div>
                      {ver && (
                        <div
                          className={`flex items-center gap-1 mt-1 text-[11px] font-medium ${
                            ver.verified ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {ver.verified ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                          <span>{ver.verified ? 'Integrity Verified' : 'Hash Mismatch'}</span>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {item.acquired_at.slice(0, 19)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => openCustody(item.id)}
                          className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium flex items-center gap-1 whitespace-nowrap"
                        >
                          <History className="w-3 h-3" />
                          <span>Custody</span>
                        </button>
                        {isImage && (
                          <button
                            onClick={() => openPreview(item)}
                            className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium flex items-center gap-1 whitespace-nowrap"
                          >
                            <Eye className="w-3 h-3" />
                            <span>Preview</span>
                          </button>
                        )}
                        <button
                          onClick={() => verifyHash(item.id)}
                          className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium flex items-center gap-1 whitespace-nowrap"
                        >
                          <ShieldCheck className="w-3 h-3" />
                          <span>Verify</span>
                        </button>
                        {canDownload && (
                          <button
                            onClick={() => downloadAuthorizedFile(`/evidence/${item.id}/download`, item.original_filename)}
                            className="px-2.5 py-1.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
                          >
                            <Download className="w-3 h-3" />
                            <span>Download</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
