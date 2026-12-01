import { Txn } from '../models';
import { acknowledgeAlert, alertsOf, apiUsersOf, attentionOf, detailOf, filterRows, pageOf, percentile, responseTimesOf, summarize, toCsv, trendOf } from './mock-data';

const NOW = new Date(2026, 10, 4, 12, 0, 0);

function txn(partial: Partial<Txn>): Txn {
  return {
    source: 'TRANSFER',
    txnRef: 'TRF1',
    guid: null,
    txnType: null,
    provider: 'CORE',
    channel: null,
    apiUser: null,
    account: '0012****4471',
    counterparty: null,
    amount: 100,
    ccy: 'GMD',
    status: 'SUCCESS',
    coreRef: null,
    partnerRef: null,
    errCode: null,
    errMsg: null,
    reqTime: new Date(2026, 10, 4, 11, 0).toISOString(),
    respTime: null,
    ...partial,
  };
}

const rows: Txn[] = [
  txn({ txnRef: 'A', status: 'SUCCESS', amount: 100 }),
  txn({ txnRef: 'B', status: 'FAILED', provider: 'MTN', source: 'MOMO', errCode: '51' }),
  // pending for 5 minutes: not overdue
  txn({ txnRef: 'C', status: 'PENDING', provider: 'MTN', source: 'MOMO', reqTime: new Date(2026, 10, 4, 11, 55).toISOString() }),
  // pending for 60 minutes: overdue
  txn({ txnRef: 'D', status: 'PENDING', provider: 'MTN', source: 'MOMO' }),
  txn({ txnRef: 'E', status: 'SUCCESS', ccy: 'USD', amount: 20, provider: 'THUNES', source: 'THUNES' }),
  // yesterday
  txn({ txnRef: 'F', reqTime: new Date(2026, 10, 3, 9, 0).toISOString() }),
];

