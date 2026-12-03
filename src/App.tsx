import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Briefcase,
  FileSpreadsheet,
  Target,
  SearchCheck,
  Network,
  Shield,
  CheckSquare,
  Bell,
  FileText,
  Settings,
  Lock,
  LogOut,
  Sun,
  Moon,
  Languages,
  ShieldCheck,
  Menu,
  X,
  Bot,
  GitBranch,
  ScanSearch,
  Clock,
  Server,
} from 'lucide-react';
import { AuthGate, LockScreenModal } from './components/AuthGate';
import { CampaignTwinView } from './components/CampaignTwinView';
import { CasesCoworkView } from './components/CasesCoworkView';
import { ConfigStatusView } from './components/ConfigStatusView';
import { CopilotView } from './components/CopilotView';
import { EvidenceVaultView } from './components/EvidenceVaultView';
import { GovernanceAuditView } from './components/GovernanceAuditView';
import { HumanReviewQueueView } from './components/HumanReviewQueueView';
import { ImpersonationOcrView } from './components/ImpersonationOcrView';
import { IndicatorsTriageView } from './components/IndicatorsTriageView';
import { IntelligenceGraphView } from './components/IntelligenceGraphView';
import { InvestigationWorkspaceView } from './components/InvestigationWorkspaceView';
import { MonitoringAlertsView } from './components/MonitoringAlertsView';
import { NcrpIngestionView } from './components/NcrpIngestionView';
import { OverviewView } from './components/OverviewView';
import { ReportsNoticesView } from './components/ReportsNoticesView';
import { TimelineAnalyticsView } from './components/TimelineAnalyticsView';
import { apiRequest, setAuthToken } from './lib/api';
import { NAV_LABELS, t } from './lib/i18n';
import type { AuthUser, NavSection, SystemFeaturesHealth, UiLang } from './types';

interface NavGroup {
  labelEn: string;
  labelTa: string;
  items: Array<{ id: NavSection; icon: React.ComponentType<{ className?: string }> }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    labelEn: 'Operations',
    labelTa: 'செயல்பாடுகள்',
    items: [
      { id: 'overview', icon: LayoutDashboard },
      { id: 'cases', icon: Briefcase },
      { id: 'copilot', icon: Bot },
      { id: 'ncrp', icon: FileSpreadsheet },
    ],
  },
  {
    labelEn: 'Digital Intelligence',
    labelTa: 'டிஜிட்டல் நுண்ணறிவு',
    items: [
      { id: 'indicators', icon: Target },
      { id: 'investigation', icon: SearchCheck },
      { id: 'campaigns', icon: GitBranch },
      { id: 'impersonation_ocr', icon: ScanSearch },
      { id: 'graph', icon: Network },
      { id: 'evidence', icon: Shield },
      { id: 'analytics_geo', icon: Clock },
    ],
  },
  {
    labelEn: 'Verification & Governance',
    labelTa: 'சரிபார்ப்பு & நிர்வாகம்',
    items: [
      { id: 'review', icon: CheckSquare },
      { id: 'monitoring', icon: Bell },
      { id: 'reports', icon: FileText },
      { id: 'config_status', icon: Server },
      { id: 'governance', icon: Settings },
    ],
  },
];

