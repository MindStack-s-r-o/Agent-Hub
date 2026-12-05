import { describe, expect, it } from 'vitest';
import { clampZoom, panelBounds, sideWidth, zoomFactor } from '../../src/main/layout.js';

describe('layout', () => {
  it('panel sits under the top bar, after the sidebar and gap, 4px from right and bottom', () => {
    expect(panelBounds({ width: 1400, height: 900 }, 1)).toEqual({ x: 304, y: 36, width: 1092, height: 860 });
  });
  it('scales with zoom, rounding each edge, and never goes negative', () => {
    expect(panelBounds({ width: 1400, height: 900 }, 1.44)).toEqual({ x: 438, y: 52, width: 956, height: 842 });
    expect(panelBounds({ width: 100, height: 20 }, 1)).toMatchObject({ width: 0, height: 0 });
  });
  it('panel follows the sidebar width', () => {
    expect(panelBounds({ width: 1400, height: 900 }, 1, 420)).toMatchObject({ x: 424, width: 972 });
  });
  it('sidebar width: saved or default, within 180..600, narrowed so the editor keeps 320 px', () => {
    expect(sideWidth(undefined, 1400, 1)).toBe(300);
    expect(sideWidth('wide', 1400, 1)).toBe(300);
    expect(sideWidth(50, 1400, 1)).toBe(180);
    expect(sideWidth(900, 1400, 1)).toBe(600);
    expect(sideWidth(600, 800, 1)).toBe(472); // 800 - 8 - 320
    expect(sideWidth(600, 1000, 1.44)).toBe(366); // 1000 / 1.44 - 8 - 320, rounded
    expect(sideWidth(600, 300, 1)).toBe(180); // too narrow for both: the sidebar keeps its minimum
  });
  it('zoom steps like VS Code and stays within -3..5', () => {
    expect(zoomFactor(0)).toBe(1);
    expect(zoomFactor(2)).toBeCloseTo(1.44);
    expect([-9, -3, 0.4, 0.6, 5, 9].map(clampZoom)).toEqual([-3, -3, 0, 1, 5, 5]);
  });
});
