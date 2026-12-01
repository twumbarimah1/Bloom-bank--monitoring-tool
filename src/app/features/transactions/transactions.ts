import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, filter, interval, map, of, Subject, switchMap } from 'rxjs';

import { ApiError, MonitorService } from '../../core/monitor.service';
import {
  ALERT_LABELS,
  Attention,
  MonitorAlert,
  MonitorAlerts,
  ALERT_RATE,
  DEFAULT_MAX_MONTHS,
  MIN_SAMPLE,
  MonitorSettings,
  OVERDUE_MINUTES,
  ProviderStat,
  ResponseTimes,
  SOURCE_LABELS,
  TrendPoint,
  Txn,
  TXN_SOURCES,
  TXN_STATUSES,
  TxnDetail,
  TxnPage,
  TxnQuery,
  TxnSource,
  TxnStatus,
  TxnSummary,
  TxnTrend,
} from '../../core/models';
import { StatusPill } from '../../shared/status-pill';
import { AttentionPanel } from './attention';
import { ResponseTimesPanel } from './response-times';
import { TrendChart } from './trend-chart';
import { TxnDetailPanel } from './txn-detail';

interface Filters {
  from: string;
  to: string;
  source: TxnSource | '';
  status: TxnStatus | '';
  provider: string;
  q: string;
  overdue: boolean;
  /** 0-23 on a single day, picked from the trend chart */
  hour: number | null;
  /** exact API client name; '' = all */
  apiUser: string;
}

type Loaded<T> = { ok: true; value: T } | { ok: false; error: string };

/** a request, and whether it came from the timer (then a failure keeps the old numbers) */
interface Req<T> {
  value: T;
  background: boolean;
}

const PAGE_SIZE = 50;
/** admin-service's label for rows without a currency (MonitorSummaryBuilder.NO_CCY) */
const NO_CCY = '—';
const AUTO_REFRESH_MS = 30_000;
/** Pause resumes on its own, so a forgotten pause doesn't leave a stale screen */
const PAUSE_MS = 10 * 60_000;

