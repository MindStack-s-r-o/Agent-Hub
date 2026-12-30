import type { HubApi } from '../preload/left.js';
import { cpuLoad, type CpuTimes } from '../shared/performance.js';
import { $ } from './dom.js';

const gib = (bytes: number) => (bytes / (1024 ** 3)).toFixed(1);
function rate(bytes: number): string {
  if (bytes < 1024) return `${bytes} B/s`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB/s`;
  return `${(bytes / (1024 ** 2)).toFixed(1)} MiB/s`;
}

export function mountPerformance(hub: HubApi): void {
  const panel = $<HTMLDetailsElement>('performance');
  const cpuValue = $('cpu-value');
  const ramValue = $('ram-value');
  const gpuValue = $('gpu-value');
  const vramValue = $('vram-value');
  const downloadValue = $('download-value');
  const uploadValue = $('upload-value');
  const cpuMeter = $<HTMLMeterElement>('cpu-meter');
  const ramMeter = $<HTMLMeterElement>('ram-meter');
  const gpuMeter = $<HTMLMeterElement>('gpu-meter');
  const vramMeter = $<HTMLMeterElement>('vram-meter');
  let timer: number | undefined;
  let windowsTimer: number | undefined;
  let generation = 0;

  panel.addEventListener('toggle', () => {
    const opened = ++generation;
    clearTimeout(timer);
    clearTimeout(windowsTimer);
    if (!panel.open) return;

    const isCurrent = () => panel.open && generation === opened;
    let previous: CpuTimes | undefined;
    cpuValue.textContent = 'Sampling…';
    ramValue.textContent = '—';
    gpuValue.textContent = vramValue.textContent = downloadValue.textContent = uploadValue.textContent = 'Sampling…';
    cpuMeter.value = ramMeter.value = gpuMeter.value = vramMeter.value = 0;
    vramMeter.hidden = false;

    async function refresh(): Promise<void> {
      if (!isCurrent()) return;
      const sample = await hub.performanceSample().catch(() => null);
      if (!isCurrent()) return;

      const load = previous && sample ? cpuLoad(previous, sample.cpu) : null;
      cpuValue.textContent = load !== null ? `${load}%` : !previous && sample?.cpu.total ? 'Sampling…' : 'Unavailable';
      cpuMeter.value = load ?? 0;
      previous = sample?.cpu;

      const memory = sample?.memory;
      ramValue.textContent = memory?.total ? `${gib(memory.used)} / ${gib(memory.total)} GiB` : 'Unavailable';
      ramMeter.value = memory?.total ? 100 * memory.used / memory.total : 0;
      timer = window.setTimeout(() => void refresh(), 1000);
    }

    async function refreshWindows(): Promise<void> {
      if (!isCurrent()) return;
      const sample = await hub.windowsPerformance().catch(() => null);
      if (!isCurrent()) return;

      const gpu = sample?.gpu;
      gpuValue.textContent = gpu != null ? `${gpu}%` : 'Unavailable';
      gpuMeter.value = gpu ?? 0;
      const vram = sample?.vram;
      vramValue.textContent = vram?.total ? `${gib(vram.used)} / ${gib(vram.total)} GiB`
        : vram ? `${gib(vram.used)} GiB used` : 'Unavailable';
      vramMeter.hidden = !vram?.total;
      vramMeter.value = vram?.total ? 100 * vram.used / vram.total : 0;
      const network = sample?.network;
      downloadValue.textContent = network ? rate(network.download) : 'Unavailable';
      uploadValue.textContent = network ? rate(network.upload) : 'Unavailable';
      windowsTimer = window.setTimeout(() => void refreshWindows(), 2000);
    }

    void refresh();
    void refreshWindows();
  });
}
