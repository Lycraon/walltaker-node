import { Controller } from '@hotwired/stimulus';
import Chartkick from 'chartkick';
import 'chartkick/chart.js';

export default class ActivityChart extends Controller {
  static values = { data: Array };
  connect() {
    this.chart = new Chartkick.LineChart(this.element, this.dataValue, {
      colors: ['#30AA65'],
      legend: false,
      height: '240px',
    });
  }
  disconnect() {
    this.chart?.destroy();
  }
}