@Component({
  selector: 'app-transactions',
  imports: [DatePipe, DecimalPipe, StatusPill, TxnDetailPanel, TrendChart, ResponseTimesPanel, AttentionPanel],
  templateUrl: './transactions.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TransactionsPage {
  private readonly api = inject(MonitorService);

  protected readonly sources = TXN_SOURCES;
  protected readonly statuses = TXN_STATUSES;
  protected readonly sourceLabels = SOURCE_LABELS;
  protected readonly overdueMinutes = OVERDUE_MINUTES;
  protected readonly refreshSeconds = AUTO_REFRESH_MS / 1000;
  protected readonly today = isoDay(new Date());

  /** server rules; until they arrive the UI assumes the default window */
  protected readonly settings = signal<MonitorSettings | null>(null);
  protected readonly maxMonths = computed(() => this.settings()?.maxMonths ?? DEFAULT_MAX_MONTHS);
  protected readonly earliest = computed(() => this.settings()?.earliestDate ?? isoDay(monthsAgo(this.maxMonths())));

  protected readonly filters = signal<Filters>(defaultFilters());
  protected readonly searchText = signal('');
  protected readonly page = signal(0);

  protected readonly summary = signal<TxnSummary | null>(null);
  protected readonly summaryError = signal<string | null>(null);
  protected readonly result = signal<TxnPage | null>(null);
  protected readonly listError = signal<string | null>(null);
  protected readonly loading = signal(false);
  /** API clients seen in the date range, for the API user filter */
  protected readonly apiUsers = signal<string[]>([]);
  protected readonly trend = signal<TxnTrend | null>(null);
  protected readonly trendError = signal<string | null>(null);
  protected readonly responseTimes = signal<ResponseTimes | null>(null);
  protected readonly responseError = signal<string | null>(null);
  /** stuck / needs-refund lists (phase 2) */
  protected readonly attention = signal<Attention | null>(null);
  protected readonly attentionError = signal<string | null>(null);
  /** partner alerts (phase 2): open ones show as a banner */
  protected readonly alerts = signal<MonitorAlerts | null>(null);
  protected readonly openAlerts = computed<MonitorAlert[]>(() =>
    (this.alerts()?.alerts ?? []).filter((a) => a.status === 'OPEN'),
  );
  protected readonly alertLabels = ALERT_LABELS;
  protected readonly ackError = signal<string | null>(null);
  protected readonly exporting = signal(false);
  protected readonly exportError = signal<string | null>(null);

  protected readonly lastUpdated = signal<Date | null>(null);
  /** the last timed refresh failed: the numbers on screen may be out of date */
  protected readonly refreshFailed = signal(false);
  protected readonly pausedAt = signal<number | null>(null);

  protected readonly selected = signal<Txn | null>(null);
  protected readonly detail = signal<TxnDetail | null>(null);
  protected readonly detailError = signal<string | null>(null);
  protected readonly detailLoading = signal(false);

  /** ticks every 30 s so pending ages and the pause countdown stay current */
  private readonly now = signal(Date.now());

  protected readonly singleDay = computed(() => this.filters().from === this.filters().to);
  protected readonly hasFilters = computed(() => {
    const f = this.filters();
    return !!(f.source || f.status || f.provider || f.q || f.overdue || f.hour !== null || f.apiUser);
  });
  protected readonly totalPages = computed(() => {
    const r = this.result();
    return r ? Math.max(1, Math.ceil(r.totalElements / r.size)) : 1;
  });
  /** technical success rate: customer-caused failures left out, pending excluded */
  protected readonly successRate = computed(() => {
    const s = this.summary();
    return s ? technicalRate(s.success, s.failed, s.customerFailed, s.reversed) : null;
  });
  /** successful value per currency, alphabetical (LRD, USD); amounts are never converted */
  protected readonly currencyTotals = computed(() =>
    (this.summary()?.byCurrency ?? []).filter((c) => c.ccy !== NO_CCY).sort((a, b) => a.ccy.localeCompare(b.ccy)),
  );
  /** rows whose table doesn't record a currency */
  protected readonly noCurrencyTotal = computed(() => this.summary()?.byCurrency.find((c) => c.ccy === NO_CCY) ?? null);
  protected readonly pauseMinutesLeft = computed(() => {
    const at = this.pausedAt();
    return at === null ? null : Math.max(1, Math.ceil((at + PAUSE_MS - this.now()) / 60_000));
  });

  /**
   * Today against the same weekday last week, over the hours that have finished.
   * Only for the whole platform (the trend is per partner when one is picked).
   */
  protected readonly comparison = computed(() => {
    const t = this.trend();
    const f = this.filters();
    if (!t || !this.singleDay() || t.date !== f.from || t.provider || !t.compareDate || !t.compare.length) return null;
    const upTo = t.currentHour ?? 24;
    if (upTo === 0) return null;
    const sum = (points: TrendPoint[]) => {
      const done = points.filter((p) => p.hour < upTo);
      const total = done.reduce((n, p) => n + p.total, 0);
      const s = done.reduce((n, p) => n + p.success, 0);
      const failed = done.reduce((n, p) => n + p.failed, 0);
      const cust = done.reduce((n, p) => n + p.customerFailed, 0);
      const rev = done.reduce((n, p) => n + p.reversed, 0);
      return { total, rate: technicalRate(s, failed, cust, rev) };
    };
    const now = sum(t.hours);
    const before = sum(t.compare);
    return {
      label: `vs ${weekday(t.compareDate)}${t.currentHour !== null ? ` to ${pad(upTo)}:00` : ''}`,
      volumePct: before.total > 0 ? ((now.total - before.total) / before.total) * 100 : null,
      ratePts: now.rate !== null && before.rate !== null ? now.rate - before.rate : null,
    };
  });

  private readonly listRequests = new Subject<Req<TxnQuery>>();
  private readonly summaryRequests = new Subject<Req<{ from: string; to: string }>>();
  private readonly trendRequests = new Subject<Req<{ date: string; provider: string }>>();
  private readonly responseRequests = new Subject<Req<null>>();
  private readonly attentionRequests = new Subject<Req<null>>();
  private readonly alertRequests = new Subject<Req<null>>();
  private readonly detailRequests = new Subject<Txn>();
  private readonly apiUserRequests = new Subject<{ from: string; to: string }>();

  constructor() {
    // the filter list is a convenience: if it can't load, the filter just offers "All"
    this.apiUserRequests
      .pipe(
        switchMap((range) => this.api.apiUsers(range).pipe(asLoaded())),
        takeUntilDestroyed(),
      )
      .subscribe((res) => this.apiUsers.set(res.ok ? res.value : []));

    // switchMap drops a response that a newer request has overtaken
    this.listRequests
      .pipe(
        switchMap((r) => this.api.transactions(r.value).pipe(asLoaded(), map((res) => ({ res, background: r.background })))),
        takeUntilDestroyed(),
      )
      .subscribe(({ res, background }) => {
        this.loading.set(false);
        if (res.ok) {
          this.result.set(res.value);
          this.listError.set(null);
          this.lastUpdated.set(new Date());
          this.refreshFailed.set(false);
        } else if (background && this.result()) {
          this.refreshFailed.set(true);
        } else {
          this.listError.set(res.error);
        }
      });

    this.summaryRequests
      .pipe(
        switchMap((r) => this.api.summary(r.value).pipe(asLoaded(), map((res) => ({ res, background: r.background })))),
        takeUntilDestroyed(),
      )
      .subscribe(({ res, background }) => {
        if (res.ok) {
          this.summary.set(res.value);
          this.summaryError.set(null);
        } else if (background && this.summary()) {
          this.refreshFailed.set(true);
        } else {
          this.summaryError.set(res.error);
        }
      });

    this.trendRequests
      .pipe(
        switchMap((r) =>
          this.api.trend(r.value.date, r.value.provider || undefined).pipe(asLoaded(), map((res) => ({ res, background: r.background }))),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ res, background }) => {
        if (res.ok) {
          this.trend.set(res.value);
          this.trendError.set(null);
        } else if (!(background && this.trend())) {
          this.trend.set(null);
          this.trendError.set(res.error);
        }
      });

    this.responseRequests
      .pipe(
        switchMap((r) => this.api.responseTimes().pipe(asLoaded(), map((res) => ({ res, background: r.background })))),
        takeUntilDestroyed(),
      )
      .subscribe(({ res, background }) => {
        if (res.ok) {
          this.responseTimes.set(res.value);
          this.responseError.set(null);
        } else if (!(background && this.responseTimes())) {
          this.responseError.set(res.error);
        }
      });

    // alerts are a convenience on this screen: if they can't load, the banner simply stays away
    this.alertRequests
      .pipe(
        switchMap(() => this.api.alerts().pipe(asLoaded())),
        takeUntilDestroyed(),
      )
      .subscribe((res) => {
        if (res.ok) this.alerts.set(res.value);
      });

    // a failed background refresh keeps the last list, like the other panels
    this.attentionRequests
      .pipe(
        switchMap((r) => this.api.attention().pipe(asLoaded(), map((res) => ({ res, background: r.background })))),
        takeUntilDestroyed(),
      )
      .subscribe(({ res, background }) => {
        if (res.ok) {
          this.attention.set(res.value);
          this.attentionError.set(null);
        } else if (!(background && this.attention())) {
          this.attentionError.set(res.error);
        }
      });

    this.detailRequests
      .pipe(
        switchMap((t) => this.api.detail(t.source, t.txnRef).pipe(asLoaded())),
        takeUntilDestroyed(),
      )
      .subscribe((res) => {
        this.detailLoading.set(false);
        if (res.ok) {
          this.detail.set(res.value);
        } else {
          this.detailError.set(res.error);
        }
      });

    // every 30 s unless paused; hidden tabs skip it to keep database load down
    interval(AUTO_REFRESH_MS)
      .pipe(
        filter(() => this.pausedAt() === null && !document.hidden),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.refresh(true));

    interval(30_000)
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        this.now.set(Date.now());
        const at = this.pausedAt();
        if (at !== null && Date.now() - at >= PAUSE_MS) this.resume();
      });

    this.api
      .settings()
      .pipe(takeUntilDestroyed())
      .subscribe({ next: (s) => this.settings.set(s), error: () => this.settings.set(null) });

    this.refresh();
  }

  protected refresh(background = false): void {
    this.loadList(background);
    this.loadSummary(background);
    this.loadApiUsers();
    this.loadTrend(background);
    this.responseRequests.next({ value: null, background });
    this.attentionRequests.next({ value: null, background });
    this.alertRequests.next({ value: null, background });
  }

  protected pause(): void {
    this.now.set(Date.now());
    this.pausedAt.set(this.now());
  }

  protected resume(): void {
    this.pausedAt.set(null);
    this.refresh(true);
  }

  protected setFilter(patch: Partial<Filters>): void {
    const before = this.filters();
    const datesChanged =
      (patch.from !== undefined && patch.from !== before.from) || (patch.to !== undefined && patch.to !== before.to);
    // an hour only makes sense on the day it was picked
    const next = { ...before, ...patch, ...(datesChanged ? { hour: null } : {}) };
    this.filters.set(next);
    this.page.set(0);
    this.loadList();
    if (datesChanged) {
      this.loadSummary();
      this.loadApiUsers();
    }
    if (datesChanged || next.provider !== before.provider) this.loadTrend();
  }

  protected setRange(preset: 'today' | 'yesterday' | 'week'): void {
    const now = new Date();
    const day = (offset: number) => isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset));
    const range =
      preset === 'today'
        ? { from: day(0), to: day(0) }
        : preset === 'yesterday'
          ? { from: day(1), to: day(1) }
          : { from: day(6), to: day(0) };
    this.setFilter(range);
  }

  protected setFrom(value: string): void {
    if (!value) return;
    const to = this.filters().to < value ? value : this.filters().to;
    this.setFilter({ from: value, to });
  }

  protected setTo(value: string): void {
    if (!value) return;
    const from = this.filters().from > value ? value : this.filters().from;
    this.setFilter({ from, to: value });
  }

  protected search(event?: Event): void {
    event?.preventDefault();
    this.setFilter({ q: this.searchText().trim() });
  }

  protected toggleProvider(provider: string): void {
    this.setFilter({ provider: this.filters().provider === provider ? '' : provider });
  }

  protected pickProvider(provider: string): void {
    this.setFilter({ provider });
  }

  /** from the trend chart; picking the same hour again clears it */
  protected pickHour(hour: number): void {
    this.setFilter({ hour: this.filters().hour === hour ? null : hour });
  }

  protected showOverdue(): void {
    this.setFilter({ status: 'PENDING', overdue: true });
  }

  protected clearFilters(): void {
    const { from, to } = this.filters();
    this.searchText.set('');
    this.setFilter({ ...defaultFilters(), from, to });
  }

  protected goToPage(page: number): void {
    if (page < 0 || page >= this.totalPages()) return;
    this.page.set(page);
    this.loadList();
  }

  protected select(txn: Txn): void {
    if (this.selected() === txn) return;
    this.selected.set(txn);
    this.detail.set(null);
    this.detailError.set(null);
    this.detailLoading.set(true);
    this.detailRequests.next(txn);
  }

  /** "I'm on it": recorded with the signed-in user, shown to everyone else */
  protected acknowledge(alert: MonitorAlert): void {
    this.ackError.set(null);
    this.api.acknowledgeAlert(alert.id).subscribe({
      next: () => this.alertRequests.next({ value: null, background: false }),
      error: (err: unknown) => this.ackError.set(describe(err)),
    });
  }

  protected closeDetail(): void {
    this.selected.set(null);
    this.detail.set(null);
  }

  protected exportCsv(): void {
    const { page: _page, size: _size, ...query } = this.query();
    this.exporting.set(true);
    this.exportError.set(null);
    this.api.exportCsv(query).subscribe({
      next: (blob) => {
        this.exporting.set(false);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `transactions_${query.from}_${query.to}${query.hour !== null ? `_${pad(query.hour ?? 0)}h` : ''}.csv`;
        a.click();
        URL.revokeObjectURL(url);
      },
      error: (err: unknown) => {
        this.exporting.set(false);
        this.exportError.set(describe(err));
      },
    });
  }

  /** technical rate for a partner chip; null (grey dot) when too few have finished to judge */
  protected providerRate(p: ProviderStat): number | null {
    if (p.success + p.failed - p.customerFailed < MIN_SAMPLE) return null;
    return technicalRate(p.success, p.failed, p.customerFailed, 0);
  }

  protected providerTitle(p: ProviderStat): string {
    const rate = this.providerRate(p);
    return rate === null
      ? `${p.provider}: too few finished transactions to judge`
      : `${p.provider}: ${rate}% technical success, ${p.failed} failed (${p.customerFailed} by the customer)`;
  }

  /** same lines as the trend chart: red below the alert rate, amber just above it */
  protected health(rate: number | null): 'ok' | 'warn' | 'bad' | 'none' {
    if (rate === null) return 'none';
    return rate >= ALERT_RATE + 2 ? 'ok' : rate >= ALERT_RATE ? 'warn' : 'bad';
  }

  protected hourLabel(hour: number): string {
    return `${pad(hour)}:00–${pad(hour + 1)}:00`;
  }

  protected pendingMinutes(txn: Txn): number | null {
    if (txn.status !== 'PENDING') return null;
    return Math.max(0, Math.floor((this.now() - Date.parse(txn.reqTime)) / 60_000));
  }

  protected isOverdue(txn: Txn): boolean {
    const minutes = this.pendingMinutes(txn);
    return minutes !== null && minutes >= OVERDUE_MINUTES;
  }

  protected selectedPendingMinutes(): number | null {
    const t = this.selected();
    return t ? this.pendingMinutes(t) : null;
  }

  private query(): TxnQuery {
    const f = this.filters();
    return { ...f, page: this.page(), size: PAGE_SIZE };
  }

  private loadList(background = false): void {
    if (!background) this.loading.set(true);
    this.listRequests.next({ value: this.query(), background });
  }

  private loadSummary(background = false): void {
    const { from, to } = this.filters();
    this.summaryRequests.next({ value: { from, to }, background });
  }

  private loadApiUsers(): void {
    const { from, to } = this.filters();
    this.apiUserRequests.next({ from, to });
  }

  /** the hourly chart is for one day only */
  private loadTrend(background = false): void {
    const { from, provider } = this.filters();
    if (!this.singleDay()) {
      this.trend.set(null);
      this.trendError.set(null);
      return;
    }
    this.trendRequests.next({ value: { date: from, provider }, background });
  }
}

function defaultFilters(): Filters {
  const today = isoDay(new Date());
  return { from: today, to: today, source: '', status: '', provider: '', q: '', overdue: false, hour: null, apiUser: '' };
}

function technicalRate(success: number, failed: number, customerFailed: number, reversed: number): number | null {
  const finished = success + (failed - customerFailed) + reversed;
  return finished > 0 ? Math.round((success * 1000) / finished) / 10 : null;
}

function monthsAgo(months: number): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() - months, now.getDate());
}

function weekday(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short' });
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** yyyy-MM-dd in the browser's local time zone */
export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function asLoaded<T>() {
  return (source: import('rxjs').Observable<T>) =>
    source.pipe(
      map((value): Loaded<T> => ({ ok: true, value })),
      catchError((err: unknown) => of<Loaded<T>>({ ok: false, error: describe(err) })),
    );
}

function describe(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof HttpErrorResponse) {
    if (err.status === 0) return 'Could not reach the server. Check your connection and try again.';
    if (err.status === 403) return "Your role doesn't have access to the transaction monitor.";
    if (err.status === 504 || err.status === 408) return 'The search took too long. Narrow the date range or add a filter.';
    return `The server returned an error (${err.status}).`;
  }
  return 'Something went wrong. Try again.';
}
