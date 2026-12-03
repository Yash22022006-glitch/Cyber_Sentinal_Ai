import React, { useEffect, useState } from 'react';
import { ShieldCheck, Download, UserPlus, Plus } from 'lucide-react';
import { apiRequest, downloadAuthorizedFile } from '../lib/api';
import { CopyTextButton, InlineBanner, PageHeader } from './ui/Primitives';
import type { AuthUser, SystemConfigStatusResponse, UiLang } from '../types';

interface GovernanceAuditViewProps {
  user: AuthUser;
  lang: UiLang;
}

export function GovernanceAuditView({ user, lang }: GovernanceAuditViewProps) {
  const [tab, setTab] = useState<'rules' | 'watchlist' | 'users' | 'audit'>('rules');
  const [rules, setRules] = useState<Array<{ id: string; rule_key: string; name: string; assessment_type: string; weight: number; enabled: number; severity: string }>>([]);
  const [sources, setSources] = useState<Array<{ id: string; name: string; source_type: string; enabled: number; trust_description: string }>>([]);
  const [watchlist, setWatchlist] = useState<Array<{ id: string; indicator_type: string; normalized_value: string; status: string; category: string; reason: string; is_synthetic: number }>>([]);
  const [users, setUsers] = useState<Array<{ id: string; username: string; display_name: string; role: string; is_active: number }>>([]);
  const [auditEvents, setAuditEvents] = useState<Array<{ id: string; actor_username: string; computer_name: string; action: string; entity_type: string; timestamp: string; event_hash: string }>>([]);
  const [chainStatus, setChainStatus] = useState<{ valid: boolean; totalEvents: number } | null>(null);
  const [cases, setCases] = useState<Array<{ id: string; crime_number: string }>>([]);
  const [settingsMap, setSettingsMap] = useState<Record<string, unknown>>({});
  const [configStatus, setConfigStatus] = useState<SystemConfigStatusResponse | null>(null);

  // New Watchlist Form
  const [wlType, setWlType] = useState<'domain' | 'url' | 'upi_id' | 'phone' | 'email' | 'crypto_wallet'>('domain');
  const [wlValue, setWlValue] = useState('');
  const [wlStatus, setWlStatus] = useState<'Blacklisted' | 'Whitelisted' | 'Suspected'>('Blacklisted');
  const [wlReason, setWlReason] = useState('');

  // New User Form (Admin)
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'investigator' | 'reviewer' | 'viewer' | 'admin'>('investigator');
  const [msg, setMsg] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  const isAdmin = user.role === 'admin';
  const canViewAudit = user.role === 'admin' || user.role === 'reviewer';

  const loadData = async () => {
    const [rRes, sRes, wRes, cRes, stRes, cfgRes] = await Promise.all([
      apiRequest<{ rules: typeof rules }>('/risk-rules'),
      apiRequest<{ sources: typeof sources }>('/intelligence-sources'),
      apiRequest<{ entries: typeof watchlist }>('/watchlist'),
      apiRequest<{ cases: typeof cases }>('/cases'),
      apiRequest<{ settings: Record<string, unknown> }>('/settings'),
      apiRequest<SystemConfigStatusResponse>('/system/config-status?probe=false'),
    ]);
    setRules(rRes.rules);
    setSources(sRes.sources);
    setWatchlist(wRes.entries);
    setCases(cRes.cases);
    setSettingsMap(stRes.settings);
    setConfigStatus(cfgRes);

    if (isAdmin) {
      const uRes = await apiRequest<{ users: typeof users }>('/users');
      setUsers(uRes.users);
    }
    if (canViewAudit) {
      const aRes = await apiRequest<{ events: typeof auditEvents }>('/audit');
      setAuditEvents(aRes.events);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleToggleRule = async (id: string, enabled: boolean) => {
    await apiRequest(`/risk-rules/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled }) });
    await loadData();
  };

  const handleToggleUserStatus = async (targetUserId: string, isActive: boolean) => {
    setMsg(null);
    try {
      await apiRequest(`/users/${targetUserId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      });
      await loadData();
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Could not update user status.' });
    }
  };

  const handleAddWatchlist = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    await apiRequest('/watchlist', {
      method: 'POST',
      body: JSON.stringify({ indicatorType: wlType, value: wlValue, status: wlStatus, category: 'manual_intelligence', reason: wlReason }),
    });
    setWlValue('');
    setWlReason('');
    setMsg({ tone: 'info', text: 'Watchlist entry recorded.' });
    await loadData();
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await apiRequest('/users', {
        method: 'POST',
        body: JSON.stringify({ username: newUsername, displayName: newDisplayName, password: newPassword, role: newRole }),
      });
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setMsg({ tone: 'info', text: 'Account created successfully.' });
      await loadData();
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to create user.' });
    }
  };

  const verifyChain = async () => {
    const res = await apiRequest<{ valid: boolean; totalEvents: number }>('/audit/verify');
    setChainStatus(res);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={lang === 'ta' ? 'அமைப்பு நிர்வாகம் & தணிக்கைப் பதிவு' : 'System Governance, Rules & Append-Only Audit'}
        subtitle="Versioned scoring rules · Authorised intelligence sources · RBAC user accounts · Tamper-evident hash-chained audit trail"
        actions={
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
            {(['rules', 'watchlist', ...(isAdmin ? ['users'] : []), ...(canViewAudit ? ['audit'] : [])] as Array<typeof tab>).map((tKey) => (
              <button
                key={tKey}
                onClick={() => setTab(tKey)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize whitespace-nowrap ${
                  tab === tKey
                    ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-50 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {tKey === 'rules' ? 'Rules & Sources' : tKey}
              </button>
            ))}
          </div>
        }
      />

      {msg && <InlineBanner tone={msg.tone}>{msg.text}</InlineBanner>}

      {tab === 'rules' && (
        <div className="space-y-6">
          <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Configured Intelligence Sources & Privacy Guardrails</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pb-3 border-b border-slate-200 dark:border-slate-800 text-xs font-mono">
              <div className="p-2.5 rounded-lg bg-[#F6F8FB] dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                Geo Privacy Min Threshold:{' '}
                <span className="font-bold">
                  {configStatus ? configStatus.runtimeSummary.geospatialMinAggregationCount : String(settingsMap.geospatial_min_aggregation_count ?? '—')}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-[#F6F8FB] dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                OCR Languages:{' '}
                <span className="font-bold">
                  {configStatus
                    ? configStatus.runtimeSummary.ocrLanguages.join('+')
                    : Array.isArray(settingsMap.ocr_languages)
                      ? settingsMap.ocr_languages.join('+')
                      : '—'}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-[#F6F8FB] dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                Retention: <span className="font-bold">{settingsMap.evidence_retention_days ? `${String(settingsMap.evidence_retention_days)} days` : '—'}</span>
              </div>
              <div className="p-2.5 rounded-lg bg-[#F6F8FB] dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                External Threat Feeds:{' '}
                <span className="font-bold text-amber-700 dark:text-amber-400">
                  {configStatus?.integrations.find((i) => i.key === 'external_threat_intel')?.runtimeStatus || '—'}
                </span>
              </div>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {sources.map((s) => (
                <div key={s.id} className="py-3 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{s.name}</div>
                    <div className="text-slate-500 mt-0.5">{s.trust_description}</div>
                  </div>
                  <span className={`font-mono font-semibold ${s.enabled ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}`}>
                    {s.enabled ? 'Enabled' : 'Disabled'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-950/60">
                  <th className="px-4 py-3 font-semibold">Rule Key</th>
                  <th className="px-3 py-3 font-semibold">Name</th>
                  <th className="px-3 py-3 font-semibold">Scope</th>
                  <th className="px-3 py-3 font-semibold text-right">Weight</th>
                  <th className="px-3 py-3 font-semibold">Severity</th>
                  <th className="px-4 py-3 font-semibold text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rules.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">{r.rule_key}</td>
                    <td className="px-3 py-2.5 text-slate-900 dark:text-slate-100 font-medium">{r.name}</td>
                    <td className="px-3 py-2.5 text-slate-500">{r.assessment_type}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{r.weight}</td>
                    <td className="px-3 py-2.5">{r.severity}</td>
                    <td className="px-4 py-2.5 text-right">
                      {isAdmin ? (
                        <button
                          onClick={() => handleToggleRule(r.id, !r.enabled)}
                          className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium whitespace-nowrap"
                        >
                          {r.enabled ? 'Enabled' : 'Disabled'}
                        </button>
                      ) : (
                        <span className={r.enabled ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}>
                          {r.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'watchlist' && (
        <div className="space-y-5">
          {(isAdmin || user.role === 'reviewer') && (
            <form
              onSubmit={handleAddWatchlist}
              className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-wrap gap-3 items-end"
            >
              <select
                value={wlType}
                onChange={(e) => setWlType(e.target.value as typeof wlType)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="domain">Domain</option>
                <option value="url">URL</option>
                <option value="upi_id">UPI ID</option>
                <option value="phone">Phone</option>
              </select>
              <input
                required
                placeholder="Normalized value..."
                value={wlValue}
                onChange={(e) => setWlValue(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <select
                value={wlStatus}
                onChange={(e) => setWlStatus(e.target.value as typeof wlStatus)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="Blacklisted">Blacklisted</option>
                <option value="Whitelisted">Whitelisted</option>
                <option value="Suspected">Suspected</option>
              </select>
              <input
                required
                placeholder="Reason / source reference..."
                value={wlReason}
                onChange={(e) => setWlReason(e.target.value)}
                className="flex-1 min-w-48 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Entry</span>
              </button>
            </form>
          )}
          <div className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-950/60">
                  <th className="px-4 py-3 font-semibold">Value</th>
                  <th className="px-3 py-3 font-semibold">Type</th>
                  <th className="px-3 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {watchlist.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {w.normalized_value} {w.is_synthetic ? '(Synthetic)' : ''}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-500">{w.indicator_type}</td>
                    <td className="px-3 py-2.5 font-semibold">{w.status}</td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400">{w.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'users' && isAdmin && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateUser}
            className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-wrap items-end gap-3"
          >
            <input
              required
              placeholder="Username"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <input
              required
              placeholder="Display Name"
              value={newDisplayName}
              onChange={(e) => setNewDisplayName(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <input
              required
              type="password"
              minLength={8}
              placeholder="Password (min 8 chars)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as typeof newRole)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="investigator">Investigator (IO)</option>
              <option value="reviewer">Reviewer</option>
              <option value="viewer">Viewer</option>
              <option value="admin">Administrator</option>
            </select>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Create Account</span>
            </button>
          </form>

          <div className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-950/60">
                  <th className="px-4 py-3 font-semibold">Username</th>
                  <th className="px-3 py-3 font-semibold">Display Name</th>
                  <th className="px-3 py-3 font-semibold">Role</th>
                  <th className="px-3 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100">{u.username}</td>
                    <td className="px-3 py-2.5">{u.display_name}</td>
                    <td className="px-3 py-2.5 font-mono text-slate-600 dark:text-slate-400">{u.role}</td>
                    <td className="px-3 py-2.5">
                      <span className={u.is_active ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-red-600'}>
                        {u.is_active ? 'Active' : 'Disabled'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {u.id !== user.id && (
                        <button
                          onClick={() => handleToggleUserStatus(u.id, !u.is_active)}
                          className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium whitespace-nowrap"
                        >
                          {u.is_active ? 'Disable' : 'Activate'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {cases.length > 0 && (
            <div className="p-5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-600 dark:text-slate-400">
                Admin-Only Anonymised Case Export: Redacts phone numbers, emails, IPs, and account IDs before JSON download.
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {cases.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => downloadAuthorizedFile(`/cases/${c.id}/anonymised-export`, `anonymised_${c.crime_number}.json`)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold whitespace-nowrap"
                  >
                    Export Anonymised {c.crime_number}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'audit' && canViewAudit && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                onClick={verifyChain}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Verify Append-Only Hash Chain</span>
              </button>
              {chainStatus && (
                <span className={`text-xs font-mono font-semibold ${chainStatus.valid ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'}`}>
                  {chainStatus.valid ? `Valid Chain (${chainStatus.totalEvents} events)` : 'Integrity Failure'}
                </span>
              )}
            </div>
            {isAdmin && (
              <button
                onClick={() => downloadAuthorizedFile('/audit/export', 'audit_log.json')}
                className="px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Append-Only Audit Log</span>
              </button>
            )}
          </div>

          <div className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-950/60">
                  <th className="px-4 py-3 font-semibold">Timestamp (UTC)</th>
                  <th className="px-3 py-3 font-semibold">User / Host</th>
                  <th className="px-3 py-3 font-semibold">Action</th>
                  <th className="px-3 py-3 font-semibold">Entity</th>
                  <th className="px-4 py-3 font-semibold">Event SHA-256</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {auditEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {ev.timestamp.slice(0, 19)}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-700 dark:text-slate-300">
                      {ev.actor_username}@{ev.computer_name}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-slate-900 dark:text-slate-100">{ev.action}</td>
                    <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400">{ev.entity_type}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-500">
                        <span>{ev.event_hash.slice(0, 16)}...</span>
                        <CopyTextButton value={ev.event_hash} label="Hash" />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
