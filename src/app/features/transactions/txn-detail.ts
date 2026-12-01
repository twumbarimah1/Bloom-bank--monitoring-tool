import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';

import { PROBLEM_STATUSES, SOURCE_LABELS, Txn, TxnDetail } from '../../core/models';
import { StatusPill } from '../../shared/status-pill';

/** stage names as recorded by core's TxnEventPublisher (PHASE2-DESIGN.md 1.2) */
export const STAGE_LABELS: Record<string, string> = {
  RECEIVED: 'Received',
  CORE_DEBITED: 'Debited in core',
  FEE_DEBITED: 'Fee debited',
  SENT_TO_PARTNER: 'Sent to partner',
  PARTNER_ACCEPTED: 'Partner accepted, waiting',
  PARTNER_CONFIRMED: 'Partner answered',
  FALLBACK: 'Switched partner',
  CORE_CREDITED: 'Credited in core',
  REVERSAL_STARTED: 'Refund started',
  REVERSED: 'Refunded',
  COMPLETED: 'Completed',
  FAILED: 'Failed',
};

@Component({
  selector: 'app-txn-detail',
  imports: [DatePipe, DecimalPipe, StatusPill],
  templateUrl: './txn-detail.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TxnDetailPanel {
  /** the row that was clicked; shown straight away while the detail loads */
  readonly txn = input.required<Txn>();
  readonly detail = input<TxnDetail | null>(null);
  readonly loading = input(false);
  readonly error = input<string | null>(null);
  readonly pendingMinutes = input<number | null>(null);
  readonly closed = output<void>();

  protected readonly sourceLabels = SOURCE_LABELS;
  protected readonly copied = signal<string | null>(null);
  protected readonly isProblem = computed(() => PROBLEM_STATUSES.includes(this.txn().status));

  protected stageLabel(stage: string): string {
    return STAGE_LABELS[stage] ?? stage;
  }

  /** time since the previous step, e.g. "+1.2 s"; empty for the first */
  protected gap(index: number): string {
    const events = this.detail()?.events ?? [];
    if (index === 0 || !events[index - 1]) return '';
    const ms = Date.parse(events[index].at) - Date.parse(events[index - 1].at);
    if (!(ms >= 0)) return '';
    if (ms < 1000) return `+${ms} ms`;
    if (ms < 60_000) return `+${(ms / 1000).toFixed(1)} s`;
    return `+${Math.round(ms / 60_000)} min`;
  }

  protected copy(label: string, value: string | null): void {
    if (!value) return;
    navigator.clipboard?.writeText(value).then(
      () => {
        this.copied.set(label);
        setTimeout(() => this.copied.set(null), 1500);
      },
      () => this.copied.set(null),
    );
  }
}
