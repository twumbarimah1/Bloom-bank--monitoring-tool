// Invented sample transactions so the UI can be developed and demoed before the
// admin-service endpoints exist. Never used in a production build.

import {
  Attention,
  MonitorAlert,
  MonitorAlerts,
  AttentionItem,
  CurrencyTotal,
  DateRange,
  OVERDUE_MINUTES,
  ProviderStat,
  ResponseTime,
  ResponseTimes,
  TrendPoint,
  Txn,
  TxnDetail,
  TxnEvent,
  TxnPage,
  TxnQuery,
  TxnSource,
  TxnStatus,
  TxnSummary,
  TxnTrend,
} from '../models';

// 8 days, so today can be compared with the same weekday last week
const DAYS = 8;
const PER_DAY = 2400;
/** sample-only stand-in for the agreed list of customer-caused error codes (monitor.customer-errors) */
export const CUSTOMER_CODES = ['51', '14', '62'];
/** the sample's response-time window is wider than the server's 15 min, so partners have enough rows */
const RESPONSE_WINDOW_MIN = 60;
const MIN_SAMPLE = 3;

interface SourceProfile {
  source: TxnSource;
  weight: number;
  providers: string[];
  ccy: string;
  min: number;
  max: number;
  txnType: string;
}

const PROFILES: SourceProfile[] = [
  { source: 'TRANSFER', weight: 30, providers: ['CORE'], ccy: 'GMD', min: 200, max: 60000, txnType: 'Own/third-party transfer' },
  { source: 'MOMO', weight: 25, providers: ['AFRIMONEY', 'MTN', 'ORANGE'], ccy: 'GMD', min: 50, max: 15000, txnType: 'Bank to wallet' },
  { source: 'AIRTIME', weight: 14, providers: ['GAMSWITCH'], ccy: 'GMD', min: 10, max: 1000, txnType: 'Airtime top-up' },
  { source: 'BILL', weight: 6, providers: ['GAMSWITCH'], ccy: 'GMD', min: 100, max: 5000, txnType: 'Bill payment' },
  { source: 'NAWEC', weight: 9, providers: ['NAWEC'], ccy: 'GMD', min: 300, max: 8000, txnType: 'Prepaid electricity' },
  { source: 'TAX', weight: 4, providers: ['GRA'], ccy: 'GMD', min: 1000, max: 90000, txnType: 'Tax payment' },
  { source: 'MERCURY', weight: 3, providers: ['MERCURY'], ccy: 'GMD', min: 500, max: 20000, txnType: 'Agent payment' },
  { source: 'PAPSS', weight: 4, providers: ['PAPSS'], ccy: 'GMD', min: 5000, max: 250000, txnType: 'Cross-border payment' },
  { source: 'THUNES', weight: 5, providers: ['THUNES'], ccy: 'USD', min: 20, max: 2000, txnType: 'Inward remittance' },
];

const FAILURES = [
  ['51', 'Insufficient funds'],
  ['14', 'Invalid wallet or account number'],
  ['91', 'Partner did not respond in time'],
  ['62', 'Account is dormant'],
  ['94', 'Duplicate reference'],
] as const;

let cache: { anchor: number; rows: Txn[] } | null = null;

/** All sample rows, newest first. Regenerated when the day changes. */
export function sampleRows(now = new Date()): Txn[] {
  const anchor = startOfDay(now).getTime();
  if (!cache || cache.anchor !== anchor) {
    cache = { anchor, rows: generate(now) };
  }
  return cache.rows;
}

