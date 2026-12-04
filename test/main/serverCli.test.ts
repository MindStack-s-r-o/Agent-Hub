import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runCapture } from '../../src/main/exec.js';
import { ServerCli } from '../../src/main/serverCli.js';

vi.mock('../../src/main/exec.js', () => ({ runCapture: vi.fn() }));
const run = vi.mocked(runCapture);

describe('ServerCli.installExtension', () => {
  const env = { Path: 'p' };
  const cli = new ServerCli('C:\\srv\\abc', 'C:\\ext', env);
  beforeEach(() => run.mockReset());

  it('spawns node.exe server-main.js with the install args and the given env', async () => {
    run.mockResolvedValue({ code: 0, stdout: '', stderr: '' });
    await cli.installExtension('anthropic.claude-code@2.2.0');
    await cli.installExtension('a.b', { extensionsDir: 'C:\\tmp', force: true });
    const main = path.join('C:\\srv\\abc', 'out', 'server-main.js');
    const node = path.join('C:\\srv\\abc', 'node.exe');
    expect(run.mock.calls[0].slice(0, 3)).toEqual([node, [main, '--extensions-dir', 'C:\\ext', '--install-extension', 'anthropic.claude-code@2.2.0'], env]);
    expect(run.mock.calls[1].slice(0, 3)).toEqual([node, [main, '--extensions-dir', 'C:\\tmp', '--install-extension', 'a.b', '--force'], env]);
    expect(run.mock.calls[0][3]).toBe(5 * 60_000);
  });

  it('rejects with the stderr tail on a non-zero exit', async () => {
    run.mockResolvedValue({ code: 1, stdout: '', stderr: 'noise\nmarketplace unreachable\n' });
    await expect(cli.installExtension('a.b')).rejects.toThrow(/exit 1.*marketplace unreachable/s);
  });
});
