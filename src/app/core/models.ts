// Shapes returned by admin-service /admin/monitor/*. Field names follow the
// columns of VW_TXN_MONITOR (docs/transaction-monitor/sql), camelCased.

export const TXN_STATUSES = ['SUCCESS', 'FAILED', 'PENDING', 'REVERSED'] as const;
export type TxnStatus = (typeof TXN_STATUSES)[number];

// Every country's view uses a subset of these (GM has NAWEC, SL has INSTANT/RIA/WANGOV, ...)
export const TXN_SOURCES = [
  'TRANSFER',
  'MOMO',
  'AIRTIME',
  'BILL',
  'NAWEC',
  'TAX',
  'MERCURY',
  'PAPSS',
  'THUNES',
  'INSTANT',
  'RIA',
  'WANGOV',
  'SLRSA',
  'INVESTMENT',
] as const;
export type TxnSource = (typeof TXN_SOURCES)[number];

export const SOURCE_LABELS: Record<TxnSource, string> = {
  TRANSFER: 'Transfer',
  MOMO: 'Mobile money',
  AIRTIME: 'Airtime',
  BILL: 'Bill payment',
  NAWEC: 'NAWEC',
  TAX: 'Tax payment',
  MERCURY: 'Mercury',
  PAPSS: 'PAPSS',
  THUNES: 'Thunes',
  INSTANT: 'Instant payment',
  RIA: 'RIA',
  WANGOV: 'WanGov',
  SLRSA: 'SLRSA',
  INVESTMENT: 'Investment',
};

/** Statuses whose ERR_MSG explains a problem; other rows may carry "Successful". */
export const PROBLEM_STATUSES: readonly TxnStatus[] = ['FAILED', 'REVERSED'];

/** Standard admin-service envelope; errCode 0 means success. */
export interface ApiResponse<T> {
  errCode: number;
  errMsg: string;
  result: T;
}

export interface LoginResult {
  username: string;
  fullName: string;
  roleName: string;
  email: string;
  token: string;
  permissions: number[];
}

export interface Txn {
  source: TxnSource;
  txnRef: string;
  guid: string | null;
  txnType: string | null;
  provider: string;
  channel: string | null;
  /** ESB API client that sent it; null for the bank's own channels (and sources that don't record it) */
  apiUser: string | null;
  /** masked by the API, e.g. 0012****4471 */
  account: string | null;
  /** phone, beneficiary account, meter or assessment number (masked) */
  counterparty: string | null;
  amount: number;
  ccy: string | null;
  status: TxnStatus;
  coreRef: string | null;
  partnerRef: string | null;
  errCode: string | null;
  errMsg: string | null;
  /** ISO-8601 */
  reqTime: string;
  respTime: string | null;
}

/** one recorded step (MWTM_TXN_EVENTS, phase 2) */
export interface TxnEvent {
  stage: string;
  /** OK, ERROR or WAITING */
  outcome: 'OK' | 'ERROR' | 'WAITING';
  provider: string | null;
  errCode: string | null;
  at: string;
  /** masked by the service that recorded it */
  detail: string | null;
}

/** STUCK = waiting too long at the debit / partner step; NEEDS_REFUND = debited, failed, not refunded */
export interface AttentionItem {
  kind: 'STUCK' | 'NEEDS_REFUND';
  lastStage: string;
  lastOutcome: string;
  lastAt: string;
  transaction: Txn;
}

/** a partner alert (MWTM_MONITOR_ALERTS); notified = an email went out */
export interface MonitorAlert {
  id: number;
  rule: 'RATE_DROP' | 'PENDING_PILEUP' | 'SLOW_PARTNER' | 'TRAFFIC_STOPPED' | 'UNUSUAL_VOLUME' | string;
  provider: string;
  status: 'OPEN' | 'CLOSED';
  openedAt: string;
  lastSeenAt: string;
  closedAt: string | null;
  value: number | null;
  threshold: number | null;
  message: string;
  audience: 'ONCALL' | 'TEAM' | string;
  notified: boolean;
  ackBy: string | null;
  ackAt: string | null;
}

/** GET /admin/monitor/alerts: send=false is silent mode (shown here, not emailed) */
export interface MonitorAlerts {
  enabled: boolean;
  send: boolean;
  alerts: MonitorAlert[];
  generatedAt: string;
}