describe('mock data', () => {
  const today = { from: '2026-11-04', to: '2026-11-04' };

  it('filters by the inclusive local date range', () => {
    expect(filterRows(rows, today, NOW).map((t) => t.txnRef)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(filterRows(rows, { from: '2026-11-03', to: '2026-11-03' }, NOW).map((t) => t.txnRef)).toEqual(['F']);
  });

  it('treats only pendings older than 15 minutes as overdue', () => {
    expect(filterRows(rows, { ...today, overdue: true }, NOW).map((t) => t.txnRef)).toEqual(['D']);
  });

  it('searches reference and account case-insensitively', () => {
    expect(filterRows(rows, { ...today, q: 'e' }, NOW).map((t) => t.txnRef)).toEqual(['E']);
    expect(filterRows(rows, { ...today, q: '4471' }, NOW)).toHaveLength(5);
  });

  it('summarises counts, overdue pendings and successful value per currency', () => {
    const s = summarize(rows, today, NOW);
    expect([s.total, s.success, s.failed, s.pending, s.pendingOverdue]).toEqual([5, 2, 1, 2, 1]);
    expect(s.byCurrency).toEqual([
      { ccy: 'GMD', amount: 100, count: 1 },
      { ccy: 'USD', amount: 20, count: 1 },
    ]);
    expect(s.byProvider[0]).toEqual({ provider: 'MTN', total: 3, success: 0, failed: 1, pending: 2, customerFailed: 1 });
    expect(s.customerFailed).toBe(1);
  });

  it('pages without losing the total', () => {
    const page = pageOf(rows, 1, 4);
    expect(page.content.map((t) => t.txnRef)).toEqual(['E', 'F']);
    expect(page.totalElements).toBe(6);
  });

  it('quotes CSV values that contain commas or quotes', () => {
    const csv = toCsv([txn({ errMsg: 'Bad "ref", retry' })]);
    expect(csv.split('\n')[1]).toContain('"Bad ""ref"", retry"');
  });

  it('narrows a day to one hour', () => {
    expect(filterRows(rows, { ...today, hour: 11 }, NOW).map((t) => t.txnRef)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(filterRows(rows, { ...today, hour: 9 }, NOW)).toHaveLength(0);
  });

  it('builds the hourly trend up to now, leaving customer errors out of the technical rate', () => {
    const t = trendOf(rows, '2026-11-04', undefined, NOW);
    expect(t.currentHour).toBe(12);
    expect(t.hours).toHaveLength(13);
    const eleven = t.hours[11];
    expect([eleven.total, eleven.success, eleven.failed, eleven.customerFailed, eleven.pending]).toEqual([5, 2, 1, 1, 2]);
    // 2 successes out of 2 finished once the customer's failure is left out
    expect(eleven.technicalRate).toBe(100);
    expect(t.compareDate).toBe('2026-10-28');
  });

  it('judges response times against the same hour last week', () => {
    const at = (h: number, m: number) => new Date(2026, 10, 4, h, m).toISOString();
    const slow = (i: number) => txn({ txnRef: `S${i}`, provider: 'MTN', reqTime: at(11, 30 + i), respTime: new Date(Date.parse(at(11, 30 + i)) + 40_000).toISOString() });
    // same hour a week earlier: Wed 28 Oct (JS months count from 0)
    const lastWeek = (m: number) => new Date(2026, 9, 28, 12, m).toISOString();
    const usual = (i: number) => txn({ txnRef: `U${i}`, provider: 'MTN', reqTime: lastWeek(i), respTime: new Date(Date.parse(lastWeek(i)) + 5_000).toISOString() });
    const r = responseTimesOf([...[0, 1, 2, 3, 4, 5].map(slow), ...[0, 1, 2].map(usual)], NOW);
    expect(r.partners).toEqual([
      { provider: 'MTN', count: 6, typicalSeconds: 40, p95Seconds: 40, usualP95Seconds: 5, state: 'SLOW' },
    ]);
  });

  it('interpolates percentiles like Oracle', () => {
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(percentile([10], 0.95)).toBe(10);
  });

  it('filters on the exact API user and lists the users in the range', () => {
    const withUsers = [
      ...rows,
      txn({ txnRef: 'G', apiUser: 'PAYLINK' }),
      txn({ txnRef: 'H', apiUser: 'REMITCO' }),
      txn({ txnRef: 'I', apiUser: 'PAYLINK' }),
      // yesterday: outside a today-only range
      txn({ txnRef: 'J', apiUser: 'OLDCLIENT', reqTime: new Date(2026, 10, 3, 9, 0).toISOString() }),
    ];
    const today = { from: '2026-11-04', to: '2026-11-04' };
    expect(filterRows(withUsers, { ...today, apiUser: 'PAYLINK' }, NOW).map((t) => t.txnRef)).toEqual(['G', 'I']);
    expect(filterRows(withUsers, { ...today, apiUser: 'paylink' }, NOW)).toEqual([]);
    expect(apiUsersOf(withUsers, today, NOW)).toEqual(['PAYLINK', 'REMITCO']);
  });

  it('puts the API user in the CSV after the channel', () => {
    const header = toCsv([txn({ apiUser: 'PAYLINK' })]).split('\n')[0].split(',');
    expect(header.indexOf('apiUser')).toBe(header.indexOf('channel') + 1);
  });

  it('lists debited-but-failed bills as needs refund, refunded airtime not at all', () => {
    const failedBill = txn({ txnRef: 'B1', source: 'BILL', provider: 'GAMSWITCH', status: 'FAILED', coreRef: 'FT1', errCode: '91' });
    const failedAirtime = txn({ txnRef: 'A1', source: 'AIRTIME', provider: 'GAMSWITCH', status: 'FAILED', coreRef: 'FT2' });
    const customerError = txn({ txnRef: 'C1', status: 'FAILED', coreRef: null, errCode: '51' });
    const a = attentionOf([failedBill, failedAirtime, customerError], NOW);
    expect(a.needsRefund.map((i) => i.transaction.txnRef)).toEqual(['B1']);
    expect(a.needsRefund[0].lastStage).toBe('FAILED');
    expect(a.stuck).toEqual([]);
    expect(a.stuckMinutes).toBe(10);
  });

  it('lists a payment waiting at the partner for over 10 minutes as stuck', () => {
    const waiting = txn({ txnRef: 'P3', source: 'BILL', provider: 'NAWEC', status: 'PENDING', coreRef: 'FT3',
      reqTime: new Date(2026, 10, 4, 11, 30).toISOString() });
    const fresh = txn({ txnRef: 'P4', source: 'BILL', provider: 'NAWEC', status: 'PENDING', coreRef: 'FT4',
      reqTime: new Date(2026, 10, 4, 11, 58).toISOString() });
    const a = attentionOf([waiting, fresh], NOW);
    expect(a.stuck.map((i) => i.transaction.txnRef)).toEqual(['P3']);
    expect(a.stuck[0].lastOutcome).toBe('WAITING');
  });

  it('records steps with an outcome for the sources the services record', () => {
    const d = detailOf(txn({ txnRef: 'T1', source: 'BILL', provider: 'NAWEC', status: 'SUCCESS', coreRef: 'FT9' }));
    expect(d.events.map((e) => `${e.stage}:${e.outcome}`)).toEqual([
      'RECEIVED:OK', 'CORE_DEBITED:OK', 'SENT_TO_PARTNER:OK', 'PARTNER_CONFIRMED:OK', 'COMPLETED:OK']);
    expect(detailOf(txn({ source: 'PAPSS' })).events).toEqual([]);
  });

  it('sample alerts follow the MTN incident and remember who acknowledged', () => {
    const open = alertsOf(NOW).alerts.filter((a) => a.status === 'OPEN');
    expect(open.map((a) => `${a.rule}|${a.provider}`)).toEqual(['RATE_DROP|MTN', 'SLOW_PARTNER|MTN']);
    expect(acknowledgeAlert(3, 'ops1', NOW)).toBe(true);
    expect(acknowledgeAlert(3, 'ops2', NOW)).toBe(false);
    expect(alertsOf(NOW).alerts.find((a) => a.id === 3)?.ackBy).toBe('ops1');
  });
});
