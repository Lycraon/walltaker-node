import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  viewChild,
} from '@angular/core';
import Chartkick, { type AreaChart } from 'chartkick';
import 'chartkick/chart.js';
@Component({
  selector: 'walltaker-dashboard-chart',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.id]': 'chartId()', style: 'display:block;height:60px;width:100%' },
  templateUrl: './activity-chart.component.html',
})
export class ActivityChartComponent {
  readonly points = input.required<[string, number][]>();
  readonly chartId = input('dashboard-changes-chart');
  private readonly container = viewChild.required<ElementRef<HTMLElement>>('container');
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private chart?: AreaChart;
  private lastData = '';
  constructor() {
    afterNextRender(() => {
      this.chart = new Chartkick.AreaChart(this.container().nativeElement, this.points(), {
        colors: ['#606575'],
        legend: false,
        height: '60px',
        library: { scales: { x: { display: false }, y: { display: false } } },
      });
      this.lastData = JSON.stringify(this.points());
      this.root.dataset['chartState'] = 'ready';
    });
    effect(() => {
      const points = this.points(),
        data = JSON.stringify(points);
      if (this.chart && this.lastData !== data) {
        this.chart.updateData(points);
        this.lastData = data;
      }
    });
    inject(DestroyRef).onDestroy(() => this.chart?.destroy());
  }
}