function generate(now: Date): Txn[] {
  const rand = mulberry32(20261104);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)];
  const totalWeight = PROFILES.reduce((sum, p) => sum + p.weight, 0);
  const rows: Txn[] = [];
  let seq = 0;

  for (let day = 0; day < DAYS; day++) {
    const dayStart = startOfDay(now).getTime() - day * 86_400_000;
    // today only runs up to the current time
    const span = day === 0 ? now.getTime() - dayStart : 86_400_000;
    const count = Math.round((PER_DAY * span) / 86_400_000);

    for (let i = 0; i < count; i++) {
      let roll = rand() * totalWeight;
      const profile = PROFILES.find((p) => (roll -= p.weight) < 0) ?? PROFILES[0];
      // busier during the working day
      const offset = Math.min(span - 1, Math.floor(skewToDaytime(rand()) * span));
      const req = new Date(dayStart + offset);
      const ageMin = (now.getTime() - req.getTime()) / 60_000;

      const r = rand();
      let status: TxnStatus = r < 0.968 ? 'SUCCESS' : r < 0.988 ? 'FAILED' : r < 0.997 ? 'PENDING' : 'REVERSED';
      // most old pendings would have settled; keep a few stuck ones
      if (status === 'PENDING' && ageMin > 120 && rand() < 0.5) status = 'SUCCESS';
      const provider = pick(profile.providers);
      if (provider === 'THUNES' && status === 'SUCCESS' && rand() < 0.15) status = 'FAILED';

      // a sample incident: MTN times out and slows down over the last hour
      const mtnIncident = provider === 'MTN' && day === 0 && ageMin < 60;
      let failure = status === 'FAILED' || status === 'REVERSED' ? pick(FAILURES) : null;
      if (mtnIncident && status === 'SUCCESS' && rand() < 0.25) {
        status = 'FAILED';
        failure = FAILURES[2];
      }
      const amount = Math.round((profile.min + rand() ** 2.2 * (profile.max - profile.min)) * 100) / 100;
      seq++;

      rows.push({
        source: profile.source,
        txnRef: `${prefix(profile.source)}${String(2531000 + seq)}`,
        guid: uuid(rand),
        txnType: profile.txnType,
        provider,
        ...channelOf(pick(['Mobile app', 'Mobile app', 'Internet banking', 'API', 'Branch']), seq),
        account: `00${Math.floor(10 + rand() * 89)}****${String(Math.floor(rand() * 10000)).padStart(4, '0')}`,
        counterparty: counterparty(profile.source, rand),
        amount,
        ccy: profile.ccy,
        status,
        coreRef: status === 'FAILED' && rand() < 0.5 ? null : `FT${String(Math.floor(rand() * 1e10)).padStart(10, '0')}`,
        partnerRef: status === 'SUCCESS' && profile.source !== 'TRANSFER' ? `P${Math.floor(rand() * 1e9)}` : null,
        errCode: failure ? failure[0] : status === 'SUCCESS' ? '000' : null,
        errMsg: failure ? failure[1] : null,
        reqTime: req.toISOString(),
        respTime:
          status === 'PENDING'
            ? null
            : new Date(req.getTime() + 400 + rand() * 6000 + (mtnIncident ? rand() ** 2 * 60_000 : 0)).toISOString(),
      });
    }
  }
  return rows.sort((a, b) => b.reqTime.localeCompare(a.reqTime));
}

export function filterRows(rows: Txn[], q: Omit<TxnQuery, 'page' | 'size'>, now = new Date()): Txn[] {
  const from = parseDay(q.from).getTime();
  const to = parseDay(q.to).getTime() + 86_400_000;
  const term = q.q?.trim().toLowerCase();
  const overdueBefore = now.getTime() - OVERDUE_MINUTES * 60_000;

  return rows.filter((t) => {
    const at = Date.parse(t.reqTime);
    if (at < from || at >= to) return false;
    if (q.source && t.source !== q.source) return false;
    if (q.status && t.status !== q.status) return false;
    if (q.provider && t.provider !== q.provider) return false;
    if (q.apiUser && t.apiUser !== q.apiUser) return false;
    if (q.overdue && !(t.status === 'PENDING' && at < overdueBefore)) return false;
    if (q.hour !== undefined && q.hour !== null && new Date(at).getHours() !== Number(q.hour)) return false;
    if (term) {
      const haystack = [t.txnRef, t.guid, t.coreRef, t.partnerRef, t.account, t.counterparty]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(term)) return false;
    }
    return true;
  });
}

