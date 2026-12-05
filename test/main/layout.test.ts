import { describe, expect, it } from 'vitest';
import { clampZoom, panelBounds, zoomFactor } from '../../src/main/layout.js';

describe('layout', () => {
  it('panel sits under the top bar, after the sidebar and gap, 8px from right and bottom', () => {
    expect(panelBounds({ width: 1400, height: 900 }, 1)).toEqual({ x: 308, y: 36, width: 1084, height: 856 });
  });
  it('scales with zoom, rounding each edge, and never goes negative', () => {
    expect(panelBounds({ width: 1400, height: 900 }, 1.44)).toEqual({ x: 444, y: 52, width: 944, height: 836 });
    expect(panelBounds({ width: 100, height: 20 }, 1)).toMatchObject({ width: 0, height: 0 });
  });
  it('zoom steps like VS Code and stays within -3..5', () => {
    expect(zoomFactor(0)).toBe(1);
    expect(zoomFactor(2)).toBeCloseTo(1.44);
    expect([-9, -3, 0.4, 0.6, 5, 9].map(clampZoom)).toEqual([-3, -3, 0, 1, 5, 5]);
  });
});