export const ALERT_LABELS: Record<string, string> = {
  RATE_DROP: 'Success rate drop',
  PENDING_PILEUP: 'Pending pile-up',
  SLOW_PARTNER: 'Slow partner',
  TRAFFIC_STOPPED: 'Traffic stopped',
  UNUSUAL_VOLUME: 'Unusual volume',
};

/** GET /admin/monitor/attention */
export interface Attention {
  stuckMinutes: number;
  days: number;
  stuck: AttentionItem[];
  needsRefund: AttentionItem[];
  generatedAt: string;
}

export interface TxnDetail extends Txn {
  narration: string | null;
  /** empty until the service publishes step events (phase 2) */
  events: TxnEvent[];
}

export interface TxnPage {
  content: Txn[];
  page: number;
  size: number;
  totalElements: number;
}

export interface ProviderStat {
  provider: string;
  total: number;
  success: number;
  failed: number;
  pending: number;
  /** part of failed caused by the customer (insufficient funds, wrong number...) */
  customerFailed: number;
}

export interface CurrencyTotal {
  ccy: string;
  amount: number;
  count: number;
}

export interface TxnSummary {
  total: number;
  success: number;
  failed: number;
  pending: number;
  reversed: number;
  /** pending for longer than the overdue threshold (15 min) */
  pendingOverdue: number;
  /** part of failed caused by the customer; left out of the technical success rate */
  customerFailed: number;
  byProvider: ProviderStat[];
  /** successful value only */
  byCurrency: CurrencyTotal[];
  generatedAt: string;
}

export interface DateRange {
  /** yyyy-MM-dd, inclusive */
  from: string;
  /** yyyy-MM-dd, inclusive */
  to: string;
}

export interface TxnQuery extends DateRange {
  source?: TxnSource | '';
  status?: TxnStatus | '';
  provider?: string;
  /** matches reference, guid, core/partner ref, account or phone */
  q?: string;
  overdue?: boolean;
  /** 0-23, narrows a single day to that hour (set by clicking the trend chart) */
  hour?: number | null;
  /** exact API client name, from GET /admin/monitor/api-users */
  apiUser?: string;
  page: number;
  size: number;
}

export const OVERDUE_MINUTES = 15;

/** Server rules (GET /admin/monitor/settings). Older data has to be spooled from the database. */
export interface MonitorSettings {
  maxMonths: number;
  /** yyyy-MM-dd, first day the monitor serves */
  earliestDate: string;
  today: string;
  overdueMinutes: number;
  pageSizeMax: number;
  exportMaxRows: number;
}

/** errCode admin-service returns for dates older than the monitor window */
export const OUT_OF_WINDOW_CODE = 4101;
export const DEFAULT_MAX_MONTHS = 3;

/** One hour of a day (GET /admin/monitor/trend). */
export interface TrendPoint {
  hour: number;
  total: number;
  success: number;
  failed: number;
  customerFailed: number;
  pending: number;
  reversed: number;
  /** success / (success + technical failures + reversed), percent; null when nothing finished */
  technicalRate: number | null;
}

export interface TxnTrend {
  date: string;
  /** same weekday a week earlier; null when that's outside the monitor window */
  compareDate: string | null;
  provider: string | null;
  /** set only when date is today */
  currentHour: number | null;
  hours: TrendPoint[];
  compare: TrendPoint[];
  generatedAt: string;
}

export type ResponseState = 'NORMAL' | 'SLOWER' | 'SLOW' | 'NO_BASELINE' | 'LOW_VOLUME';

export interface ResponseTime {
  provider: string;
  count: number;
  /** median, seconds */
  typicalSeconds: number | null;
  /** slowest 5%, seconds */
  p95Seconds: number | null;
  /** slowest 5% at this weekday and hour over the previous weeks */
  usualP95Seconds: number | null;
  state: ResponseState;
}

export interface ResponseTimes {
  windowMinutes: number;
  baselineWeeks: number;
  from: string;
  to: string;
  partners: ResponseTime[];
  generatedAt: string;
}

/** a technical success rate below this is drawn as a problem (the design's alert line) */
export const ALERT_RATE = 95;
/** fewer finished transactions than this and a rate isn't judged (no alarm at 02:00) */
export const MIN_SAMPLE = 10;