export function pageOf(rows: Txn[], page: number, size: number): TxnPage {
  return { content: rows.slice(page * size, page * size + size), page, size, totalElements: rows.length };
}

export function summarize(rows: Txn[], range: DateRange, now = new Date()): TxnSummary {
  const inRange = filterRows(rows, range, now);
  const overdueBefore = now.getTime() - OVERDUE_MINUTES * 60_000;
  const providers = new Map<string, ProviderStat>();
  const currencies = new Map<string, CurrencyTotal>();
  const summary: TxnSummary = {
    total: inRange.length,
    success: 0,
    failed: 0,
    pending: 0,
    reversed: 0,
    pendingOverdue: 0,
    customerFailed: 0,
    byProvider: [],
    byCurrency: [],
    generatedAt: now.toISOString(),
  };

  for (const t of inRange) {
    const p = providers.get(t.provider) ?? { provider: t.provider, total: 0, success: 0, failed: 0, pending: 0, customerFailed: 0 };
    p.total++;
    if (t.status === 'SUCCESS') {
      summary.success++;
      p.success++;
      const ccy = t.ccy ?? '—';
      const c = currencies.get(ccy) ?? { ccy, amount: 0, count: 0 };
      c.amount += t.amount;
      c.count++;
      currencies.set(ccy, c);
    } else if (t.status === 'FAILED') {
      summary.failed++;
      p.failed++;
      if (isCustomerError(t)) {
        summary.customerFailed++;
        p.customerFailed++;
      }
    } else if (t.status === 'PENDING') {
      summary.pending++;
      p.pending++;
      if (Date.parse(t.reqTime) < overdueBefore) summary.pendingOverdue++;
    } else {
      summary.reversed++;
    }
    providers.set(t.provider, p);
  }

  summary.byProvider = [...providers.values()].sort((a, b) => b.total - a.total);
  summary.byCurrency = [...currencies.values()].sort((a, b) => b.amount - a.amount);
  return summary;
}

function isCustomerError(t: Txn): boolean {
  return t.status === 'FAILED' && CUSTOMER_CODES.includes(t.errCode ?? '');
}

/** Same shape and rules as GET /admin/monitor/trend. */
export function trendOf(rows: Txn[], date: string, provider: string | undefined, now = new Date()): TxnTrend {
  const day = parseDay(date);
  const isToday = startOfDay(now).getTime() === day.getTime();
  const lastWeek = new Date(day.getFullYear(), day.getMonth(), day.getDate() - 7);
  const oldest = startOfDay(now).getTime() - (DAYS - 1) * 86_400_000;
  const compareDate = lastWeek.getTime() >= oldest ? isoDay(lastWeek) : null;

  const hoursOf = (d: string, lastHour: number): TrendPoint[] => {
    const inDay = filterRows(rows, { from: d, to: d, provider }, now);
    const points: TrendPoint[] = [];
    for (let hour = 0; hour <= lastHour; hour++) {
      const p = { hour, total: 0, success: 0, failed: 0, customerFailed: 0, pending: 0, reversed: 0, technicalRate: null as number | null };
      for (const t of inDay) {
        if (new Date(t.reqTime).getHours() !== hour) continue;
        p.total++;
        if (t.status === 'SUCCESS') p.success++;
        else if (t.status === 'FAILED') {
          p.failed++;
          if (isCustomerError(t)) p.customerFailed++;
        } else if (t.status === 'PENDING') p.pending++;
        else p.reversed++;
      }
      const finished = p.success + p.failed - p.customerFailed + p.reversed;
      p.technicalRate = finished > 0 ? Math.round((p.success * 1000) / finished) / 10 : null;
      points.push(p);
    }
    return points;
  };

  return {
    date,
    compareDate,
    provider: provider || null,
    currentHour: isToday ? now.getHours() : null,
    hours: hoursOf(date, isToday ? now.getHours() : 23),
    compare: compareDate ? hoursOf(compareDate, 23) : [],
    generatedAt: now.toISOString(),
  };
}

