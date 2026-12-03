import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw, ArrowUpRight, ZoomIn, ZoomOut, RotateCcw, Network, Search, CheckCircle2, XCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { EmptyState, PageHeader } from './ui/Primitives';
import type { AuthUser, UiLang } from '../types';

interface GraphNode {
  id: string;
  indicator_type: string;
  normalized_value: string;
  intel_status: string;
  risk_level: string | null;
  complaint_count: number;
  campaign_count?: number;
}

interface GraphEdge {
  id: string;
  source_indicator_id: string;
  target_indicator_id: string;
  relationship_type: string;
  match_basis: string;
  evidence_reference: string;
  confidence: number;
  observed_at: string;
  explanation: string;
  match_kind?: string;
  source_type?: string;
  human_status?: string;
}

interface FuzzyMatch {
  id: string;
  indicator_id: string;
  source_value: string;
  target_label: string;
  match_type: string;
  confidence: number;
  reason: string;
  observed_at: string;
}

interface IntelligenceGraphViewProps {
  user: AuthUser;
  lang: UiLang;
  onSelectIndicator: (id: string) => void;
}

export function IntelligenceGraphView({ user, lang, onSelectIndicator }: IntelligenceGraphViewProps) {
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [fuzzyMatches, setFuzzyMatches] = useState<FuzzyMatch[]>([]);
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [edgeStatusFilter, setEdgeStatusFilter] = useState<string>('all');
  const [focusEntityId, setFocusEntityId] = useState<string>('');
  const [depth, setDepth] = useState<number>(2);
  const [searchQuery, setSearchQuery] = useState('');
  const [zoom, setZoom] = useState(1);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<GraphEdge | null>(null);

  const canReview = user.role === 'investigator' || user.role === 'reviewer';

  const loadGraph = async () => {
    const qs = new URLSearchParams();
    if (focusEntityId) qs.set('entityId', focusEntityId);
    qs.set('depth', String(depth));
    if (edgeStatusFilter !== 'all') qs.set('humanStatus', edgeStatusFilter);
    const res = await apiRequest<{ nodes: GraphNode[]; edges: GraphEdge[]; fuzzyMatches: FuzzyMatch[] }>(
      `/graph/neighborhood?${qs.toString()}`
    );
    setNodes(res.nodes);
    setEdges(res.edges);
    setFuzzyMatches(res.fuzzyMatches);
  };

  useEffect(() => {
    loadGraph();
  }, [focusEntityId, depth, edgeStatusFilter]);

  const reviewEdge = async (edgeId: string, humanStatus: 'analyst_confirmed' | 'rejected') => {
    await apiRequest(`/graph/relationships/${edgeId}/review`, {
      method: 'POST',
      body: JSON.stringify({ humanStatus }),
    });
    await loadGraph();
    setSelectedEdge((prev) => (prev && prev.id === edgeId ? { ...prev, human_status: humanStatus } : prev));
  };

  const visibleNodes = useMemo(() => {
    let base = nodes.slice(0, 45);
    if (typeFilter !== 'all') base = base.filter((n) => n.indicator_type === typeFilter);
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      base = base.filter((n) => n.normalized_value.toLowerCase().includes(q));
    }
    return base;
  }, [nodes, typeFilter, searchQuery]);

  const positions = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    const w = 880;
    const h = 500;
    const cx = w / 2;
    const cy = h / 2;
    const count = Math.max(1, visibleNodes.length);

    visibleNodes.forEach((n, idx) => {
      const angle = (2 * Math.PI * idx) / count;
      const r = idx % 2 === 0 ? 185 : 110;
      map.set(n.id, { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) });
    });

    const nodeIds = new Set(visibleNodes.map((n) => n.id));
    const activeEdges = edges.filter((e) => nodeIds.has(e.source_indicator_id) && nodeIds.has(e.target_indicator_id));

    for (let iter = 0; iter < 35; iter += 1) {
      for (let i = 0; i < visibleNodes.length; i += 1) {
        for (let j = i + 1; j < visibleNodes.length; j += 1) {
          const p1 = map.get(visibleNodes[i].id)!;
          const p2 = map.get(visibleNodes[j].id)!;
          const dx = p2.x - p1.x || 0.1;
          const dy = p2.y - p1.y || 0.1;
          const distSq = Math.max(400, dx * dx + dy * dy);
          const dist = Math.sqrt(distSq);
          const rep = 4200 / distSq;
          const fx = (dx / dist) * rep;
          const fy = (dy / dist) * rep;
          p1.x -= fx;
          p1.y -= fy;
          p2.x += fx;
          p2.y += fy;
        }
      }
      for (const e of activeEdges) {
        const p1 = map.get(e.source_indicator_id)!;
        const p2 = map.get(e.target_indicator_id)!;
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
        const pull = (dist - 120) * 0.04;
        const fx = (dx / dist) * pull;
        const fy = (dy / dist) * pull;
        p1.x += fx;
        p1.y += fy;
        p2.x -= fx;
        p2.y -= fy;
      }
      for (const n of visibleNodes) {
        const p = map.get(n.id)!;
        p.x = Math.min(w - 70, Math.max(70, p.x + (cx - p.x) * 0.03));
        p.y = Math.min(h - 50, Math.max(50, p.y + (cy - p.y) * 0.03));
      }
    }
    return map;
  }, [visibleNodes, edges]);

  const visibleEdges = useMemo(
    () => edges.filter((e) => positions.has(e.source_indicator_id) && positions.has(e.target_indicator_id)),
    [edges, positions]
  );

  const nodeColor = (n: GraphNode) => {
    if (n.intel_status === 'Blacklisted' || n.risk_level === 'Critical') return '#DC2626';
    if (n.intel_status === 'Previously Reported' || n.risk_level === 'High') return '#D97706';
    if (n.intel_status === 'Whitelisted or Benign') return '#16A34A';
    return '#1D4ED8';
  };

  const viewWidth = 880 / zoom;
  const viewHeight = 500 / zoom;
  const viewX = (880 - viewWidth) / 2;
  const viewY = (500 - viewHeight) / 2;

  return (
    <div className="space-y-6">
      <PageHeader
        title={lang === 'ta' ? 'நுண்ணறிவு தொடர்பு வரைபடம்' : 'Intelligence Relationship Graph'}
        subtitle="Exact complaint/URL links (solid) vs inferred shared infrastructure leads (dashed amber) · Click edges for analyst verification"
        actions={
          <>
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter nodes..."
                className="pl-7 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] w-36"
              />
            </div>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827]"
            >
              <option value="all">All Types</option>
              <option value="domain">Domains</option>
              <option value="url">URLs</option>
              <option value="upi_id">UPI IDs</option>
              <option value="phone">Phones</option>
            </select>
            <select
              value={edgeStatusFilter}
              onChange={(e) => setEdgeStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827]"
            >
              <option value="all">All Edge Reviews</option>
              <option value="pending">Pending Review</option>
              <option value="analyst_confirmed">Analyst Confirmed</option>
              <option value="rejected">Rejected Links</option>
            </select>
            {focusEntityId && (
              <button
                onClick={() => setFocusEntityId('')}
                className="px-2.5 py-1.5 rounded-lg border border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-xs font-medium whitespace-nowrap"
              >
                Clear Neighborhood Focus
              </button>
            )}
            <button
              onClick={loadGraph}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 p-4 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-4">
              <span>Red: Blacklisted / Critical</span>
              <span>Amber: Reported / High</span>
              <span>Cobalt: Active / New</span>
              <span>Green Edge: Confirmed · Dashed: Inferred Lead</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.2, +(z + 0.2).toFixed(1)))}
                aria-label="Zoom in"
                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.7, +(z - 0.2).toFixed(1)))}
                aria-label="Zoom out"
                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                aria-label="Reset zoom"
                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {visibleNodes.length === 0 ? (
            <EmptyState
              icon={Network}
              title="No Graph Nodes Available"
              description="Ingest an NCRP spreadsheet or load synthetic fixtures from Overview to render indicator correlation links."
            />
          ) : (
            <svg
              viewBox={`${viewX} ${viewY} ${viewWidth} ${viewHeight}`}
              className="w-full h-[500px] bg-[#F6F8FB] dark:bg-[#090E17] bg-forensic-grid rounded-xl border border-slate-200 dark:border-slate-800"
            >
              {visibleEdges.map((e) => {
                const p1 = positions.get(e.source_indicator_id)!;
                const p2 = positions.get(e.target_indicator_id)!;
                const isInferred = e.match_kind === 'inferred' || e.relationship_type === 'shared_ip' || e.relationship_type === 'shared_nameserver';
                const isConfirmed = e.human_status === 'analyst_confirmed';
                const highlighted =
                  selectedEdge?.id === e.id ||
                  hoveredNodeId === e.source_indicator_id ||
                  hoveredNodeId === e.target_indicator_id ||
                  selectedNode?.id === e.source_indicator_id ||
                  selectedNode?.id === e.target_indicator_id;
                return (
                  <g
                    key={e.id}
                    onClick={() => {
                      setSelectedEdge(e);
                      setSelectedNode(null);
                    }}
                    className="cursor-pointer"
                  >
                    <line
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke={highlighted ? '#2563EB' : isConfirmed ? '#16A34A' : isInferred ? '#D97706' : '#64748B'}
                      strokeWidth={highlighted ? 2.5 : isConfirmed ? 2 : 1.5}
                      strokeDasharray={isInferred ? '6 4' : undefined}
                      opacity={hoveredNodeId && !highlighted ? 0.25 : 0.85}
                    />
                  </g>
                );
              })}

              {visibleNodes.map((n) => {
                const pos = positions.get(n.id)!;
                const isSel = selectedNode?.id === n.id;
                const isHov = hoveredNodeId === n.id;
                return (
                  <g
                    key={n.id}
                    onMouseEnter={() => setHoveredNodeId(n.id)}
                    onMouseLeave={() => setHoveredNodeId(null)}
                    onClick={() => {
                      setSelectedNode(n);
                      setSelectedEdge(null);
                    }}
                    className="cursor-pointer"
                  >
                    {isSel && (
                      <circle cx={pos.x} cy={pos.y} r={18} fill="none" stroke="#2563EB" strokeWidth={1.5} opacity={0.6} />
                    )}
                    <circle
                      cx={pos.x}
                      cy={pos.y}
                      r={isSel || isHov ? 12 : 9}
                      fill={nodeColor(n)}
                      stroke="#FFFFFF"
                      strokeWidth={2}
                    />
                    <text
                      x={pos.x}
                      y={pos.y + 22}
                      textAnchor="middle"
                      className="fill-slate-700 dark:fill-slate-200 text-[9.5px] font-mono select-none"
                    >
                      {n.normalized_value.slice(0, 24)}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>

        <div className="lg:col-span-4 space-y-5">
          <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Relationship / Node Inspector</h3>
            {selectedNode ? (
              <div className="space-y-2.5 text-xs">
                <div className="font-mono font-bold text-sm text-slate-900 dark:text-slate-50 break-all">
                  {selectedNode.normalized_value}
                </div>
                <div className="text-slate-500">
                  Type: {selectedNode.indicator_type} · Status: {selectedNode.intel_status}
                </div>
                <div className="text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                  Complaints: {selectedNode.complaint_count} · Campaigns: {selectedNode.campaign_count ?? 0} · Risk: {selectedNode.risk_level || 'Unassessed'}
                </div>
                <div className="flex flex-col gap-2 pt-1">
                  <button
                    onClick={() => onSelectIndicator(selectedNode.id)}
                    className="w-full px-3 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <span>Open Investigation Dossier</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => {
                      setFocusEntityId(selectedNode.id);
                      setDepth(2);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                  >
                    Focus 2-Hop Neighborhood
                  </button>
                </div>
              </div>
            ) : selectedEdge ? (
              <div className="space-y-2.5 text-xs">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Relationship: {selectedEdge.relationship_type}
                </div>
                <div className="text-slate-600 dark:text-slate-300 leading-relaxed">{selectedEdge.explanation}</div>
                <div className="font-mono text-[11px] text-slate-500 space-y-0.5">
                  <div>Match Kind: {selectedEdge.match_kind || 'deterministic'} · Source: {selectedEdge.source_type || 'engine'}</div>
                  <div>Basis: {selectedEdge.match_basis} · Ref: {selectedEdge.evidence_reference}</div>
                  <div>Confidence: {Math.round(selectedEdge.confidence * 100)}% · Review: {selectedEdge.human_status || 'pending'}</div>
                </div>
                {canReview && (
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      onClick={() => reviewEdge(selectedEdge.id, 'analyst_confirmed')}
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 font-semibold flex items-center justify-center gap-1 whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Confirm Link</span>
                    </button>
                    <button
                      onClick={() => reviewEdge(selectedEdge.id, 'rejected')}
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-400 font-semibold flex items-center justify-center gap-1 whitespace-nowrap"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject Link</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500 leading-relaxed">
                Hover or click any node or edge on the canvas to inspect provenance, focus neighborhoods, or verify inferred links.
              </p>
            )}
          </div>

          <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Fuzzy Look-Alike Leads ({fuzzyMatches.length})
            </h3>
            {fuzzyMatches.length === 0 ? (
              <p className="text-xs text-slate-500">No look-alike domain candidates detected.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl text-xs">
                {fuzzyMatches.map((f) => (
                  <div key={f.id} className="p-3 space-y-1">
                    <div className="font-mono font-semibold text-amber-800 dark:text-amber-300 break-all">
                      {f.source_value} ≈ {f.target_label}
                    </div>
                    <div className="text-slate-600 dark:text-slate-400 leading-relaxed">{f.reason}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
