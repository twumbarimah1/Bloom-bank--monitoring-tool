import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import { ResponseState, ResponseTimes } from '../../core/models';

const STATE_LABELS: Record<ResponseState, string> = {
  NORMAL: 'Normal',
  SLOWER: 'Slower',
  SLOW: 'Slow',
  NO_BASELINE: 'No history',
  LOW_VOLUME: 'Too few',
};

/** Response time per partner over the last few minutes, against its usual level. */
@Component({
  selector: 'app-response-times',
  imports: [DecimalPipe],
  template: `
    <h2 class="panel-title">
      Response time by partner <span class="muted">· last {{ times().windowMinutes }} min</span>
    </h2>
    @if (times().partners.length) {
      <div class="table-scroll">
        <table class="grid grid-compact">
          <thead>
            <tr><th>Partner</th><th class="num">Typical</th><th class="num">Slowest 5%</th><th class="num">Usual slowest 5%</th><th>State</th></tr>
          </thead>
          <tbody>
            @for (p of times().partners; track p.provider) {
              <tr (click)="picked.emit(p.provider)" (keydown.enter)="picked.emit(p.provider)" tabindex="0"
                  [attr.aria-label]="p.provider + ': ' + label(p.state) + '. Show this partner.'">
                <td>{{ p.provider }} <span class="muted small">{{ p.count | number }}</span></td>
                <td class="num">{{ secs(p.typicalSeconds) }}</td>
                <td class="num">{{ secs(p.p95Seconds) }}</td>
                <td class="num muted">{{ secs(p.usualP95Seconds) }}</td>
                <td><span [class]="'pill pill-rt-' + p.state.toLowerCase()">{{ label(p.state) }}</span></td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    } @else {
      <p class="muted small">No partner has answered in the last {{ times().windowMinutes }} minutes.</p>
    }
    <p class="muted small">
      Time from our request to the partner's answer (for mobile money, the callback).
      “Usual” is the same weekday and hour over the last {{ times().baselineWeeks }} week{{ times().baselineWeeks === 1 ? '' : 's' }}.
      Slow means the slowest 5% take 3× longer than usual.
    </p>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResponseTimesPanel {
  readonly times = input.required<ResponseTimes>();
  readonly picked = output<string>();

  protected label(state: ResponseState): string {
    return STATE_LABELS[state] ?? state;
  }

  protected secs(value: number | null): string {
    if (value === null) return '—';
    return value < 10 ? `${value.toFixed(1)} s` : `${Math.round(value)} s`;
  }
}
