import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import tls from 'node:tls';
import { config } from '../config.ts';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';
import { recordTimelineEvent } from './custodyTimelineService.ts';
import { correlateSharedInfrastructure } from './correlationService.ts';
import { isPrivateOrReservedIp } from './ssrfGuard.ts';

async function inspectTlsCertificate(hostname: string, targetIp: string): Promise<Record<string, unknown> | null> {
  if (isPrivateOrReservedIp(targetIp)) return null;
  return new Promise((resolve) => {
    const socket = tls.connect(
      {
        host: targetIp,
        port: 443,
        servername: hostname,
        rejectUnauthorized: false,
        timeout: 4500,
      },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          if (!cert || !Object.keys(cert).length) {
            socket.destroy();
            resolve({ status: 'no_certificate' });
            return;
          }
          const result = {
            status: 'observed',
            subject: cert.subject?.CN || null,
            issuer: cert.issuer?.O || cert.issuer?.CN || null,
            validFrom: cert.valid_from || null,
            validTo: cert.valid_to || null,
            fingerprint256: cert.fingerprint256 || null,
            subjectAltName: cert.subjectaltname || null,
          };
          socket.destroy();
          resolve(result);
        } catch {
          socket.destroy();
          resolve({ status: 'error' });
        }
      }
    );
    socket.on('error', (err) => {
      socket.destroy();
      resolve({ status: 'unavailable', error: err.message });
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve({ status: 'timeout' });
    });
  });
}

