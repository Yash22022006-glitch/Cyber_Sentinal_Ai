import React, { useState } from 'react';
import { Check, Copy, AlertCircle, CheckCircle2, AlertTriangle } from 'lucide-react';

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
      <div className="space-y-1 min-w-0">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50 font-display">
          {title}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-3xl">
          {subtitle}
        </p>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>}
    </div>
  );
}

export function CopyTextButton({
  value,
  label = 'Copy',
  className = '',
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard API may be blocked in restricted frames
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={`Copy ${value}`}
      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 transition-colors whitespace-nowrap shrink-0 ${className}`}
    >
      {copied ? <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" /> : <Copy className="w-3 h-3" />}
      <span>{copied ? 'Copied' : label}</span>
    </button>
  );
}

export function InlineBanner({
  tone,
  children,
}: {
  tone: 'error' | 'warning' | 'success' | 'info';
  children: React.ReactNode;
}) {
  const styles: Record<typeof tone, string> = {
    error: 'bg-red-50/90 dark:bg-red-950/35 border-red-200 dark:border-red-900/70 text-red-800 dark:text-red-200',
    warning: 'bg-amber-50/90 dark:bg-amber-950/35 border-amber-200 dark:border-amber-900/70 text-amber-900 dark:text-amber-200',
    success: 'bg-emerald-50/90 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-900/70 text-emerald-800 dark:text-emerald-200',
    info: 'bg-blue-50/90 dark:bg-blue-950/35 border-blue-200 dark:border-blue-900/70 text-blue-900 dark:text-blue-200',
  };

  const Icon =
    tone === 'error'
      ? AlertCircle
      : tone === 'warning'
        ? AlertTriangle
        : tone === 'success'
          ? CheckCircle2
          : AlertCircle;

  return (
    <div className={`px-4 py-3 rounded-xl border text-xs sm:text-sm flex items-start gap-2.5 ${styles[tone]}`}>
      <Icon className="w-4 h-4 mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1 leading-relaxed">{children}</div>
    </div>
  );
}

export function RiskBar({
  score,
  level,
}: {
  score: number | null;
  level?: string | null;
}) {
  if (score === null) {
    return <span className="text-xs text-slate-400 dark:text-slate-500">Not assessed</span>;
  }

  const barColor =
    score >= 75
      ? 'bg-red-600 dark:bg-red-500'
      : score >= 50
        ? 'bg-amber-600 dark:bg-amber-500'
        : score >= 25
          ? 'bg-blue-600 dark:bg-blue-500'
          : 'bg-emerald-600 dark:bg-emerald-500';

  const textColor =
    score >= 75
      ? 'text-red-700 dark:text-red-400'
      : score >= 50
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-slate-700 dark:text-slate-300';

  return (
    <div className="inline-flex items-center gap-2 justify-end">
      <div className="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden shrink-0">
        <div className={`h-full ${barColor}`} style={{ width: `${Math.min(100, Math.max(4, score))}%` }} />
      </div>
      <span className={`font-mono tabular-nums text-xs font-semibold whitespace-nowrap ${textColor}`}>
        {score}%{level ? ` · ${level}` : ''}
      </span>
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="py-12 px-6 text-center flex flex-col items-center justify-center space-y-3">
      <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 dark:text-slate-400">
        <Icon className="w-5 h-5" />
      </div>
      <div className="space-y-1 max-w-md">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{description}</p>
      </div>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}

export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="divide-y divide-slate-100 dark:divide-slate-800">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="px-4 py-3.5 flex items-center justify-between gap-4">
          <div className="h-3.5 w-48 rounded bg-slate-200/80 dark:bg-slate-800" />
          <div className="h-3.5 w-24 rounded bg-slate-200/60 dark:bg-slate-800/70" />
          <div className="h-3.5 w-20 rounded bg-slate-200/60 dark:bg-slate-800/70" />
        </div>
      ))}
    </div>
  );
}