/** Same shape and rules as GET /admin/monitor/response-times; "usual" is the same hour last week. */
export function responseTimesOf(rows: Txn[], now = new Date()): ResponseTimes {
  const to = now.getTime();
  const from = to - RESPONSE_WINDOW_MIN * 60_000;
  const weekMs = 7 * 86_400_000;
  const hourStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours()).getTime();

  const secondsBy = (start: number, end: number) => {
    const map = new Map<string, number[]>();
    for (const t of rows) {
      const at = Date.parse(t.reqTime);
      if (at < start || at >= end || !t.respTime) continue;
      const list = map.get(t.provider) ?? [];
      list.push((Date.parse(t.respTime) - at) / 1000);
      map.set(t.provider, list);
    }
    return map;
  };
  const recent = secondsBy(from, to);
  const usual = secondsBy(hourStart - weekMs, hourStart - weekMs + 3_600_000);

  const partners: ResponseTime[] = [...recent.entries()].map(([provider, secs]) => {
    const p95 = round1(percentile(secs, 0.95));
    const base = usual.get(provider);
    const usualP95 = base?.length ? round1(percentile(base, 0.95)) : null;
    const ratio = usualP95 ? p95 / usualP95 : null;
    const state: ResponseTime['state'] =
      secs.length < MIN_SAMPLE ? 'LOW_VOLUME' : ratio === null ? 'NO_BASELINE' : ratio >= 3 ? 'SLOW' : ratio >= 2 ? 'SLOWER' : 'NORMAL';
    return { provider, count: secs.length, typicalSeconds: round1(percentile(secs, 0.5)), p95Seconds: p95, usualP95Seconds: usualP95, state };
  });
  partners.sort((a, b) => b.count - a.count);

  return {
    windowMinutes: RESPONSE_WINDOW_MIN,
    baselineWeeks: 1,
    from: new Date(from).toISOString(),
    to: now.toISOString(),
    partners,
    generatedAt: now.toISOString(),
  };
}

/** linear interpolation, like Oracle's PERCENTILE_CONT */
export function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function isoDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function detailOf(t: Txn): TxnDetail {
  return { ...t, narration: `${t.txnType} ${t.txnRef}`, events: sampleEvents(t) };
}

// Steps as core's TxnEventPublisher records them (phase 2): transfers, airtime, bills and
// mobile money. Bills that fail after the debit are not refunded (needs refund); airtime is.
const RECORDED: readonly TxnSource[] = ['TRANSFER', 'AIRTIME', 'BILL', 'MOMO'];

function sampleEvents(t: Txn, now = new Date()): TxnEvent[] {
  if (!RECORDED.includes(t.source)) return [];
  const start = Date.parse(t.reqTime);
  const at = (ms: number) => new Date(start + ms).toISOString();
  const ev = (stage: string, ms: number, extra: Partial<TxnEvent> = {}): TxnEvent => ({
    stage, outcome: 'OK', provider: null, errCode: null, at: at(ms), detail: null, ...extra,
  });
  const events: TxnEvent[] = [ev('RECEIVED', 0, { provider: t.provider, detail: t.txnType })];
  // a customer error at the debit (insufficient funds...) ends it in core
  if (t.status === 'FAILED' && t.coreRef === null) {
    events.push(ev('CORE_DEBITED', 700, { provider: 'CORE', outcome: 'ERROR', errCode: t.errCode, detail: t.errMsg }));
    events.push(ev('FAILED', 710));
    return events;
  }
  events.push(ev('CORE_DEBITED', 800, { provider: 'CORE', detail: t.coreRef ? `core ref ${t.coreRef}` : null }));
  if (t.source === 'TRANSFER' && t.provider === 'CORE') {
    if (t.status === 'SUCCESS') events.push(ev('COMPLETED', 810));
    return events;
  }
  events.push(ev('SENT_TO_PARTNER', 1200, { provider: t.provider }));
  if (t.status === 'PENDING') {
    // a few wait longer: those are the stuck ones
    if (now.getTime() - start > 10 * 60_000 && t.txnRef.endsWith('3')) {
      events.push(ev('PARTNER_ACCEPTED', 4000, { provider: t.provider, outcome: 'WAITING', detail: 'waiting for the callback' }));
    }
    return events;
  }
  if (t.status === 'SUCCESS') {
    events.push(ev('PARTNER_CONFIRMED', 4200, { provider: t.provider, detail: t.partnerRef }));
    events.push(ev('COMPLETED', 4300));
    return events;
  }
  events.push(ev('PARTNER_CONFIRMED', 30_000, { provider: t.provider, outcome: 'ERROR', errCode: t.errCode, detail: t.errMsg }));
  // airtime and mobile money refund on a partner failure; bill reversals are switched off
  if (t.status === 'REVERSED' || t.source === 'AIRTIME' || t.source === 'MOMO') {
    events.push(ev('REVERSAL_STARTED', 30_500));
    events.push(ev('REVERSED', 31_500, { detail: 'debit refunded' }));
  }
  events.push(ev('FAILED', 31_600));
  return events;
}

