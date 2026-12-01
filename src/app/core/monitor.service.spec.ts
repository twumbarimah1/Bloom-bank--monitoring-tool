import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { ApiError, MonitorService, toParams } from './monitor.service';

describe('MonitorService', () => {
  let service: MonitorService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(MonitorService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('sends only the filters that are set', () => {
    service
      .transactions({ from: '2026-11-04', to: '2026-11-04', source: '', status: 'FAILED', q: '', overdue: false, page: 0, size: 50 })
      .subscribe();

    const req = http.expectOne((r) => r.url === '/admin/monitor/transactions');
    expect(req.request.params.keys().sort()).toEqual(['from', 'page', 'size', 'status', 'to']);
    expect(req.request.params.get('page')).toBe('0');
    req.flush({ errCode: 0, errMsg: 'Successful', result: { content: [], page: 0, size: 50, totalElements: 0 } });
  });

  it('unwraps the result on errCode 0', () => {
    let total = -1;
    service.transactions({ from: 'a', to: 'b', page: 0, size: 50 }).subscribe((p) => (total = p.totalElements));
    http.expectOne(() => true).flush({ errCode: 0, errMsg: 'Successful', result: { content: [], page: 0, size: 50, totalElements: 7 } });
    expect(total).toBe(7);
  });

  it('turns a non-zero errCode into an ApiError', () => {
    let error: unknown;
    service.summary({ from: 'a', to: 'b' }).subscribe({ error: (e) => (error = e) });
    http.expectOne(() => true).flush({ errCode: 2326, errMsg: 'Date range too wide', result: null });
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).toBe('Date range too wide');
  });

  it('url-encodes the reference in the detail call', () => {
    service.detail('TRANSFER', 'A/B 1').subscribe();
    http.expectOne('/admin/monitor/transactions/TRANSFER/A%2FB%201').flush({ errCode: 0, errMsg: '', result: {} });
  });

  it('reads the monitor window from /settings', () => {
    let earliest = '';
    service.settings().subscribe((s) => (earliest = s.earliestDate));
    http.expectOne('/admin/monitor/settings').flush({
      errCode: 0,
      errMsg: 'Successful',
      result: { maxMonths: 3, earliestDate: '2026-08-04', today: '2026-11-04', overdueMinutes: 15, pageSizeMax: 100, exportMaxRows: 50000 },
    });
    expect(earliest).toBe('2026-08-04');
  });

  it('turns a refused export (JSON instead of CSV) into an ApiError with the server message', async () => {
    const result = new Promise<unknown>((resolve) =>
      service.exportCsv({ from: '2026-01-01', to: '2026-01-31' }).subscribe({ next: resolve, error: resolve }),
    );
    const refusal = { errCode: 4101, errMsg: 'ask the database team to spool them', result: null };
    http
      .expectOne((r) => r.url === '/admin/monitor/transactions/export')
      .flush(new Blob([JSON.stringify(refusal)], { type: 'application/json' }));

    const error = await result;
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).errCode).toBe(4101);
    expect((error as ApiError).message).toContain('spool');
  });

  it('passes a CSV export through untouched', async () => {
    const result = new Promise<unknown>((resolve) =>
      service.exportCsv({ from: '2026-11-04', to: '2026-11-04' }).subscribe(resolve),
    );
    http.expectOne(() => true).flush(new Blob(['a,b\n1,2'], { type: 'text/csv' }));
    expect(((await result) as Blob).type).toBe('text/csv');
  });

  it('asks for the trend of a day, with the partner only when one is picked', () => {
    service.trend('2026-11-04').subscribe();
    const all = http.expectOne((r) => r.url === '/admin/monitor/trend');
    expect(all.request.params.keys()).toEqual(['date']);
    all.flush({ errCode: 0, errMsg: '', result: {} });

    service.trend('2026-11-04', 'MTN').subscribe();
    expect(http.expectOne((r) => r.url === '/admin/monitor/trend').request.params.get('provider')).toBe('MTN');
  });

  it('asks for the API users of the date range', () => {
    let users: string[] = [];
    service.apiUsers({ from: '2026-11-01', to: '2026-11-04' }).subscribe((u) => (users = u));
    const req = http.expectOne((r) => r.url === '/admin/monitor/api-users');
    expect(req.request.params.get('from')).toBe('2026-11-01');
    expect(req.request.params.get('to')).toBe('2026-11-04');
    req.flush({ errCode: 0, errMsg: '', result: ['PAYLINK', 'REMITCO'] });
    expect(users).toEqual(['PAYLINK', 'REMITCO']);
  });

  it('reads the alerts and acknowledges one with a POST', () => {
    let silent = false;
    service.alerts().subscribe((a) => (silent = !a.send));
    http.expectOne('/admin/monitor/alerts').flush({ errCode: 0, errMsg: '', result: { enabled: true, send: false, alerts: [], generatedAt: '' } });
    expect(silent).toBe(true);

    service.acknowledgeAlert(3).subscribe();
    const req = http.expectOne('/admin/monitor/alerts/3/ack');
    expect(req.request.method).toBe('POST');
    req.flush({ errCode: 0, errMsg: '', result: null });
  });

  it('reads the attention lists', () => {
    let refunds = -1;
    service.attention().subscribe((a) => (refunds = a.needsRefund.length));
    http.expectOne('/admin/monitor/attention').flush({
      errCode: 0, errMsg: '', result: { stuckMinutes: 10, days: 7, stuck: [], needsRefund: [], generatedAt: '' } });
    expect(refunds).toBe(0);
  });

  it('sends the API user filter as apiUser', () => {
    service.transactions({ from: '2026-11-04', to: '2026-11-04', apiUser: 'PAYLINK', page: 0, size: 50 }).subscribe();
    expect(http.expectOne(() => true).request.params.get('apiUser')).toBe('PAYLINK');
  });

  it('sends hour 0 (midnight) rather than dropping it', () => {
    service.transactions({ from: '2026-11-04', to: '2026-11-04', hour: 0, page: 0, size: 50 }).subscribe();
    expect(http.expectOne(() => true).request.params.get('hour')).toBe('0');
  });

  it('reads response times', () => {
    let state = '';
    service.responseTimes().subscribe((r) => (state = r.partners[0].state));
    http.expectOne('/admin/monitor/response-times').flush({
      errCode: 0,
      errMsg: '',
      result: { windowMinutes: 15, baselineWeeks: 4, from: '', to: '', generatedAt: '',
        partners: [{ provider: 'MTN', count: 120, typicalSeconds: 4.2, p95Seconds: 48, usualP95Seconds: 9, state: 'SLOW' }] },
    });
    expect(state).toBe('SLOW');
  });

  it('toParams skips empty values but keeps zero', () => {
    const params = toParams({ a: '', b: undefined, c: null, d: false, e: 0, f: true });
    expect(params.keys()).toEqual(['e', 'f']);
  });
});