async function fetchRdap(domain: string): Promise<{ status: string; data: Record<string, unknown> | null; error?: string }> {
  if (!config.rdapEnabled) {
    return { status: 'not_checked', data: null, error: 'RDAP lookup disabled in configuration' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`, {
      signal: controller.signal,
      headers: { Accept: 'application/rdap+json, application/json' },
    });
    clearTimeout(timer);
    if (res.status === 404) {
      return { status: 'not_found', data: null, error: 'Domain not found in RDAP' };
    }
    if (!res.ok) {
      return { status: 'unavailable', data: null, error: `RDAP HTTP ${res.status}` };
    }
    const json = (await res.json()) as Record<string, unknown>;
    const events = Array.isArray(json.events) ? (json.events as Array<Record<string, unknown>>) : [];
    const regEvent = events.find((e) => e.eventAction === 'registration');
    const expEvent = events.find((e) => e.eventAction === 'expiration');

    const entities = Array.isArray(json.entities) ? (json.entities as Array<Record<string, unknown>>) : [];
    const registrarEnt = entities.find((e) => Array.isArray(e.roles) && e.roles.includes('registrar'));
    let registrarName: string | null = null;
    if (registrarEnt && Array.isArray(registrarEnt.vcardArray)) {
      const vcard = registrarEnt.vcardArray[1];
      if (Array.isArray(vcard)) {
        const fn = vcard.find((item: unknown) => Array.isArray(item) && item[0] === 'fn');
        if (Array.isArray(fn)) registrarName = String(fn[3] || '');
      }
    }

    const registrationDate = regEvent?.eventDate ? String(regEvent.eventDate) : null;
    let domainAgeDays: number | null = null;
    if (registrationDate) {
      const regMs = Date.parse(registrationDate);
      if (!Number.isNaN(regMs)) {
        domainAgeDays = Math.max(0, Math.floor((Date.now() - regMs) / (1000 * 60 * 60 * 24)));
      }
    }

    return {
      status: 'observed',
      data: {
        ldhName: json.ldhName || domain,
        registrar: registrarName || 'Redacted / Unavailable',
        registrationDate,
        expirationDate: expEvent?.eventDate ? String(expEvent.eventDate) : null,
        domainAgeDays,
        statuses: Array.isArray(json.status) ? json.status : [],
      },
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      status: 'unavailable',
      data: null,
      error: err instanceof Error ? err.message : 'RDAP fetch failed',
    };
  }
}

export async function enrichDomainIndicator(params: {
  indicatorId: string;
  actorUserId: string;
  actorUsername: string;
}): Promise<Record<string, unknown>> {
  const db = getDb();
  const indicator = db.prepare('SELECT * FROM indicators WHERE id = ?').get(params.indicatorId) as
    | { id: string; indicator_type: string; normalized_value: string }
    | undefined;

  if (!indicator) {
    throw new Error('Indicator not found.');
  }

  let domain = indicator.normalized_value;
  if (indicator.indicator_type === 'url') {
    domain = new URL(indicator.normalized_value).hostname.toLowerCase().replace(/^www\./, '');
  } else if (indicator.indicator_type !== 'domain') {
    throw new Error('Domain enrichment applies only to domain or URL indicators.');
  }

  const now = new Date().toISOString();
  const ipList: string[] = [];
  let nsList: string[] = [];
  let mxList: Array<{ exchange: string; priority: number }> = [];
  let dnsStatus = 'not_checked';
  let dnsData: Record<string, unknown> = {};
  let tlsData: Record<string, unknown> | null = null;

  if (config.dnsLookupEnabled) {
    try {
      const [aRecs, aaaaRecs, nsRecs, mxRecs, txtRecs] = await Promise.allSettled([
        dns.resolve4(domain),
        dns.resolve6(domain),
        dns.resolveNs(domain),
        dns.resolveMx(domain),
        dns.resolveTxt(domain),
      ]);

      const a = aRecs.status === 'fulfilled' ? aRecs.value : [];
      const aaaa = aaaaRecs.status === 'fulfilled' ? aaaaRecs.value : [];
      nsList = nsRecs.status === 'fulfilled' ? nsRecs.value.map((n) => n.toLowerCase()) : [];
      mxList = mxRecs.status === 'fulfilled' ? mxRecs.value : [];
      const txt = txtRecs.status === 'fulfilled' ? txtRecs.value.map((arr) => arr.join('')) : [];

      for (const ip of [...a, ...aaaa]) {
        if (!isPrivateOrReservedIp(ip)) ipList.push(ip);
      }

      dnsStatus = ipList.length || nsList.length || mxList.length ? 'observed' : 'not_found';
      dnsData = { a, aaaa, txt };
    } catch (err) {
      dnsStatus = 'error';
      dnsData = { error: err instanceof Error ? err.message : 'DNS lookup error' };
    }
  }

  if (ipList.length > 0) {
    tlsData = await inspectTlsCertificate(domain, ipList[0]);
  } else {
    tlsData = { status: 'unavailable', reason: 'No public IPv4/IPv6 resolved for TLS handshake' };
  }

  const rdapRes = await fetchRdap(domain);
  const lookupStatus =
    dnsStatus === 'observed' || rdapRes.status === 'observed'
      ? 'observed'
      : rdapRes.status === 'not_found' && dnsStatus === 'not_found'
        ? 'not_found'
        : 'unavailable';

  const obsId = crypto.randomUUID();
  db.prepare(`
    INSERT INTO domain_observations (
      id, indicator_id, source_name, observed_at, lookup_status,
      rdap_json, dns_json, ip_addresses_json, nameservers_json, mx_json,
      asn_json, hosting_json, tls_json, error_code, error_message
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    obsId,
    indicator.id,
    'DNS/TLS/RDAP Resolver',
    now,
    lookupStatus,
    JSON.stringify({ status: rdapRes.status, data: rdapRes.data, error: rdapRes.error || null }),
    JSON.stringify({ status: dnsStatus, ...dnsData }),
    JSON.stringify(ipList),
    JSON.stringify(nsList),
    JSON.stringify(mxList),
    JSON.stringify({ status: 'not_configured', note: 'Offline ASN database not configured; IP recorded for correlation.' }),
    JSON.stringify({ resolvedIps: ipList, cdnHint: nsList.some((n) => n.includes('cloudflare')) ? 'Cloudflare NS detected' : null }),
    JSON.stringify(tlsData),
    lookupStatus === 'unavailable' ? 'LOOKUP_UNAVAILABLE' : null,
    rdapRes.error || null
  );

  const sharedEdges = correlateSharedInfrastructure(indicator.id);

  const auditId = recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'DOMAIN_ENRICHMENT_EXECUTED',
    entityType: 'indicator',
    entityId: indicator.id,
    details: { domain, lookupStatus, ipCount: ipList.length, sharedEdges },
  });

  recordTimelineEvent({
    indicatorId: indicator.id,
    eventType: 'domain_observed',
    eventTime: now,
    actorType: 'worker',
    actorId: params.actorUsername,
    objectType: 'domain_observation',
    objectId: obsId,
    sourceRef: domain,
    summary: `Domain DNS/RDAP/TLS enrichment (${lookupStatus}) for ${domain}: ${ipList.length} IP(s), ${nsList.length} NS.`,
    details: { lookupStatus, ipCount: ipList.length, sharedEdges },
    auditEventId: auditId,
  });

  return {
    id: obsId,
    indicatorId: indicator.id,
    domain,
    observedAt: now,
    lookupStatus,
    rdap: rdapRes,
    dns: { status: dnsStatus, ...dnsData },
    ipAddresses: ipList,
    nameservers: nsList,
    mx: mxList,
    tls: tlsData,
    sharedEdgesCreated: sharedEdges,
  };
}
