import type { CpuInfo } from 'node:os';
import type { CpuTimes, WindowsPerformanceSample } from '../shared/performance.js';
import { buildCleanEnv } from './cleanEnv.js';
import { runCapture } from './exec.js';

interface WindowsCounters {
  gpu: { Name: string; UtilizationPercentage: number }[] | null;
  network: { Name: string; BytesReceivedPersec: number; BytesSentPersec: number }[] | null;
}

export function sumWindowsCpuTimes(cores: readonly Pick<CpuInfo, 'times'>[]): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const { times } of cores) {
    idle += times.idle;
    // On Windows, libuv's system time already includes interrupts.
    total += times.user + times.nice + times.sys + times.idle;
  }
  return { idle, total };
}

const QUERY = `
$result = @{ gpu = $null; network = $null }
try {
  $result.gpu = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -Property Name,UtilizationPercentage -ErrorAction Stop |
    Select-Object Name,UtilizationPercentage)
} catch {}
try {
  $result.network = @(Get-CimInstance Win32_PerfFormattedData_Tcpip_NetworkInterface -Property Name,BytesReceivedPersec,BytesSentPersec -ErrorAction Stop |
    Select-Object Name,BytesReceivedPersec,BytesSentPersec)
} catch {}
ConvertTo-Json -InputObject $result -Depth 3 -Compress
`;

export function summarizeWindowsCounters(counters: WindowsCounters): WindowsPerformanceSample {
  const engines = new Map<string, number>();
  let gpu: number | null = null;
  for (const row of counters.gpu ?? []) {
    // Processes can share a physical engine, while separate engines can run in parallel.
    const engine = /^pid_\d+_(luid_.+?_phys_\d+_eng_\d+)(?:_|$)/i.exec(row.Name)?.[1];
    if (!engine || !Number.isFinite(row.UtilizationPercentage)) continue;
    const load = (engines.get(engine) ?? 0) + row.UtilizationPercentage;
    engines.set(engine, load);
    gpu = Math.min(100, Math.max(gpu ?? 0, load));
  }

  const network = counters.network ? { download: 0, upload: 0 } : null;
  if (network && counters.network) {
    // shortcut: stacked adapters can count traffic twice, use route-aware accounting if WAN-only rates are needed.
    for (const row of counters.network) {
      if (/^_Total$|loopback/i.test(row.Name)) continue;
      network.download += row.BytesReceivedPersec;
      network.upload += row.BytesSentPersec;
    }
  }
  return { gpu, network };
}

let env: Record<string, string> | undefined;
let inFlight: Promise<WindowsPerformanceSample | null> | undefined;

async function collect(): Promise<WindowsPerformanceSample | null> {
  try {
    const { code, stdout } = await runCapture('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', QUERY], env ??= buildCleanEnv(), 6000);
    return code === 0 ? summarizeWindowsCounters(JSON.parse(stdout) as WindowsCounters) : null;
  } catch {
    return null;
  }
}

export function readWindowsPerformance(): Promise<WindowsPerformanceSample | null> {
  return inFlight ??= collect().finally(() => { inFlight = undefined; });
}