/** Same shape and rules as GET /admin/monitor/attention (PHASE2-DESIGN.md 1.4). */
export function attentionOf(rows: Txn[], now = new Date(), stuckMinutes = 10, days = 7): Attention {
  const from = now.getTime() - days * 86_400_000;
  const stuckBefore = now.getTime() - stuckMinutes * 60_000;
  const stuck: AttentionItem[] = [];
  const needsRefund: AttentionItem[] = [];
  for (const t of rows) {
    if (Date.parse(t.reqTime) < from) continue;
    const events = sampleEvents(t, now);
    const last = events[events.length - 1];
    if (!last) continue;
    const has = (stage: string, outcome?: string) => events.some((e) => e.stage === stage && (!outcome || e.outcome === outcome));
    const debited = has('CORE_DEBITED', 'OK');
    const failed = has('PARTNER_CONFIRMED', 'ERROR') || has('FAILED');
    const ended = events.some((e) => ['COMPLETED', 'FAILED', 'REVERSED'].includes(e.stage));
    const item = (kind: AttentionItem['kind']): AttentionItem => ({
      kind, lastStage: last.stage, lastOutcome: last.outcome, lastAt: last.at, transaction: t,
    });
    if (debited && failed && !has('REVERSED', 'OK')) {
      needsRefund.push(item('NEEDS_REFUND'));
    } else if (!ended && Date.parse(last.at) < stuckBefore &&
        ((last.stage === 'CORE_DEBITED' && last.outcome === 'OK') || last.stage === 'SENT_TO_PARTNER' ||
         (last.stage === 'PARTNER_ACCEPTED' && last.outcome === 'WAITING'))) {
      stuck.push(item('STUCK'));
    }
  }
  const byTime = (a: AttentionItem, b: AttentionItem) => a.lastAt.localeCompare(b.lastAt);
  return {
    stuckMinutes, days,
    stuck: stuck.sort(byTime).slice(0, 200),
    needsRefund: needsRefund.sort(byTime).slice(0, 200),
    generatedAt: now.toISOString(),
  };
}

// Sample partner alerts that match the sample MTN incident; acknowledgements are kept for the session.
const acknowledged = new Map<number, { by: string; at: string }>();

