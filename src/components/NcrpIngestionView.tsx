import React, { useEffect, useState } from 'react';
import { Upload, FileSpreadsheet, Search, ArrowUpRight, FileSearch } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { CopyTextButton, EmptyState, InlineBanner, PageHeader, SkeletonRows } from './ui/Primitives';
import type { UiLang } from '../types';

interface PreviewData {
  filename: string;
  fileSha256: string;
  totalRows: number;
  columns: string[];
  sampleRows: Array<Record<string, string>>;
  suggestedMapping: {
    complaintId?: string;
    complaintDate?: string;
    crimeAdditionalInfo?: string;
    suspectDetails?: string;
    locationDistrict?: string;
  };
}

interface ComplaintRow {
  id: string;
  complaint_id_external: string;
  complaint_date: string | null;
  crime_additional_information: string;
  suspect_details: string | null;
  source_row_number: number;
  indicator_count: number;
  is_synthetic: number;
  created_at: string;
}

interface NcrpIngestionViewProps {
  lang: UiLang;
  onSelectIndicator: (indicatorId: string) => void;
}

export function NcrpIngestionView({ lang, onSelectIndicator }: NcrpIngestionViewProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [mapping, setMapping] = useState({
    complaintId: '',
    complaintDate: '',
    crimeAdditionalInfo: '',
    suspectDetails: '',
    locationDistrict: '',
  });
  const [importResult, setImportResult] = useState<{
    filename: string;
    fileSha256: string;
    totalRows: number;
    successfulRows: number;
    failedRows: number;
    indicatorsExtracted: number;
    errors: Array<{ rowNumber: number; reason: string }>;
  } | null>(null);

  const [complaints, setComplaints] = useState<ComplaintRow[]>([]);
  const [loadingComplaints, setLoadingComplaints] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedComplaint, setSelectedComplaint] = useState<{
    complaint: ComplaintRow;
    indicators: Array<{ id: string; indicator_type: string; normalized_value: string; source_field: string; source_excerpt: string }>;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadComplaints = async (q = '') => {
    setLoadingComplaints(true);
    try {
      const res = await apiRequest<{ complaints: ComplaintRow[] }>(`/complaints?q=${encodeURIComponent(q)}`);
      setComplaints(res.complaints);
    } finally {
      setLoadingComplaints(false);
    }
  };

  useEffect(() => {
    loadComplaints();
  }, []);

  const previewFile = async (file: File) => {
    setError(null);
    setImportResult(null);
    setSelectedFile(file);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiRequest<{ preview: PreviewData }>('/imports/preview', { method: 'POST', body: fd });
      setPreview(res.preview);
      setMapping({
        complaintId: res.preview.suggestedMapping.complaintId || res.preview.columns[0] || '',
        complaintDate: res.preview.suggestedMapping.complaintDate || '',
        crimeAdditionalInfo: res.preview.suggestedMapping.crimeAdditionalInfo || res.preview.columns[1] || '',
        suspectDetails: res.preview.suggestedMapping.suspectDetails || '',
        locationDistrict: res.preview.suggestedMapping.locationDistrict || '',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleProcessImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) return;
    setError(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      fd.append('mapping', JSON.stringify(mapping));
      const res = await apiRequest<{ result: NonNullable<typeof importResult> }>('/imports/process', {
        method: 'POST',
        body: fd,
      });
      setImportResult(res.result);
      setPreview(null);
      setSelectedFile(null);
      await loadComplaints(search);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  };

  const openComplaintDetail = async (id: string) => {
    const res = await apiRequest<NonNullable<typeof selectedComplaint>>(`/complaints/${id}`);
    setSelectedComplaint(res);
  };

  const currentStep = importResult ? 3 : preview ? 2 : 1;

  return (
    <div className="space-y-6">
      <PageHeader
        title={lang === 'ta' ? 'NCRP புகார் பதிவேற்றம் & பிரித்தெடுத்தல்' : 'NCRP Complaint Ingestion & Traceability'}
        subtitle="CSV/XLSX upload · Interactive column mapping · Row-level error isolation · Deterministic indicator extraction"
      />

      {error && <InlineBanner tone="error">{error}</InlineBanner>}

      {/* Guided Stepper & Upload Panel */}
      <div className="p-5 sm:p-6 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-5">
        <div className="grid grid-cols-3 gap-4 pb-4 border-b border-slate-200 dark:border-slate-800 text-xs">
          {[
            { num: '01.', label: 'Upload CSV / XLSX', active: currentStep >= 1 },
            { num: '02.', label: 'Map Columns & Preview', active: currentStep >= 2 },
            { num: '03.', label: 'Verify Extraction', active: currentStep >= 3 },
          ].map((step) => (
            <div
              key={step.num}
              className={`flex items-center gap-2 ${
                step.active ? 'text-blue-700 dark:text-blue-400 font-semibold' : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              <span className="font-mono">{step.num}</span>
              <span className="truncate">{step.label}</span>
            </div>
          ))}
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const f = e.dataTransfer.files?.[0];
            if (f) previewFile(f);
          }}
          className={`p-5 rounded-xl border border-dashed transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
            dragActive
              ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
              : 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/40'
          }`}
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900 text-blue-700 dark:text-blue-400 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Upload NCRP Spreadsheet (CSV / XLSX / XLS)
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Drag and drop or select a spreadsheet. File SHA-256 and raw rows are preserved with full indicator provenance.
              </div>
            </div>
          </div>
          <label className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0">
            <Upload className="w-3.5 h-3.5" />
            <span>{busy ? 'Reading File...' : 'Select CSV / XLSX File'}</span>
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) previewFile(f);
              }}
            />
          </label>
        </div>

        {preview && (
          <form onSubmit={handleProcessImport} className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 font-mono">
              <span>File: {preview.filename} · Total Rows: {preview.totalRows}</span>
              <span className="flex items-center gap-1.5">
                SHA-256: {preview.fileSha256.slice(0, 16)}...
                <CopyTextButton value={preview.fileSha256} label="Hash" />
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
              {[
                { key: 'complaintId', label: 'Complaint ID Column *', req: true },
                { key: 'crimeAdditionalInfo', label: 'Crime Additional Information *', req: true },
                { key: 'complaintDate', label: 'Complaint Date (Optional)', req: false },
                { key: 'suspectDetails', label: 'Suspect Details (Optional)', req: false },
                { key: 'locationDistrict', label: 'District / Location (Optional)', req: false },
              ].map((field) => (
                <div key={field.key}>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">{field.label}</label>
                  <select
                    required={field.req}
                    value={mapping[field.key as keyof typeof mapping]}
                    onChange={(e) => setMapping({ ...mapping, [field.key]: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {!field.req && <option value="">(None)</option>}
                    {preview.columns.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            {preview.sampleRows.length > 0 && (
              <div className="overflow-x-auto max-h-52 border border-slate-200 dark:border-slate-800 rounded-xl">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      {preview.columns.map((c) => (
                        <th key={c} className="px-3 py-2 font-semibold text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {preview.sampleRows.slice(0, 5).map((r, i) => (
                      <tr key={i}>
                        {preview.columns.map((c) => (
                          <td key={c} className="px-3 py-2 text-slate-700 dark:text-slate-300 max-w-xs truncate">
                            {r[c]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold whitespace-nowrap"
              >
                {busy ? 'Ingesting & Extracting...' : 'Confirm Mapping & Ingest Complaints'}
              </button>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium whitespace-nowrap"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {importResult && (
          <InlineBanner tone="success">
            <div className="space-y-1.5 text-xs">
              <div className="font-semibold">
                Ingested {importResult.successfulRows} of {importResult.totalRows} rows from {importResult.filename} · Extracted{' '}
                {importResult.indicatorsExtracted} unique digital indicators
              </div>
              {importResult.errors.length > 0 && (
                <div className="text-amber-800 dark:text-amber-300">
                  Row-level validation errors ({importResult.errors.length} skipped cleanly without discarding valid rows):
                  <ul className="list-disc ml-5 mt-1 space-y-0.5">
                    {importResult.errors.slice(0, 10).map((e, i) => (
                      <li key={i}>Row {e.rowNumber}: {e.reason}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </InlineBanner>
        )}
      </div>

      {/* Complaint List & Provenance Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Ingested Complaints ({complaints.length})
            </h3>
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search ID or narrative..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  loadComplaints(e.target.value);
                }}
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
            {loadingComplaints ? (
              <SkeletonRows rows={5} />
            ) : (
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-950/60">
                    <th className="px-4 py-2.5">Complaint ID</th>
                    <th className="px-3 py-2.5">Date</th>
                    <th className="px-3 py-2.5">Narrative Excerpt</th>
                    <th className="px-4 py-2.5 text-right">Indicators</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {complaints.length === 0 ? (
                    <tr>
                      <td colSpan={4}>
                        <EmptyState
                          icon={FileSearch}
                          title="No Complaints Ingested"
                          description="Upload an NCRP spreadsheet above or load synthetic fixtures from Overview."
                        />
                      </td>
                    </tr>
                  ) : (
                    complaints.map((c) => {
                      const active = selectedComplaint?.complaint.id === c.id;
                      return (
                        <tr
                          key={c.id}
                          onClick={() => openComplaintDetail(c.id)}
                          className={`cursor-pointer transition-colors ${
                            active
                              ? 'bg-blue-50/80 dark:bg-blue-950/30'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <td className="px-4 py-2.5 font-mono font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap">
                            {c.complaint_id_external}
                            {c.is_synthetic === 1 && <span className="ml-1.5 text-[11px] font-sans text-amber-600">(Synthetic)</span>}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {c.complaint_date || 'N/A'}
                          </td>
                          <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300 max-w-sm truncate">
                            {c.crime_additional_information}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                            {c.indicator_count}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Complaint Provenance & Indicators</h3>
          {!selectedComplaint ? (
            <EmptyState
              icon={FileSpreadsheet}
              title="Select a Complaint Row"
              description="Click any ingested complaint row to inspect original source text and jump directly to extracted digital indicators."
            />
          ) : (
            <div className="space-y-4">
              <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100">
                  {selectedComplaint.complaint.complaint_id_external}
                </div>
                <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                  Source Row {selectedComplaint.complaint.source_row_number} · Date: {selectedComplaint.complaint.complaint_date || 'N/A'}
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-[#F6F8FB] dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                {selectedComplaint.complaint.crime_additional_information}
              </div>
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Extracted Indicators ({selectedComplaint.indicators.length})
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {selectedComplaint.indicators.map((ind) => (
                    <div key={ind.id} className="p-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {ind.normalized_value}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {ind.indicator_type} · Source field: {ind.source_field}
                        </div>
                      </div>
                      <button
                        onClick={() => onSelectIndicator(ind.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <span>Dossier</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
