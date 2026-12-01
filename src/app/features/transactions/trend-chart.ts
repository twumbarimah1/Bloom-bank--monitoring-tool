import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';

import { ALERT_RATE, MIN_SAMPLE, TrendPoint, TxnTrend } from '../../core/models';

type Metric = 'rate' | 'volume';

interface Plotted {
  hour: number;
  x: number;
  y: number;
  value: number;
  point: TrendPoint;
  low: boolean;
}

// drawing area inside the 1000 x 280 viewBox
const W = 1000;
const H = 280;
const LEFT = 56;
const RIGHT = 16;
const TOP = 16;
const BOTTOM = 36;

/**
 * Hourly technical success rate (or volume) for a day, drawn over the same weekday
 * a week earlier. Clicking or pressing Enter on a point picks that hour.
 */
@Component({
  selector: 'app-trend-chart',
  imports: [DatePipe],
  templateUrl: './trend-chart.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TrendChart {
  readonly trend = input.required<TxnTrend>();
  /** the hour the table is filtered to, if any */
  readonly selectedHour = input<number | null>(null);
  readonly hourPicked = output<number>();

  protected readonly metric = signal<Metric>('rate');
  protected readonly alertRate = ALERT_RATE;
  protected readonly width = W;
  protected readonly height = H;
  protected readonly left = LEFT;
  protected readonly plotRight = W - RIGHT;
  protected readonly plotBottom = H - BOTTOM;

  protected readonly xLabels = [0, 3, 6, 9, 12, 15, 18, 21].map((h) => ({ x: x(h), label: `${pad(h)}:00` }));

  /** y range: volume from 0; rate from just under the lowest value (or the alert line) up to 100% */
  protected readonly yRange = computed(() => {
    const t = this.trend();
    const values = [...t.hours, ...t.compare].map((p) => this.valueOf(p)).filter((v): v is number => v !== null);
    if (this.metric() === 'volume') {
      return { min: 0, max: niceCeil(Math.max(10, ...values) * 1.1) };
    }
    // 5 equal whole-number steps down from 100%, deep enough for the lowest value
    const step = Math.ceil((100 - Math.min(ALERT_RATE, ...values) + 1) / 5);
    return { min: Math.max(0, 100 - step * 5), max: 100 };
  });

  protected readonly yTicks = computed(() => {
    const { min, max } = this.yRange();
    return Array.from({ length: 6 }, (_, i) => {
      const value = min + ((max - min) * i) / 5;
      return { y: this.y(value), label: this.metric() === 'rate' ? `${round1(value)}%` : String(Math.round(value)) };
    });
  });

  protected readonly today = computed(() => this.plot(this.trend().hours));
  protected readonly lastWeek = computed(() => this.plot(this.trend().compare));
  protected readonly todayPath = computed(() => path(this.today()));
  protected readonly lastWeekPath = computed(() => path(this.lastWeek()));
  protected readonly alertY = computed(() => this.y(ALERT_RATE));
  protected readonly nowX = computed(() => {
    const h = this.trend().currentHour;
    return h === null ? null : x(h);
  });
  protected readonly selectedX = computed(() => {
    const h = this.selectedHour();
    return h === null ? null : x(h);
  });
  protected readonly hasData = computed(() => this.trend().hours.some((p) => p.total > 0));

  /** worst hour below the alert line, to call out in words as well as colour */
  protected readonly worst = computed(() => {
    if (this.metric() !== 'rate') return null;
    const low = this.today().filter((p) => p.low);
    return low.length ? low.reduce((a, b) => (b.value < a.value ? b : a)) : null;
  });

  protected readonly summary = computed(() => {
    const t = this.trend();
    const label = this.metric() === 'rate' ? 'technical success rate' : 'transactions';
    const points = this.today().map((p) => `${pad(p.hour)}:00 ${this.format(p.value)}`).join(', ');
    return `Hourly ${label} on ${t.date}${t.compareDate ? ` against ${t.compareDate}` : ''}: ${points || 'no data'}.`;
  });

  protected setMetric(metric: Metric): void {
    this.metric.set(metric);
  }

  protected pick(hour: number): void {
    this.hourPicked.emit(hour);
  }

  protected format(value: number): string {
    return this.metric() === 'rate' ? `${round1(value)}%` : value.toLocaleString();
  }

  protected tooltip(p: Plotted): string {
    const rate = p.point.technicalRate === null ? 'nothing finished' : `${p.point.technicalRate}% technical success`;
    return `${pad(p.hour)}:00–${pad(p.hour + 1)}:00 · ${p.point.total.toLocaleString()} transactions · ${rate}`;
  }

  private valueOf(p: TrendPoint): number | null {
    return this.metric() === 'rate' ? p.technicalRate : p.total;
  }

  private y(value: number): number {
    const { min, max } = this.yRange();
    const clamped = Math.min(max, Math.max(min, value));
    return TOP + ((max - clamped) / (max - min || 1)) * (H - TOP - BOTTOM);
  }

  private plot(points: TrendPoint[]): Plotted[] {
    const out: Plotted[] = [];
    for (const p of points) {
      const value = this.valueOf(p);
      if (value === null) continue;
      // a low rate on a handful of transactions isn't flagged (three failures out of five at 02:00 isn't an outage)
      const finished = p.success + p.failed - p.customerFailed + p.reversed;
      const low = this.metric() === 'rate' && value < ALERT_RATE && finished >= MIN_SAMPLE;
      out.push({ hour: p.hour, x: x(p.hour), y: this.y(value), value, point: p, low });
    }
    return out;
  }
}

function x(hour: number): number {
  return LEFT + (hour / 23) * (W - LEFT - RIGHT);
}

/** line through the points, broken where an hour has no value */
function path(points: Plotted[]): string {
  let d = '';
  let prev: number | null = null;
  for (const p of points) {
    d += `${prev !== null && p.hour === prev + 1 ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)} `;
    prev = p.hour;
  }
  return d.trim();
}

function niceCeil(n: number): number {
  const step = 10 ** Math.floor(Math.log10(n));
  return Math.ceil(n / step) * step;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}
