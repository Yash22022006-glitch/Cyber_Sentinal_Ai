import type { NavSection, UiLang } from '../types';

interface NavLabels {
  en: string;
  ta: string;
}

export const NAV_LABELS: Record<NavSection, NavLabels> = {
  overview: { en: 'Overview', ta: 'மேற்பார்வை' },
  cases: { en: 'Cases & CoWork Chat', ta: 'வழக்குகள் & AI உரையாடல்' },
  copilot: { en: 'AI Investigation Copilot', ta: 'AI விசாரணைத் துணைவர்' },
  ncrp: { en: 'NCRP Ingestion', ta: 'NCRP புகார் பதிவேற்றம்' },
  indicators: { en: 'Indicators', ta: 'டிஜிட்டல் குறிகாட்டிகள்' },
  investigation: { en: 'Investigation Workspace', ta: 'விசாரணைப் பணியிடம்' },
  campaigns: { en: 'Campaign Digital Twin', ta: 'மோசடிப் பிரசார இரட்டை' },
  impersonation_ocr: { en: 'Impersonation & OCR', ta: 'ஆள்மாறாட்டம் & தமிழ் OCR' },
  graph: { en: 'Intelligence Graph', ta: 'தொடர்பு வரைபடம்' },
  evidence: { en: 'Evidence Vault & Custody', ta: 'ஆதாரப் பெட்டகம்' },
  analytics_geo: { en: 'Timeline, Trends & Geo', ta: 'காலவரிசை, போக்கு & வரைபடம்' },
  review: { en: 'Human Review', ta: 'மனித சரிபார்ப்பு' },
  monitoring: { en: 'Monitoring & Alerts', ta: 'கண்காணிப்பு & எச்சரிக்கை' },
  reports: { en: 'Reports & Notices', ta: 'அறிக்கைகள் & 79(3)(b)' },
  config_status: { en: 'Configuration Status', ta: 'அமைப்பு நிலை' },
  governance: { en: 'Governance & Audit', ta: 'நிர்வாகம் & தணிக்கை' },
};

export const UI_TEXT: Record<string, Record<UiLang, string>> = {
  lockScreen: { en: 'Lock Screen', ta: 'திரையைப் பூட்டு' },
  signOut: { en: 'Sign Out', ta: 'வெளியேறு' },
  loadSyntheticDemo: { en: 'Load Synthetic Demo Data', ta: 'மாதிரி தரவை ஏற்று' },
  investigateNow: { en: 'Investigate', ta: 'விசாரிக்கவும்' },
  exportCsv: { en: 'Export CSV', ta: 'CSV பதிவிறக்கம்' },
  exportXlsx: { en: 'Export XLSX', ta: 'XLSX பதிவிறக்கம்' },
  newCase: { en: 'Create Case', ta: 'புதிய வழக்கு' },
  uploadFolder: { en: 'Scan Files into Case', ta: 'கோப்புகளை ஸ்கேன் செய்' },
  confirmParse: { en: 'Confirm & Parse Selected', ta: 'உறுதிசெய்து Parse செய்' },
  sendQuery: { en: 'Send Query', ta: 'கேள்வி அனுப்பு' },
  advisoryBanner: {
    en: 'AI outputs are advisory recommendations only. Authorised human verification is mandatory before any action.',
    ta: 'AI வெளியீடுகள் ஆலோசனை மட்டுமே. இறுதி முடிவுகளுக்கு அதிகாரப்பூர்வ மனித சரிபார்ப்பு அவசியம்.',
  },
};

export function t(key: string, lang: UiLang): string {
  return UI_TEXT[key]?.[lang] || UI_TEXT[key]?.en || key;
}
