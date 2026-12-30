import { expect, it } from 'vitest';
import { summarizeWindowsCounters, sumWindowsCpuTimes } from '../../src/main/windowsPerformance.js';
import { cpuLoad } from '../../src/shared/performance.js';

it('counts Windows interrupt time once in the CPU reading', () => {
  const before = sumWindowsCpuTimes([{ times: { user: 5, nice: 0, sys: 20, idle: 75, irq: 15 } }]);
  const after = sumWindowsCpuTimes([{ times: { user: 10, nice: 0, sys: 40, idle: 150, irq: 30 } }]);
  expect(cpuLoad(before, after)).toBe(25);
});

it('reports the busiest GPU engine after combining its processes', () => {
  expect(summarizeWindowsCounters({ gpu: [
    { Name: 'pid_101_luid_0x00000000_0x000149bf_phys_0_eng_0_engtype_3D', UtilizationPercentage: 30 },
    { Name: 'pid_201_luid_0x00000000_0x000149bf_phys_0_eng_0_engtype_3D', UtilizationPercentage: 45 },
    { Name: 'pid_101_luid_0x00000000_0x000149bf_phys_0_eng_1_engtype_Copy', UtilizationPercentage: 60 },
    { Name: 'pid_101_luid_0x00000000_0x0009b613_phys_0_eng_0_engtype_3D', UtilizationPercentage: 55 },
  ], vram: null, network: null })).toEqual({ gpu: 75, vram: null, network: null });
});

it('sums dedicated memory across adapters and distinguishes idle from unavailable', () => {
  const sample = (vram: { Name: string; DedicatedUsage: number }[]) =>
    summarizeWindowsCounters({ gpu: null, vram, network: null }).vram;
  expect(sample([])).toBeNull();
  expect(sample([{ Name: 'a', DedicatedUsage: 0 }])).toEqual({ used: 0, total: null });
  expect(sample([
    { Name: 'a', DedicatedUsage: 2 ** 32 },
    { Name: 'b', DedicatedUsage: 1024 },
    { Name: '_Total', DedicatedUsage: 2 ** 32 + 1024 },
  ])).toEqual({ used: 2 ** 32 + 1024, total: null });
});

it('matches DirectX capacities to active adapters and rejects partial totals', () => {
  const vram = [
    { Name: 'luid_0x00000000_0x000149BF_phys_0', DedicatedUsage: 1024 },
    { Name: 'luid_0x00000001_0x000149bf_phys_0', DedicatedUsage: 512 },
  ];
  const capacities = { '00000000000149bf': 2 ** 33, '00000001000149bf': 2048, '0000000000000001': 1024 };
  const counters = { gpu: null, network: null, vram, capacities };
  expect(summarizeWindowsCounters(counters).vram).toEqual({ used: 1536, total: 2 ** 33 + 2048 });
  expect(summarizeWindowsCounters({ ...counters, capacities: { '00000000000149bf': 2048 } }).vram)
    .toEqual({ used: 1536, total: null });
});

it('sums download and upload rates without counting the aggregate row twice', () => {
  expect(summarizeWindowsCounters({ gpu: null, vram: null, network: [
    { Name: 'Ethernet', BytesReceivedPersec: 200, BytesSentPersec: 400 },
    { Name: 'Wi-Fi', BytesReceivedPersec: 300, BytesSentPersec: 800 },
    { Name: '_Total', BytesReceivedPersec: 500, BytesSentPersec: 1200 },
  ] })).toEqual({ gpu: null, vram: null, network: { download: 500, upload: 1200 } });
});