export function alertsOf(now = new Date()): MonitorAlerts {
  const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
  const alert = (a: Omit<MonitorAlert, 'ackBy' | 'ackAt'>): MonitorAlert => ({
    ...a, ackBy: acknowledged.get(a.id)?.by ?? null, ackAt: acknowledged.get(a.id)?.at ?? null,
  });
  return {
    enabled: true,
    send: false,
    generatedAt: now.toISOString(),
    alerts: [
      alert({ id: 3, rule: 'RATE_DROP', provider: 'MTN', status: 'OPEN', openedAt: ago(14), lastSeenAt: ago(0), closedAt: null,
        value: 91.4, threshold: 95, audience: 'ONCALL', notified: false,
        message: 'MTN technical success rate is 91.4% over the last 15 min (alert below 95%), 58 finished' }),
      alert({ id: 4, rule: 'SLOW_PARTNER', provider: 'MTN', status: 'OPEN', openedAt: ago(22), lastSeenAt: ago(0), closedAt: null,
        value: 48, threshold: 17.4, audience: 'TEAM', notified: false,
        message: 'MTN slowest 5% take 48 s over the last 15 min (usually 5.8 s)' }),
      alert({ id: 1, rule: 'TRAFFIC_STOPPED', provider: 'GRA', status: 'CLOSED', openedAt: ago(300), lastSeenAt: ago(270),
        closedAt: ago(265), value: 0, threshold: 24, audience: 'ONCALL', notified: false,
        message: 'No GRA transactions in the last 30 min (usually 24 an hour)' }),
    ],
  };
}

export function acknowledgeAlert(id: number, by: string, now = new Date()): boolean {
  if (acknowledged.has(id)) return false;
  acknowledged.set(id, { by, at: now.toISOString() });
  return true;
}

export function toCsv(rows: Txn[]): string {
  const cols: (keyof Txn)[] = [
    'reqTime', 'source', 'provider', 'txnRef', 'guid', 'txnType', 'channel', 'apiUser', 'account', 'counterparty',
    'amount', 'ccy', 'status', 'coreRef', 'partnerRef', 'errCode', 'errMsg', 'respTime',
  ];
  const escape = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => escape(r[c])).join(','))].join('\n');
}

/** API clients in the sample data */
export const SAMPLE_API_USERS = ['PAYLINK', 'REMITCO', 'TAXPOINT'];

/** like the view: API transactions carry the client name and no channel */
function channelOf(channel: string, seq: number): { channel: string | null; apiUser: string | null } {
  return channel === 'API'
    ? { channel: null, apiUser: SAMPLE_API_USERS[seq % SAMPLE_API_USERS.length] }
    : { channel, apiUser: null };
}

/** Same shape as GET /admin/monitor/api-users: distinct clients in the range, sorted. */
export function apiUsersOf(rows: Txn[], range: DateRange, now = new Date()): string[] {
  const users = filterRows(rows, range, now).map((t) => t.apiUser).filter((u): u is string => !!u);
  return [...new Set(users)].sort();
}

function prefix(source: TxnSource): string {
  return { TRANSFER: 'TRF', MOMO: 'MOM', AIRTIME: 'AIR', BILL: 'BIL', NAWEC: 'NW', TAX: 'GRA', MERCURY: 'MER', PAPSS: 'PP', THUNES: 'TH', INSTANT: 'IP', RIA: 'RIA', WANGOV: 'WG', SLRSA: 'SL', INVESTMENT: 'INV' }[source];
}

function counterparty(source: TxnSource, rand: () => number): string {
  const digits = (n: number) => String(Math.floor(rand() * 10 ** n)).padStart(n, '0');
  switch (source) {
    case 'MOMO':
    case 'AIRTIME':
      return `+220 ${digits(1)}** **${digits(2)}`;
    case 'NAWEC':
      return `Meter 0${digits(4)}****`;
    case 'TAX':
      return `Assessment A${digits(6)}`;
    case 'TRANSFER':
    case 'PAPSS':
      return `00${digits(2)}****${digits(4)}`;
    default:
      return `Ref ${digits(8)}`;
  }
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Maps uniform [0,1) onto a day with most traffic between 08:00 and 20:00. */
function skewToDaytime(u: number): number {
  return u < 0.85 ? (8 + u / 0.85 * 12) / 24 : u < 0.925 ? ((u - 0.85) / 0.075 * 8) / 24 : (20 + (u - 0.925) / 0.075 * 4) / 24;
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function uuid(rand: () => number): string {
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(rand() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${hex(4)}-${hex(12)}`;
}
