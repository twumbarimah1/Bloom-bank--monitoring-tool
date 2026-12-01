import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { Attention, AttentionItem, SOURCE_LABELS, Txn } from '../../core/models';
import { STAGE_LABELS } from './txn-detail';

type Kind = 'NEEDS_REFUND' | 'STUCK';

/**
 * Payments that need someone (phase 2, from the recorded steps): debited but failed and
 * not refunded, and payments waiting too long at the debit or partner step.
 */
@Component({
  selector: 'app-attention',
  imports: [DatePipe, DecimalPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let a = attention();
    <div class="panel-head">
      <h2 class="panel-title">Needs attention</h2>
      <span class="muted small">last {{ a.days }} days, from the recorded steps</span>
    </div>
    <div class="seg attention-tabs" role="tablist" aria-label="Attention lists">
      <button type="button" role="tab" [class.on]="kind() === 'NEEDS_REFUND'" [attr.aria-selected]="kind() === 'NEEDS_REFUND'"
              (click)="kind.set('NEEDS_REFUND')">
        Needs refund <span class="count" [class.count-bad]="a.needsRefund.length > 0">{{ a.needsRefund.length }}</span>
      </button>
      <button type="button" role="tab" [class.on]="kind() === 'STUCK'" [attr.aria-selected]="kind() === 'STUCK'"
              (click)="kind.set('STUCK')">
        Stuck over {{ a.stuckMinutes }} min <span class="count" [class.count-warn]="a.stuck.length > 0">{{ a.stuck.length }}</span>
      </button>
    </div>
    <p class="muted small">
      @if (kind() === 'NEEDS_REFUND') {
        The customer was debited, the payment then failed, and no refund is recorded. Refund these by hand.
      } @else {
        Debited or sent to the partner, and no final answer for {{ a.stuckMinutes }} minutes or more.
      }
    </p>
    @if (items().length === 0) {
      <p class="attention-empty">Nothing here.</p>
    } @else {
      <div class="table-scroll">
        <table class="grid grid-compact">
          <thead>
            <tr><th>Last step</th><th>Since</th><th>Type</th><th>Partner</th><th>Reference</th><th>Account</th><th class="num">Amount</th></tr>
          </thead>
          <tbody>
            @for (i of items(); track i.transaction.source + i.transaction.txnRef) {
              <tr (click)="picked.emit(i.transaction)" tabindex="0" (keydown.enter)="picked.emit(i.transaction)">
                <td>{{ stageLabel(i.lastStage) }}@if (i.lastOutcome === 'ERROR') { <span class="outcome outcome-error">error</span> }</td>
                <td class="mono">{{ i.lastAt | date: 'dd MMM HH:mm' }}</td>
                <td>{{ sourceLabels[i.transaction.source] }}</td>
                <td>{{ i.transaction.provider }}</td>
                <td class="mono">{{ i.transaction.txnRef }}</td>
                <td class="mono">{{ i.transaction.account || '—' }}</td>
                <td class="num">{{ i.transaction.ccy }} {{ i.transaction.amount | number: '1.2-2' }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  `,
})
export class AttentionPanel {
  readonly attention = input.required<Attention>();
  readonly picked = output<Txn>();

  protected readonly sourceLabels = SOURCE_LABELS;
  protected readonly kind = signal<Kind>('NEEDS_REFUND');
  protected readonly items = computed<AttentionItem[]>(() =>
    this.kind() === 'NEEDS_REFUND' ? this.attention().needsRefund : this.attention().stuck,
  );

  protected stageLabel(stage: string): string {
    return STAGE_LABELS[stage] ?? stage;
  }
}
