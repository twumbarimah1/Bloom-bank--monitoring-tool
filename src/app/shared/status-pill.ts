import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { TxnStatus } from '../core/models';

@Component({
  selector: 'app-status-pill',
  template: `<span [class]="'pill pill-' + status().toLowerCase()">{{ status() }}</span>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatusPill {
  readonly status = input.required<TxnStatus>();
}
