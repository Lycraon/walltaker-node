declare module 'chartkick' {
  export class AreaChart {
    constructor(
      element: HTMLElement,
      data: [string, number][],
      options: {
        colors: string[];
        legend: boolean;
        height: string;
        library: { scales: { x: { display: boolean }; y: { display: boolean } } };
      },
    );
    updateData(data: [string, number][]): void;
    destroy(): void;
  }
  const Chartkick: { AreaChart: typeof AreaChart };
  export default Chartkick;
}
declare module 'chartkick/chart.js';
