export interface CpuTimes { idle: number; total: number }

export interface PerformanceSample {
  cpu: CpuTimes;
  memory: { used: number; total: number };
}

export interface WindowsPerformanceSample {
  gpu: number | null;
  vram: { used: number; total: number | null } | null;
  network: { download: number; upload: number } | null;
}

export function cpuLoad(previous: CpuTimes, current: CpuTimes): number | null {
  const total = current.total - previous.total;
  const idle = current.idle - previous.idle;
  if (total <= 0 || idle < 0 || idle > total) return null;
  return Math.round(100 * (total - idle) / total);
}
