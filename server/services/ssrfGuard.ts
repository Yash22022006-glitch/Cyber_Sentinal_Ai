import dns from 'node:dns/promises';
import net from 'node:net';

export interface SsrfValidationResult {
  allowed: boolean;
  reason?: string;
  normalizedUrl?: string;
  hostname?: string;
  resolvedIps?: string[];
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  '169.254.169.254',
  '0.0.0.0',
  '::1',
]);

export function isPrivateOrReservedIp(ip: string): boolean {
  let target = ip.toLowerCase().trim();
  if (target.startsWith('::ffff:')) {
    target = target.slice(7);
  }

  if (net.isIPv4(target)) {
    const parts = target.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b, c] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (net.isIPv6(target)) {
    if (target === '::' || target === '::1') return true;
    if (target.startsWith('fe80:') || target.startsWith('fe9') || target.startsWith('fea') || target.startsWith('feb')) {
      return true; // link-local fe80::/10
    }
    if (target.startsWith('fc') || target.startsWith('fd')) {
      return true; // unique local fc00::/7
    }
    if (target.startsWith('ff')) {
      return true; // multicast
    }
    return false;
  }

  return true;
}

export async function validatePublicUrl(rawUrl: string): Promise<SsrfValidationResult> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { allowed: false, reason: 'UNSUPPORTED_OR_MALFORMED_URL' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { allowed: false, reason: `UNSUPPORTED_SCHEME:${parsed.protocol}` };
  }

  if (parsed.username || parsed.password) {
    return { allowed: false, reason: 'CREDENTIALS_IN_URL_REJECTED' };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    return { allowed: false, reason: 'BLOCKED_INTERNAL_HOSTNAME', hostname };
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      return { allowed: false, reason: 'PRIVATE_OR_RESERVED_IP_BLOCKED', hostname, resolvedIps: [hostname] };
    }
    return { allowed: true, normalizedUrl: parsed.toString(), hostname, resolvedIps: [hostname] };
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records.length) {
      return { allowed: false, reason: 'DNS_NO_RECORDS', hostname };
    }
    const ips = records.map((r) => r.address);
    for (const ip of ips) {
      if (isPrivateOrReservedIp(ip)) {
        return {
          allowed: false,
          reason: `DNS_RESOLVED_TO_PRIVATE_IP:${ip}`,
          hostname,
          resolvedIps: ips,
        };
      }
    }
    return { allowed: true, normalizedUrl: parsed.toString(), hostname, resolvedIps: ips };
  } catch {
    return { allowed: false, reason: 'DNS_RESOLUTION_FAILED', hostname };
  }
}

export interface SafeFetchResult {
  ok: boolean;
  requestedUrl: string;
  finalUrl: string | null;
  redirectChain: string[];
  httpStatus: number | null;
  contentType: string | null;
  bodyText: string | null;
  failureStatus?: string;
  failureReason?: string;
  ssrfPolicyDecision: string;
}

export async function safeFetchPublicPage(rawUrl: string, timeoutMs = 10000, maxBytes = 1500000): Promise<SafeFetchResult> {
  const redirectChain: string[] = [];
  let currentUrl = rawUrl.trim();
  const maxRedirects = 5;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const check = await validatePublicUrl(currentUrl);
    if (!check.allowed || !check.normalizedUrl) {
      const status =
        check.reason === 'DNS_RESOLUTION_FAILED' || check.reason === 'DNS_NO_RECORDS'
          ? 'dns_failure'
          : 'unsafe_url_blocked';
      return {
        ok: false,
        requestedUrl: rawUrl,
        finalUrl: null,
        redirectChain,
        httpStatus: null,
        contentType: null,
        bodyText: null,
        failureStatus: status,
        failureReason: check.reason || 'URL rejected by SSRF policy',
        ssrfPolicyDecision: `BLOCKED:${check.reason}`,
      };
    }

    currentUrl = check.normalizedUrl;
    redirectChain.push(currentUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'CyberSentinel-SafeInspector/1.0 (+local-investigation)',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
        },
      });
      clearTimeout(timer);

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          return {
            ok: false,
            requestedUrl: rawUrl,
            finalUrl: currentUrl,
            redirectChain,
            httpStatus: response.status,
            contentType: null,
            bodyText: null,
            failureStatus: 'inspection_error',
            failureReason: 'Redirect response missing Location header',
            ssrfPolicyDecision: 'ALLOW_WITH_REDIRECT_INCOMPLETE',
          };
        }
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      if (response.status === 401 || response.status === 407) {
        return {
          ok: false,
          requestedUrl: rawUrl,
          finalUrl: currentUrl,
          redirectChain,
          httpStatus: response.status,
          contentType: response.headers.get('content-type'),
          bodyText: null,
          failureStatus: 'login_required',
          failureReason: `HTTP ${response.status} Authentication required (not bypassed)`,
          ssrfPolicyDecision: 'ALLOWED_PUBLIC_HOST',
        };
      }

      if (response.status === 403 || response.status === 429) {
        return {
          ok: false,
          requestedUrl: rawUrl,
          finalUrl: currentUrl,
          redirectChain,
          httpStatus: response.status,
          contentType: response.headers.get('content-type'),
          bodyText: null,
          failureStatus: 'access_denied',
          failureReason: `HTTP ${response.status} Access denied or rate limited (not bypassed)`,
          ssrfPolicyDecision: 'ALLOWED_PUBLIC_HOST',
        };
      }

      const contentType = response.headers.get('content-type') || 'text/html';
      const reader = response.body?.getReader();
      let received = 0;
      const chunks: Uint8Array[] = [];

      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            received += value.byteLength;
            if (received > maxBytes) {
              chunks.push(value.slice(0, Math.max(0, maxBytes - (received - value.byteLength))));
              await reader.cancel();
              break;
            }
            chunks.push(value);
          }
        }
      }

      const bodyText = Buffer.concat(chunks).toString('utf8');
      return {
        ok: response.ok,
        requestedUrl: rawUrl,
        finalUrl: currentUrl,
        redirectChain,
        httpStatus: response.status,
        contentType,
        bodyText,
        failureStatus: response.ok ? undefined : 'unavailable',
        failureReason: response.ok ? undefined : `HTTP ${response.status}`,
        ssrfPolicyDecision: 'ALLOWED_PUBLIC_HOST',
      };
    } catch (err) {
      clearTimeout(timer);
      const msg = err instanceof Error ? err.message : 'Network error';
      const isTimeout = msg.toLowerCase().includes('abort');
      return {
        ok: false,
        requestedUrl: rawUrl,
        finalUrl: currentUrl,
        redirectChain,
        httpStatus: null,
        contentType: null,
        bodyText: null,
        failureStatus: isTimeout ? 'timeout' : 'unavailable',
        failureReason: isTimeout ? `Inspection timed out after ${timeoutMs}ms` : msg,
        ssrfPolicyDecision: 'ALLOWED_PUBLIC_HOST',
      };
    }
  }

  return {
    ok: false,
    requestedUrl: rawUrl,
    finalUrl: currentUrl,
    redirectChain,
    httpStatus: null,
    contentType: null,
    bodyText: null,
    failureStatus: 'inspection_error',
    failureReason: 'Exceeded maximum redirect hops (5)',
    ssrfPolicyDecision: 'STOPPED_MAX_REDIRECTS',
  };
}
