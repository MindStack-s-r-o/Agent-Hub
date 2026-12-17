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
  ], network: null })).toEqual({ gpu: 75, network: null });
});

it('sums download and upload rates without counting the aggregate row twice', () => {
  expect(summarizeWindowsCounters({ gpu: null, network: [
    { Name: 'Ethernet', BytesReceivedPersec: 200, BytesSentPersec: 400 },
    { Name: 'Wi-Fi', BytesReceivedPersec: 300, BytesSentPersec: 800 },
    { Name: '_Total', BytesReceivedPersec: 500, BytesSentPersec: 1200 },
  ] })).toEqual({ gpu: null, network: { download: 500, upload: 1200 } });
});
