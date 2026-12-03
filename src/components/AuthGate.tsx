import React, { useState } from 'react';
import { Lock, ShieldCheck, KeyRound, Eye, EyeOff, ArrowRight } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import { InlineBanner } from './ui/Primitives';
import type { AuthUser } from '../types';

interface AuthGateProps {
  needsSetup: boolean;
  onAuthenticated: (user: AuthUser) => void;
  onSetupComplete: () => void;
}

export function AuthGate({ needsSetup, onAuthenticated, onSetupComplete }: AuthGateProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);

  // First-run claim fields (no hardcoded credentials)
  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminDisplayName, setAdminDisplayName] = useState('System Administrator');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPass, setShowAdminPass] = useState(false);
  const [createIo, setCreateIo] = useState(true);
  const [ioUsername, setIoUsername] = useState('officer1');
  const [ioDisplayName, setIoDisplayName] = useState('Investigating Officer');
  const [ioPassword, setIoPassword] = useState('');
  const [showIoPass, setShowIoPass] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (adminPassword.length < 8) {
      setError('Administrator password must be at least 8 characters.');
      return;
    }
    if (createIo && ioPassword.length < 8) {
      setError('Investigating Officer password must be at least 8 characters.');
      return;
    }
    setSubmitting(true);
    try {
      const payload: Record<string, string> = {
        adminUsername,
        adminDisplayName,
        adminPassword,
      };
      if (createIo) {
        payload.ioUsername = ioUsername;
        payload.ioDisplayName = ioDisplayName;
        payload.ioPassword = ioPassword;
      }
      const res = await apiRequest<{ token: string; user: AuthUser }>('/auth/setup', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      onSetupComplete();
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Initial setup failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F8FB] dark:bg-[#090E17] grid grid-cols-1 lg:grid-cols-12 items-stretch">
      {/* Left Forensic Architectural Column */}
      <div className="lg:col-span-5 bg-[#0D1526] text-slate-100 p-8 sm:p-12 flex flex-col justify-between relative overflow-hidden border-b lg:border-b-0 lg:border-r border-slate-800 bg-forensic-grid">
        <div className="space-y-8 relative z-10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/40 text-blue-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="text-lg font-bold tracking-tight font-display text-white">CyberSentinel AI</div>
              <div className="text-xs text-slate-400">Digital Intelligence & Investigation Desk</div>
            </div>
          </div>

          <div className="space-y-4 max-w-md pt-4">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white font-display leading-snug">
              Evidence-backed cyber patrolling and bilingual case intelligence.
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Convert raw NCRP complaint spreadsheets and case evidence folders into traceable indicators, domain/payment risk dossiers, and verified statutory notices inside an isolated local workspace.
            </p>
          </div>

          <div className="space-y-4 pt-6 border-t border-slate-800/90 max-w-md">
            <div className="text-xs font-medium text-slate-400">Operational Pipeline</div>
            <div className="space-y-3 text-xs">
              <div className="flex items-start gap-3">
                <span className="font-mono text-blue-400 font-semibold shrink-0">01.</span>
                <div>
                  <div className="font-semibold text-slate-100">Read-Only SHA-256 Intake</div>
                  <div className="text-slate-400 mt-0.5">Hash raw NCRP spreadsheets, CDR, IPDR, CAF, and bank files before parsing.</div>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <span className="font-mono text-blue-400 font-semibold shrink-0">02.</span>
                <div>
                  <div className="font-semibold text-slate-100">Local Correlation & Grounded Chat</div>
                  <div className="text-slate-400 mt-0.5">Query case records in Tamil or English with exact file and row citations.</div>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <span className="font-mono text-blue-400 font-semibold shrink-0">03.</span>
                <div>
                  <div className="font-semibold text-slate-100">Human-Verified Enforcement Outputs</div>
                  <div className="text-slate-400 mt-0.5">Authorised officers review every risk flag prior to Section 79(3)(b) notice generation.</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Minimal Geometric Integrity Vector */}
        <div className="pt-8 mt-8 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400 relative z-10">
          <span>Local SQLite WAL · Hash-Chained Audit</span>
          <span className="font-mono">Tamil / English</span>
        </div>
      </div>

      {/* Right Authentication Form Column */}
      <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-7 sm:p-9 shadow-sm">
          <div className="space-y-1.5 mb-6">
            <h2 className="text-xl font-bold text-slate-900 dark:text-slate-50 font-display">
              {needsSetup ? 'Initialize Local Workspace Accounts' : 'Sign In to Investigation Workspace'}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              {needsSetup
                ? 'First-run setup: configure local Administrator and Investigating Officer credentials. Passwords are salted and hashed locally.'
                : 'Enter your local officer or administrator credentials to unlock the workspace.'}
            </p>
          </div>

          {error && (
            <div className="mb-5">
              <InlineBanner tone="error">{error}</InlineBanner>
            </div>
          )}

          {needsSetup ? (
            <form onSubmit={handleSetup} className="space-y-5">
              <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">Administrator Account</h3>
                  <span className="text-[11px] text-slate-500">Governance, Audit & Anonymised Exports</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Username</label>
                    <input
                      type="text"
                      required
                      value={adminUsername}
                      onChange={(e) => setAdminUsername(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Display Name</label>
                    <input
                      type="text"
                      required
                      value={adminDisplayName}
                      onChange={(e) => setAdminDisplayName(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Admin Password (min 8 characters)</label>
                  <div className="relative">
                    <input
                      type={showAdminPass ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="Choose a strong local password"
                      className="w-full pl-3 pr-10 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowAdminPass(!showAdminPass)}
                      aria-label={showAdminPass ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      {showAdminPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <label className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createIo}
                    onChange={(e) => setCreateIo(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700"
                  />
                  <span>Create Investigating Officer (IO) account & sign in as IO</span>
                </label>
                {createIo && (
                  <div className="space-y-3 pl-0.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">IO Username</label>
                        <input
                          type="text"
                          required={createIo}
                          value={ioUsername}
                          onChange={(e) => setIoUsername(e.target.value)}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">IO Display Name</label>
                        <input
                          type="text"
                          required={createIo}
                          value={ioDisplayName}
                          onChange={(e) => setIoDisplayName(e.target.value)}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">IO Password (min 8 characters)</label>
                      <div className="relative">
                        <input
                          type={showIoPass ? 'text' : 'password'}
                          required={createIo}
                          minLength={8}
                          value={ioPassword}
                          onChange={(e) => setIoPassword(e.target.value)}
                          placeholder="Choose Investigating Officer password"
                          className="w-full pl-3 pr-10 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => setShowIoPass(!showIoPass)}
                          aria-label={showIoPass ? 'Hide password' : 'Show password'}
                          className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                        >
                          {showIoPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold transition-colors disabled:opacity-50 flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <span>{submitting ? 'Initializing Workspace...' : 'Initialize Local Accounts & Enter'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Username</label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter username"
                  className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Password</label>
                <div className="relative">
                  <input
                    type={showPass ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full pl-3 pr-10 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold transition-colors disabled:opacity-50 flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <KeyRound className="w-4 h-4" />
                <span>{submitting ? 'Verifying Credentials...' : 'Sign In to Investigation Workspace'}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

interface LockScreenModalProps {
  username: string;
  onUnlock: () => void;
  onLogout: () => void;
}

export function LockScreenModal({ username, onUnlock, onLogout }: LockScreenModalProps) {
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiRequest('/auth/unlock', {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      setPassword('');
      onUnlock();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unlock failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-6">
      <div className="w-full max-w-sm bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-lg">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-600/15 border border-amber-600/30 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Lock className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 font-display">Workspace Locked</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Active session: {username}</p>
          </div>
        </div>
        {error && <InlineBanner tone="error">{error}</InlineBanner>}
        <form onSubmit={handleUnlock} className="space-y-3">
          <div className="relative">
            <input
              type={showPass ? 'text' : 'password'}
              required
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password to unlock"
              className="w-full pl-3 pr-10 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={() => setShowPass(!showPass)}
              aria-label={showPass ? 'Hide password' : 'Show password'}
              className="absolute right-3 top-3 text-slate-400 hover:text-slate-600"
            >
              {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={busy}
              className="flex-1 py-2 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold whitespace-nowrap"
            >
              {busy ? 'Unlocking...' : 'Unlock'}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="py-2 px-4 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-sm font-medium whitespace-nowrap"
            >
              Sign Out
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
