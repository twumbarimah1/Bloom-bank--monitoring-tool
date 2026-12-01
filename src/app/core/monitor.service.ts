import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { from, map, Observable, of, OperatorFunction, switchMap } from 'rxjs';

import { environment } from '../../environments/environment';
import {
  ApiResponse,
  Attention,
  MonitorAlerts,
  DateRange,
  MonitorSettings,
  ResponseTimes,
  TxnDetail,
  TxnPage,
  TxnQuery,
  TxnSource,
  TxnSummary,
  TxnTrend,
} from './models';

export class ApiError extends Error {
  constructor(
    readonly errCode: number,
    message: string,
  ) {
    super(message);
  }
}

/** Client for the read-only admin-service endpoints over VW_TXN_MONITOR. */
@Injectable({ providedIn: 'root' })
export class MonitorService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiBase}/admin/monitor`;

  settings(): Observable<MonitorSettings> {
    return this.http.get<ApiResponse<MonitorSettings>>(`${this.base}/settings`).pipe(unwrap());
  }

  summary(range: DateRange): Observable<TxnSummary> {
    return this.http
      .get<ApiResponse<TxnSummary>>(`${this.base}/summary`, { params: toParams(range) })
      .pipe(unwrap());
  }

  transactions(query: TxnQuery): Observable<TxnPage> {
    return this.http
      .get<ApiResponse<TxnPage>>(`${this.base}/transactions`, { params: toParams(query) })
      .pipe(unwrap());
  }

  /** open partner alerts and those closed in the last day */
  alerts(): Observable<MonitorAlerts> {
    return this.http.get<ApiResponse<MonitorAlerts>>(`${this.base}/alerts`).pipe(unwrap());
  }

  /** records that the signed-in user is handling the alert */
  acknowledgeAlert(id: number): Observable<unknown> {
    return this.http.post<ApiResponse<unknown>>(`${this.base}/alerts/${id}/ack`, null).pipe(unwrap());
  }

  /** stuck payments and payments that need a refund, from the recorded steps (phase 2) */
  attention(): Observable<Attention> {
    return this.http.get<ApiResponse<Attention>>(`${this.base}/attention`).pipe(unwrap());
  }

  /** API clients that sent transactions in the range (fills the API user filter) */
  apiUsers(range: DateRange): Observable<string[]> {
    return this.http
      .get<ApiResponse<string[]>>(`${this.base}/api-users`, { params: toParams(range) })
      .pipe(unwrap());
  }

  /** hourly totals for a day next to the same weekday last week */
  trend(date: string, provider?: string): Observable<TxnTrend> {
    return this.http
      .get<ApiResponse<TxnTrend>>(`${this.base}/trend`, { params: toParams({ date, provider }) })
      .pipe(unwrap());
  }

  /** response time per partner over the last few minutes, against its usual level */
  responseTimes(): Observable<ResponseTimes> {
    return this.http.get<ApiResponse<ResponseTimes>>(`${this.base}/response-times`).pipe(unwrap());
  }

  detail(source: TxnSource, txnRef: string): Observable<TxnDetail> {
    const url = `${this.base}/transactions/${source}/${encodeURIComponent(txnRef)}`;
    return this.http.get<ApiResponse<TxnDetail>>(url).pipe(unwrap());
  }

  /**
   * Same filters as the list, without paging; the server caps the row count.
   * A refused export comes back as the JSON envelope instead of a file, which
   * is turned into an ApiError here.
   */
  exportCsv(query: Omit<TxnQuery, 'page' | 'size'>): Observable<Blob> {
    return this.http
      .get(`${this.base}/transactions/export`, { params: toParams(query), responseType: 'blob' })
      .pipe(
        switchMap((blob) =>
          blob.type.includes('json')
            ? from(blob.text()).pipe(
                map((text) => {
                  const res = JSON.parse(text) as ApiResponse<unknown>;
                  throw new ApiError(res.errCode, res.errMsg || 'The export was refused');
                }),
              )
            : of(blob),
        ),
      );
  }
}

export function toParams(values: object): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '' || value === false) {
      continue;
    }
    params = params.set(key, String(value));
  }
  return params;
}

function unwrap<T>(): OperatorFunction<ApiResponse<T>, T> {
  return map((res) => {
    if (res.errCode !== 0) {
      throw new ApiError(res.errCode, res.errMsg || 'The server returned an error');
    }
    return res.result;
  });
}
