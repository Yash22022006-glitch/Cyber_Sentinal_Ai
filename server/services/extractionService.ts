export interface ExtractedIndicatorCandidate {
  indicatorType:
    | 'url'
    | 'domain'
    | 'upi_id'
    | 'email'
    | 'phone'
    | 'telegram'
    | 'whatsapp'
    | 'instagram'
    | 'facebook'
    | 'crypto_wallet'
    | 'payment_ref';
  originalValue: string;
  normalizedValue: string;
  canonicalValue: string | null;
  sourceField: string;
  sourceExcerpt: string;
  startOffset: number;
  endOffset: number;
  extractionMethod: 'deterministic_regex';
  confidence: number;
  validationStatus: 'valid' | 'needs_review';
}

const KNOWN_UPI_HANDLES = new Set([
  'okaxis',
  'okhdfcbank',
  'okicici',
  'oksbi',
  'ybl',
  'ibl',
  'axl',
  'paytm',
  'ptyes',
  'ptaxis',
  'pthdfc',
  'ptsbi',
  'upi',
  'apl',
  'axisbank',
  'sbi',
  'hdfcbank',
  'icici',
  'kotak',
  'indus',
  'federal',
  'fbl',
  'barodampay',
  'aubank',
  'jupiteraxis',
  'slice',
  'naviaxis',
  'pingpay',
  'ikwik',
  'airtel',
  'jio',
  'postbank',
]);

const EMAIL_COMMON_DOMAINS = new Set([
  'gmail.com',
  'yahoo.com',
  'yahoo.co.in',
  'outlook.com',
  'hotmail.com',
  'icloud.com',
  'proton.me',
  'protonmail.com',
  'rediffmail.com',
  'gov.in',
  'nic.in',
]);

function excerptAround(text: string, start: number, end: number): string {
  const from = Math.max(0, start - 35);
  const to = Math.min(text.length, end + 35);
  return text.slice(from, to).replace(/\s+/g, ' ').trim();
}

export function normalizeDomain(host: string): string {
  return host.trim().toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
}