export default function App() {
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [locked, setLocked] = useState(false);

  const [section, setSection] = useState<NavSection>('overview');
  const [selectedIndicatorId, setSelectedIndicatorId] = useState<string | null>(null);
  const [lang, setLang] = useState<UiLang>('en');
  const [darkMode, setDarkMode] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [healthFeatures, setHealthFeatures] = useState<SystemFeaturesHealth | null>(null);

  const lastActivityRef = useRef<number>(Date.now());

  useEffect(() => {
    apiRequest<{ needsSetup: boolean }>('/auth/status')
      .then((res) => setNeedsSetup(res.needsSetup))
      .catch(() => setNeedsSetup(false))
      .finally(() => setCheckingAuth(false));
    apiRequest<{ features?: SystemFeaturesHealth }>('/health')
      .then((res) => {
        if (res.features) setHealthFeatures(res.features);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  // Configurable Inactivity Lock synced from validated server configuration
  useEffect(() => {
    if (!user) return;
    const markActivity = () => {
      lastActivityRef.current = Date.now();
    };
    const events = ['mousemove', 'keydown', 'click', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, markActivity, { passive: true }));

    const configuredMinutes = user.inactivityMinutes || healthFeatures?.inactivityLockMinutes;
    if (!configuredMinutes || configuredMinutes <= 0) {
      return () => {
        events.forEach((ev) => window.removeEventListener(ev, markActivity));
      };
    }

    const limitMs = Math.max(1, configuredMinutes) * 60 * 1000;
    const timer = window.setInterval(() => {
      if (!locked && Date.now() - lastActivityRef.current >= limitMs) {
        setLocked(true);
      }
    }, 15000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, markActivity));
      window.clearInterval(timer);
    };
  }, [user, locked, healthFeatures]);

  const handleLogout = async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setLocked(false);
    setMobileNavOpen(false);
  };

  const openIndicatorWorkspace = (id: string) => {
    setSelectedIndicatorId(id);
    setSection('investigation');
    setMobileNavOpen(false);
  };

  const navigateTo = (sec: NavSection) => {
    setSection(sec);
    setMobileNavOpen(false);
  };

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-[#F6F8FB] dark:bg-[#090E17] flex items-center justify-center text-sm text-slate-500">
        Initializing CyberSentinel AI...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthGate
        needsSetup={needsSetup}
        onSetupComplete={() => setNeedsSetup(false)}
        onAuthenticated={(u) => {
          lastActivityRef.current = Date.now();
          setUser(u);
        }}
      />
    );
  }

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800">
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-blue-700 text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-50 font-display truncate">
              CyberSentinel AI
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {user.displayName} · {user.role}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto">
        {NAV_GROUPS.map((group) => (
          <div key={group.labelEn} className="space-y-1">
            <div className="px-3 pb-1 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
              {lang === 'ta' ? group.labelTa : group.labelEn}
            </div>
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => navigateTo(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors text-left whitespace-nowrap ${
                    active
                      ? 'bg-blue-700 text-white shadow-xs'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-slate-400 dark:text-slate-500'}`} />
                  <span className="truncate">{NAV_LABELS[item.id][lang]}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setLang(lang === 'en' ? 'ta' : 'en')}
            className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Languages className="w-3.5 h-3.5" />
            <span>{lang === 'en' ? 'தமிழ்' : 'English'}</span>
          </button>
          <button
            onClick={() => setDarkMode(!darkMode)}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            title={darkMode ? 'Light theme' : 'Dark theme'}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
        <button
          onClick={handleLogout}
          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center gap-1.5 whitespace-nowrap"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>{t('signOut', lang)}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F6F8FB] dark:bg-[#090E17] text-slate-900 dark:text-slate-100 flex">
      {locked && (
        <LockScreenModal
          username={user.username}
          onUnlock={() => {
            lastActivityRef.current = Date.now();
            setLocked(false);
          }}
          onLogout={handleLogout}
        />
      )}

      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="w-72 max-w-[85vw] h-full">{sidebarContent}</div>
          <div
            className="flex-1 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-4 sm:px-6 bg-white dark:bg-[#111827] border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-8 shrink-0 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2 truncate">
              <span className="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">Workspace</span>
              <span aria-hidden="true">/</span>
              <span className="truncate">{NAV_LABELS[section][lang]}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={() => setLocked(true)}
              className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{t('lockScreen', lang)}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-5 sm:p-7 max-w-[1360px] w-full mx-auto">
          {section === 'overview' && <OverviewView user={user} lang={lang} onNavigate={navigateTo} />}
          {section === 'cases' && <CasesCoworkView user={user} lang={lang} onNavigate={navigateTo} />}
          {section === 'copilot' && <CopilotView user={user} lang={lang} onSelectIndicator={openIndicatorWorkspace} />}
          {section === 'ncrp' && <NcrpIngestionView lang={lang} onSelectIndicator={openIndicatorWorkspace} />}
          {section === 'indicators' && (
            <IndicatorsTriageView user={user} lang={lang} onSelectIndicator={openIndicatorWorkspace} />
          )}
          {section === 'investigation' && (
            <InvestigationWorkspaceView
              indicatorId={selectedIndicatorId}
              user={user}
              lang={lang}
              onBack={() => navigateTo('indicators')}
            />
          )}
          {section === 'campaigns' && (
            <CampaignTwinView user={user} lang={lang} onSelectIndicator={openIndicatorWorkspace} />
          )}
          {section === 'impersonation_ocr' && <ImpersonationOcrView user={user} lang={lang} />}
          {section === 'graph' && (
            <IntelligenceGraphView user={user} lang={lang} onSelectIndicator={openIndicatorWorkspace} />
          )}
          {section === 'evidence' && <EvidenceVaultView user={user} lang={lang} />}
          {section === 'analytics_geo' && <TimelineAnalyticsView user={user} lang={lang} />}
          {section === 'review' && <HumanReviewQueueView lang={lang} onSelectIndicator={openIndicatorWorkspace} />}
          {section === 'monitoring' && <MonitoringAlertsView user={user} lang={lang} />}
          {section === 'reports' && <ReportsNoticesView user={user} lang={lang} />}
          {section === 'config_status' && <ConfigStatusView user={user} lang={lang} />}
          {section === 'governance' && <GovernanceAuditView user={user} lang={lang} />}
        </main>
      </div>
    </div>
  );
}
