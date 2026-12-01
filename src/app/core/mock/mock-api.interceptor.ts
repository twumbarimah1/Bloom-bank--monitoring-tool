import { HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { delay, map, of } from 'rxjs';

import { environment } from '../../../environments/environment';
import {
  ApiResponse,
  DEFAULT_MAX_MONTHS,
  LoginResult,
  MonitorSettings,
  OUT_OF_WINDOW_CODE,
  TxnQuery,
  TxnSource,
} from '../models';
import { acknowledgeAlert, alertsOf, apiUsersOf, attentionOf, detailOf, filterRows, pageOf, responseTimesOf, sampleRows, summarize, toCsv, trendOf } from './mock-data';

/** Answers /admin/* from sample data when environment.useMockApi is on. */
export const mockApiInterceptor: HttpInterceptorFn = (req, next) => {
  if (!environment.useMockApi) {
    return next(req);
  }

  const url = new URL(req.urlWithParams, 'http://mock');
  const path = url.pathname;
  const p = (name: string) => url.searchParams.get(name) ?? '';
  const query: TxnQuery = {
    from: p('from'),
    to: p('to'),
    source: p('source') as TxnQuery['source'],
    status: p('status') as TxnQuery['status'],
    provider: p('provider'),
    q: p('q'),
    overdue: p('overdue') === 'true',
    hour: p('hour') === '' ? null : Number(p('hour')),
    apiUser: p('apiUser'),
    page: Number(p('page') || 0),
    size: Number(p('size') || 50),
  };
  const rows = sampleRows();
  const ok = <T>(result: T) =>
    of(new HttpResponse<ApiResponse<T>>({ status: 200, body: { errCode: 0, errMsg: 'Successful', result } })).pipe(
      delay(250),
    );

  // same window rule as admin-service: only the last 3 months
  const now = new Date();
  const earliest = localDay(new Date(now.getFullYear(), now.getMonth() - DEFAULT_MAX_MONTHS, now.getDate()));
  const refused = () =>
    of(
      new HttpResponse({
        status: 200,
        body: {
          errCode: OUT_OF_WINDOW_CODE,
          errMsg: `The monitor only covers the last ${DEFAULT_MAX_MONTHS} months (from ${earliest}). For older transactions, ask the database team to spool them.`,
          result: null,
        },
      }),
    ).pipe(delay(150));
  const isMonitorQuery = path.includes('/admin/monitor/') && !path.endsWith('/settings');
  const oldest = query.from || p('date');
  if (isMonitorQuery && oldest && oldest < earliest) {
    if (path.endsWith('/export')) {
      return refused().pipe(
        map((res) => res.clone({ body: new Blob([JSON.stringify(res.body)], { type: 'application/json' }) })),
      );
    }
    return refused();
  }

  if (path.endsWith('/admin/monitor/settings')) {
    const settings: MonitorSettings = {
      maxMonths: DEFAULT_MAX_MONTHS,
      earliestDate: earliest,
      today: localDay(now),
      overdueMinutes: 15,
      pageSizeMax: 100,
      exportMaxRows: 50_000,
    };
    return ok(settings);
  }
  if (path.endsWith('/admin/doLogin')) {
    const body = req.body as { username?: string };
    const user: LoginResult = {
      username: body.username ?? 'demo',
      fullName: 'Demo User',
      roleName: 'Support',
      email: 'demo@example.com',
      token: 'mock-token',
      permissions: [],
    };
    return ok(user);
  }
  if (path.endsWith('/admin/monitor/alerts')) {
    return ok(alertsOf());
  }
  const ack = path.match(/\/admin\/monitor\/alerts\/(\d+)\/ack$/);
  if (ack && req.method === 'POST') {
    acknowledgeAlert(Number(ack[1]), 'demo');
    return ok(null);
  }
  if (path.endsWith('/admin/monitor/attention')) {
    return ok(attentionOf(rows));
  }
  if (path.endsWith('/admin/monitor/api-users')) {
    return ok(apiUsersOf(rows, query));
  }
  if (path.endsWith('/admin/monitor/trend')) {
    return ok(trendOf(rows, p('date'), p('provider') || undefined));
  }
  if (path.endsWith('/admin/monitor/response-times')) {
    return ok(responseTimesOf(rows));
  }
  if (path.endsWith('/admin/monitor/summary')) {
    return ok(summarize(rows, query));
  }
  if (path.endsWith('/admin/monitor/transactions/export')) {
    const csv = toCsv(filterRows(rows, query).slice(0, 50_000));
    return of(new HttpResponse({ status: 200, body: new Blob([csv], { type: 'text/csv' }) })).pipe(delay(250));
  }
  const detail = path.match(/\/admin\/monitor\/transactions\/([A-Z]+)\/(.+)$/);
  if (detail) {
    const [, source, ref] = detail;
    const txn = rows.find((t) => t.source === (source as TxnSource) && t.txnRef === decodeURIComponent(ref));
    return txn
      ? ok(detailOf(txn))
      : of(new HttpResponse({ status: 200, body: { errCode: 404, errMsg: 'Transaction not found', result: null } }));
  }
  if (path.endsWith('/admin/monitor/transactions')) {
    return ok(pageOf(filterRows(rows, query), query.page, query.size));
  }
  return next(req);
};

function localDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
