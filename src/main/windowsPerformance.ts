import type { CpuInfo } from 'node:os';
import type { CpuTimes, WindowsPerformanceSample } from '../shared/performance.js';
import { buildCleanEnv } from './cleanEnv.js';
import { runCapture } from './exec.js';

interface WindowsCounters {
  gpu: { Name: string; UtilizationPercentage: number }[] | null;
  vram: { Name: string; DedicatedUsage: number }[] | null;
  capacities?: Record<string, number>;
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
$result = @{ gpu = $null; vram = $null; network = $null }
try {
  $result.gpu = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -Property Name,UtilizationPercentage -ErrorAction Stop |
    Select-Object Name,UtilizationPercentage)
} catch {}
try {
  $result.vram = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory -Property Name,DedicatedUsage -ErrorAction Stop |
    Select-Object Name,DedicatedUsage)
  $result.capacities = @{}
  Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\DirectX\\*' -ErrorAction Stop | ForEach-Object {
    if ($null -ne $_.AdapterLuid -and $null -ne $_.DedicatedVideoMemory) {
      $result.capacities[('{0:x16}' -f $_.AdapterLuid)] = $_.DedicatedVideoMemory
    }
  }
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

  let used: number | null = null;
  const adapters = new Set<string>();
  for (const row of counters.vram ?? []) {
    if (/^_Total$/i.test(row.Name) || !Number.isFinite(row.DedicatedUsage) || row.DedicatedUsage < 0) continue;
    used = (used ?? 0) + row.DedicatedUsage;
    // Windows counters split the DirectX adapter LUID into two 32-bit halves.
    const id = /^luid_0x([\da-f]{8})_0x([\da-f]{8})_phys_\d+$/i.exec(row.Name);
    adapters.add(id ? (id[1] + id[2]).toLowerCase() : '');
  }
  let total = 0;
  for (const id of adapters) {
    const capacity = counters.capacities?.[id];
    if (capacity == null || !Number.isFinite(capacity) || capacity < 0) {
      total = 0;
      break;
    }
    total += capacity;
  }
  const vram = used == null ? null : { used, total: total > 0 ? total : null };

  const network = counters.network ? { download: 0, upload: 0 } : null;
  if (network && counters.network) {
    // shortcut: stacked adapters can count traffic twice, use route-aware accounting if WAN-only rates are needed.
    for (const row of counters.network) {
      if (/^_Total$|loopback/i.test(row.Name)) continue;
      network.download += row.BytesReceivedPersec;
      network.upload += row.BytesSentPersec;
    }
  }
  return { gpu, vram, network };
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