export function extractIndicatorsFromText(text: string, sourceField: string): ExtractedIndicatorCandidate[] {
  if (!text || typeof text !== 'string') return [];
  const results: ExtractedIndicatorCandidate[] = [];
  const seen = new Set<string>();

  const addCandidate = (c: ExtractedIndicatorCandidate) => {
    const key = `${c.indicatorType}:${c.normalizedValue}:${c.sourceField}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push(c);
  };

  // 1. URLs
  const urlRegex = /https?:\/\/[^\s"'<>()[\]{}]+/gi;
  let m: RegExpExecArray | null;
  while ((m = urlRegex.exec(text)) !== null) {
    const raw = m[0].replace(/[.,;!?]+$/, '');
    try {
      const parsed = new URL(raw);
      const normUrl = parsed.toString();
      const host = normalizeDomain(parsed.hostname);
      const lower = raw.toLowerCase();

      if (host === 't.me' || host === 'telegram.me') {
        const pathPart = parsed.pathname.replace(/^\/+/, '').split('/')[0];
        if (pathPart) {
          addCandidate({
            indicatorType: 'telegram',
            originalValue: raw,
            normalizedValue: `@${pathPart.toLowerCase()}`,
            canonicalValue: `https://t.me/${pathPart.toLowerCase()}`,
            sourceField,
            sourceExcerpt: excerptAround(text, m.index, m.index + raw.length),
            startOffset: m.index,
            endOffset: m.index + raw.length,
            extractionMethod: 'deterministic_regex',
            confidence: 0.96,
            validationStatus: 'valid',
          });
        }
      } else if (host === 'wa.me' || host === 'chat.whatsapp.com' || host === 'api.whatsapp.com') {
        addCandidate({
          indicatorType: 'whatsapp',
          originalValue: raw,
          normalizedValue: normUrl.toLowerCase(),
          canonicalValue: normUrl,
          sourceField,
          sourceExcerpt: excerptAround(text, m.index, m.index + raw.length),
          startOffset: m.index,
          endOffset: m.index + raw.length,
          extractionMethod: 'deterministic_regex',
          confidence: 0.96,
          validationStatus: 'valid',
        });
      } else if (host === 'instagram.com' || host === 'instagr.am') {
        const handle = parsed.pathname.replace(/^\/+/, '').split('/')[0];
        if (handle && !['p', 'reel', 'stories', 'explore'].includes(handle.toLowerCase())) {
          addCandidate({
            indicatorType: 'instagram',
            originalValue: raw,
            normalizedValue: `@${handle.toLowerCase()}`,
            canonicalValue: `https://instagram.com/${handle.toLowerCase()}`,
            sourceField,
            sourceExcerpt: excerptAround(text, m.index, m.index + raw.length),
            startOffset: m.index,
            endOffset: m.index + raw.length,
            extractionMethod: 'deterministic_regex',
            confidence: 0.94,
            validationStatus: 'valid',
          });
        }
      } else if (host === 'facebook.com' || host === 'fb.com' || host === 'm.facebook.com') {
        addCandidate({
          indicatorType: 'facebook',
          originalValue: raw,
          normalizedValue: normUrl.toLowerCase(),
          canonicalValue: normUrl,
          sourceField,
          sourceExcerpt: excerptAround(text, m.index, m.index + raw.length),
          startOffset: m.index,
          endOffset: m.index + raw.length,
          extractionMethod: 'deterministic_regex',
          confidence: 0.94,
          validationStatus: 'valid',
        });
      }

      addCandidate({
        indicatorType: 'url',
        originalValue: raw,
        normalizedValue: normUrl,
        canonicalValue: `${parsed.protocol}//${host}${parsed.pathname}`,
        sourceField,
        sourceExcerpt: excerptAround(text, m.index, m.index + raw.length),
        startOffset: m.index,
        endOffset: m.index + raw.length,
        extractionMethod: 'deterministic_regex',
        confidence: 0.98,
        validationStatus: 'valid',
      });

      if (host && host.includes('.') && !lower.startsWith('http://127.') && !lower.startsWith('http://localhost')) {
        addCandidate({
          indicatorType: 'domain',
          originalValue: parsed.hostname,
          normalizedValue: host,
          canonicalValue: host,
          sourceField,
          sourceExcerpt: excerptAround(text, m.index, m.index + raw.length),
          startOffset: m.index,
          endOffset: m.index + raw.length,
          extractionMethod: 'deterministic_regex',
          confidence: 0.97,
          validationStatus: 'valid',
        });
      }
    } catch {
      // ignore malformed URL
    }
  }

  // 2. UPI IDs vs Emails
  const atTokenRegex = /\b([a-zA-Z0-9._-]{2,64})@([a-zA-Z0-9.-]{2,64})\b/g;
  while ((m = atTokenRegex.exec(text)) !== null) {
    const full = m[0];
    const domainPart = m[2].toLowerCase();
    const isEmail = domainPart.includes('.') || EMAIL_COMMON_DOMAINS.has(domainPart);
    const isUpi = KNOWN_UPI_HANDLES.has(domainPart) || (!domainPart.includes('.') && domainPart.length >= 2);

    if (isUpi && !isEmail) {
      addCandidate({
        indicatorType: 'upi_id',
        originalValue: full,
        normalizedValue: full.toLowerCase(),
        canonicalValue: full.toLowerCase(),
        sourceField,
        sourceExcerpt: excerptAround(text, m.index, m.index + full.length),
        startOffset: m.index,
        endOffset: m.index + full.length,
        extractionMethod: 'deterministic_regex',
        confidence: KNOWN_UPI_HANDLES.has(domainPart) ? 0.97 : 0.82,
        validationStatus: KNOWN_UPI_HANDLES.has(domainPart) ? 'valid' : 'needs_review',
      });
    } else if (isEmail) {
      addCandidate({
        indicatorType: 'email',
        originalValue: full,
        normalizedValue: full.toLowerCase(),
        canonicalValue: full.toLowerCase(),
        sourceField,
        sourceExcerpt: excerptAround(text, m.index, m.index + full.length),
        startOffset: m.index,
        endOffset: m.index + full.length,
        extractionMethod: 'deterministic_regex',
        confidence: 0.95,
        validationStatus: 'valid',
      });
    }
  }

  // 3. Bare domain candidates (not already captured inside URL/email)
  const bareDomainRegex = /\b([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.(?:com|in|co\.in|org|net|org\.in|gov\.in|nic\.in|info|biz|xyz|top|online|site|shop|app|live|club))\b/gi;
  while ((m = bareDomainRegex.exec(text)) !== null) {
    const raw = m[0];
    const prevChar = m.index > 0 ? text[m.index - 1] : '';
    if (prevChar === '@') continue;
    const norm = normalizeDomain(raw);
    addCandidate({
      indicatorType: 'domain',
      originalValue: raw,
      normalizedValue: norm,
      canonicalValue: norm,
      sourceField,
      sourceExcerpt: excerptAround(text, m.index, m.index + raw.length),
      startOffset: m.index,
      endOffset: m.index + raw.length,
      extractionMethod: 'deterministic_regex',
      confidence: 0.88,
      validationStatus: 'valid',
    });
  }

  // 4. Phone numbers (Indian mobile or +91/international)
  const phoneRegex = /(?:\+91[\s-]?|0)?([6-9]\d{9})\b/g;
  while ((m = phoneRegex.exec(text)) !== null) {
    const raw = m[0].trim();
    const digits10 = m[1];
    addCandidate({
      indicatorType: 'phone',
      originalValue: raw,
      normalizedValue: `+91${digits10}`,
      canonicalValue: digits10,
      sourceField,
      sourceExcerpt: excerptAround(text, m.index, m.index + raw.length),
      startOffset: m.index,
      endOffset: m.index + raw.length,
      extractionMethod: 'deterministic_regex',
      confidence: raw.startsWith('+91') ? 0.95 : 0.86,
      validationStatus: 'valid',
    });
  }

  // 5. Contextual social handles (@handle preceded by Instagram/Telegram/WhatsApp context)
  const handleRegex = /(?:instagram|insta|ig|telegram|tg)\s*(?:id|handle|channel|group|:|@)?\s*@?([a-zA-Z0-9._]{3,32})/gi;
  while ((m = handleRegex.exec(text)) !== null) {
    const full = m[0];
    const handle = m[1].toLowerCase();
    const isTg = /telegram|tg/i.test(full);
    addCandidate({
      indicatorType: isTg ? 'telegram' : 'instagram',
      originalValue: full,
      normalizedValue: `@${handle}`,
      canonicalValue: isTg ? `https://t.me/${handle}` : `https://instagram.com/${handle}`,
      sourceField,
      sourceExcerpt: excerptAround(text, m.index, m.index + full.length),
      startOffset: m.index,
      endOffset: m.index + full.length,
      extractionMethod: 'deterministic_regex',
      confidence: 0.85,
      validationStatus: 'needs_review',
    });
  }

  // 6. Crypto wallets (ETH/BSC 0x... or TRON T...)
  const ethRegex = /\b0x[a-fA-F0-9]{40}\b/g;
  while ((m = ethRegex.exec(text)) !== null) {
    const addr = m[0];
    addCandidate({
      indicatorType: 'crypto_wallet',
      originalValue: addr,
      normalizedValue: addr.toLowerCase(),
      canonicalValue: addr.toLowerCase(),
      sourceField,
      sourceExcerpt: excerptAround(text, m.index, m.index + addr.length),
      startOffset: m.index,
      endOffset: m.index + addr.length,
      extractionMethod: 'deterministic_regex',
      confidence: 0.92,
      validationStatus: 'valid',
    });
  }

  const tronRegex = /\bT[1-9A-HJ-NP-Za-km-z]{33}\b/g;
  while ((m = tronRegex.exec(text)) !== null) {
    const addr = m[0];
    addCandidate({
      indicatorType: 'crypto_wallet',
      originalValue: addr,
      normalizedValue: addr,
      canonicalValue: addr,
      sourceField,
      sourceExcerpt: excerptAround(text, m.index, m.index + addr.length),
      startOffset: m.index,
      endOffset: m.index + addr.length,
      extractionMethod: 'deterministic_regex',
      confidence: 0.9,
      validationStatus: 'valid',
    });
  }

  return results;
}
