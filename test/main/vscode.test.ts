import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VsCodeCli, locateVsCode } from '../../src/main/vscode.js';

describe('VsCodeCli', () => {
  const install = { codeExe: 'C:\\VS\\Code.exe', cliJs: 'C:\\VS\\abc\\resources\\app\\out\\cli.js', tunnelExe: '', commit: 'x' };

  it('spawnArgs keeps special characters verbatim and sets ELECTRON_RUN_AS_NODE', () => {
    const cli = new VsCodeCli(install, { Path: 'p' });
    expect(cli.spawnArgs(['C:\\Repos\\a&b %PATH% ^c'])).toEqual({
      file: 'C:\\VS\\Code.exe',
      args: ['C:\\VS\\abc\\resources\\app\\out\\cli.js', 'C:\\Repos\\a&b %PATH% ^c'],
      env: { Path: 'p', ELECTRON_RUN_AS_NODE: '1' },
    });
  });

  it('wraps run() for listExtensions / openFolder / openUrl / installExtension', async () => {
    const calls: string[][] = [];
    const cli = new VsCodeCli(install, {});
    cli.run = async (args) => { calls.push(args); return { code: 0, stdout: 'Anthropic.Claude-Code\r\nfoo.Bar\r\n' }; };
    expect(await cli.listExtensions()).toEqual(['anthropic.claude-code', 'foo.bar']);
    await cli.openFolder('C:\\x');
    await cli.openUrl('vscode://a');
    await cli.installExtension('a.b');
    expect(calls).toEqual([['--list-extensions'], ['C:\\x'], ['--open-url', 'vscode://a'], ['--install-extension', 'a.b']]);
    cli.run = async () => ({ code: 1, stdout: '' });
    await expect(cli.openFolder('C:\\x')).rejects.toThrow();
  });
});

describe.runIf(process.platform === 'win32')('locateVsCode', () => {
  it('finds the local install', () => {
    const i = locateVsCode();
    expect(i.commit).toMatch(/^[0-9a-f]{40}$/);
    for (const f of [i.codeExe, i.cliJs, i.tunnelExe]) expect(fs.existsSync(f)).toBe(true);
  });
});
