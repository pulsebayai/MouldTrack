/**
 * Failure diagnostics (chore/test-reliability step 1). Everything printed to a CI job log passes through `redact`:
 * the repository is public and its logs are readable, so no token, JWT, key or phone number may appear.
 * Network summaries carry path + status + duration only (never query strings, headers or bodies).
 */

const JWT = /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]*)?/g;
const BEARER = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KEYED = /\b(access_token|refresh_token|id_token|token|apikey|api_key|authorization|password|secret|service_role)(["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/gi;
const SB_KEY = /\b(sb_(?:publishable|secret)_[A-Za-z0-9_-]+)\b/g;
const LONG_TOKEN = /\b[A-Za-z0-9_-]{40,}\b/g; // long opaque strings; UUIDs (36 chars with dashes) are not matched
const PHONE_INTL = /(\+91)[\s-]?(\d{5})[\s-]?(\d{1})(\d{4})\b/g;
const PHONE_LOCAL = /(?<![\d])([6-9]\d{5})(\d{4})(?![\d])/g;

export function maskPhone(phone: string): string {
  const d = phone.replace(/\D/g, '').slice(-10);
  return d.length === 10 ? `+91******${d.slice(-4)}` : phone;
}

export function redact(text: string, keepLong = false): string {
  const out = text
    .replace(JWT, '[jwt]')
    .replace(BEARER, '$1 [token]')
    .replace(KEYED, '$1$2[redacted]')
    .replace(SB_KEY, '[key]')
    .replace(PHONE_INTL, (m) => maskPhone(m))
    .replace(PHONE_LOCAL, (_m, _a, last4: string) => `+91******${last4}`);
  return keepLong ? out : out.replace(LONG_TOKEN, '[token]');
}

/** `at` = start offset in ms from the first recorded request: with it a reader can tell parallel calls from sequential ones. */
export type NetCall = { method: string; path: string; status: number | 'failed'; ms: number; at?: number };

/** Path only: the query string (which can hold tokens, phones, filters) is dropped. */
export function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return redact(url.split('?')[0] ?? '');
  }
}

const API_PATH = /\/(rest|auth|storage|functions|realtime)\/v1\//;
const bad = (c: NetCall) => c.status === 'failed' || c.status >= 400;

/**
 * API calls (Supabase rest/auth/storage/functions) and every failed or >= 400 call are listed (last `limit`); the rest (JS bundles, documents, images)
 * collapse into one count, so a page full of static assets can no longer push the calls that matter out of the log.
 */
export function formatNetwork(calls: NetCall[], limit = 40): string {
  if (calls.length === 0) return '(no network calls recorded)';
  // Listed in start order (calls are recorded when they finish), so parallel and chained calls read correctly.
  calls = [...calls].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  const shown = calls.filter((c) => API_PATH.test(c.path) || bad(c));
  const collapsed = calls.length - shown.length;
  const last = shown.slice(-limit);
  const lines = last.map((c) => redact(`${c.at === undefined ? '' : `+${String(c.at).padStart(5)} `}${c.method.padEnd(6)} ${String(c.status).padEnd(6)} ${String(c.ms).padStart(5)} ms  ${c.path}`));
  const head = `${calls.length} calls: ${shown.length} API or failed${shown.length > limit ? ` (last ${limit} shown)` : ''}, ${collapsed} static/document collapsed`;
  return `${head}\n${lines.join('\n') || '(no API calls)'}`;
}

export function formatConsole(entries: string[], limit = 30): string {
  if (entries.length === 0) return '(no console errors)';
  const last = entries.slice(-limit).map((e) => redact(e.length > 400 ? `${e.slice(0, 400)}…` : e));
  return `${entries.length > limit ? `(last ${limit} of ${entries.length})\n` : ''}${last.join('\n')}`;
}

export function formatFailure(title: string, parts: { name: string; body: string }[]): string {
  const bar = '='.repeat(72);
  const out = [bar, `FAILURE CONTEXT: ${redact(title)}`, bar];
  for (const p of parts) out.push(`--- ${p.name} ---`, redact(p.body).trimEnd());
  out.push(bar);
  return out.join('\n');
}

/**
 * 429 diagnostics (2026-11-28 nightlies: EAS Hosting answered 429 for JS chunks). Only these response headers are kept, so the log shows
 * who limited the request (server / CDN ray / request id) and the limit itself (retry-after, rate-limit headers); never cookies or auth.
 */
const RATE_LIMIT_HEADER = /^(retry-after|x-ratelimit-[a-z-]+|ratelimit(-[a-z-]+)?|server|via|cf-ray|cf-cache-status|x-cache|age|date|x-[a-z-]*request-id)$/;

export function pickRateLimitHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) if (RATE_LIMIT_HEADER.test(k.toLowerCase())) out[k.toLowerCase()] = redact(String(v).slice(0, 200), true);
  return out;
}

export type RateLimited = { test: string; path: string; at: string; headers: Record<string, string> };

/** Run-level summary printed after every hosted web run (pass or fail), so the 429 rate is visible even when no test fails. */
export function formatRateLimited(events: RateLimited[], limit = 20): string {
  const tests = new Set(events.map((e) => e.test));
  const head = `HOSTING 429 SUMMARY: ${events.length} responses with status 429 in ${tests.size} tests`;
  if (events.length === 0) return head;
  const hosts = new Map<string, number>();
  for (const e of events) {
    const h = e.path.split('/')[0] ?? '';
    hosts.set(h, (hosts.get(h) ?? 0) + 1);
  }
  const lines = events.slice(0, limit).map((e) => `${e.at}  ${e.path}  [${e.test}]  ${Object.entries(e.headers).map(([k, v]) => `${k}=${v}`).join(' ') || '(no rate-limit headers)'}`);
  return redact(
    [head, `by host: ${[...hosts].map(([h, n]) => `${h}: ${n}`).join(', ')}`, events.length > limit ? `(first ${limit} of ${events.length})` : '', ...lines].filter(Boolean).join('\n'),
    true,
  );
}

type HNode = { attributes?: Record<string, string>; children?: HNode[] };

/** Maestro `hierarchy` JSON -> one line per element that has an id, text or accessibility label (what is on screen, not the layout tree). */
export function summarizeHierarchy(json: string): string {
  let root: HNode;
  try {
    root = JSON.parse(json) as HNode;
  } catch {
    return redact(json.slice(0, 4000));
  }
  const lines: string[] = [];
  const walk = (n: HNode) => {
    const a = n.attributes ?? {};
    const id = a['resource-id'] ?? '';
    const text = a.text ?? '';
    const label = a.accessibilityText ?? '';
    // testIDs are not secrets and are long (shift-machine-date): keep them whole so selectors can be compared; everything else is fully redacted.
    if (id || text || label) lines.push(`${redact(id, true) || '-'} | ${redact(text) || '-'}${label && label !== text ? ` | a11y: ${redact(label)}` : ''}${a.bounds ? ` | ${a.bounds}` : ''}`);
    (n.children ?? []).forEach(walk);
  };
  walk(root);
  return lines.slice(0, 200).join('\n').replace(/^$/, '(empty hierarchy)');
}
