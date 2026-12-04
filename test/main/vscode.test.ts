import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCleanEnv } from '../../src/main/cleanEnv.js';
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

  // codeExe = node, cliJs = a tmp script: a real child without touching VS Code.
  const nodeCli = (script: string, timeoutMs?: number) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-'));
    const cliJs = path.join(dir, 'c.js');
    fs.writeFileSync(cliJs, script);
    return new VsCodeCli({ ...install, codeExe: process.execPath, cliJs }, buildCleanEnv(), timeoutMs);
  };

  it('kills a hung child and rejects on timeout', async () => {
    const cli = nodeCli('setTimeout(()=>{},5000)', 200);
    await expect(cli.run(['x'])).rejects.toThrow(/timed out after 200 ms/);
  });

  it('includes stderr in the error of a failing child', async () => {
    const cli = nodeCli('console.error("boom happened");process.exit(3)');
    await expect(cli.installExtension('a.b')).rejects.toThrow(/exited with 3: boom happened/);
  });

  it('rejects openFolder/openUrl values starting with "-"', async () => {
    const cli = new VsCodeCli(install, {});
    cli.run = async () => { throw new Error('must not run'); };
    await expect(cli.openFolder('-x')).rejects.toThrow(/Refusing/);
    await expect(cli.openUrl('--foo')).rejects.toThrow(/Refusing/);
  });
});

describe.runIf(process.platform === 'win32')('locateVsCode', () => {
  it('finds the local install', () => {
    const i = locateVsCode();
    expect(i.commit).toMatch(/^[0-9a-f]{40}$/);
    for (const f of [i.codeExe, i.cliJs, i.tunnelExe]) expect(fs.existsSync(f)).toBe(true);
  });
});

describe.runIf(process.platform === 'win32')('locateVsCode with a fake root', () => {
  const saved = process.env.LOCALAPPDATA;
  afterEach(() => { process.env.LOCALAPPDATA = saved; });
  const hex = (c: string) => c.repeat(40);

  function fakeRoot(codeCmd: string | null, products: Record<string, string | null>) {
    const local = fs.mkdtempSync(path.join(os.tmpdir(), 'vsc-'));
    const root = path.join(local, 'Programs', 'Microsoft VS Code');
    fs.mkdirSync(path.join(root, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(root, 'Code.exe'), '');
    if (codeCmd !== null) fs.writeFileSync(path.join(root, 'bin', 'code.cmd'), codeCmd);
    for (const [d, p] of Object.entries(products)) {
      fs.mkdirSync(path.join(root, d, 'resources', 'app'), { recursive: true });
      if (p !== null) fs.writeFileSync(path.join(root, d, 'resources', 'app', 'product.json'), p);
    }
    process.env.LOCALAPPDATA = local;
    return root;
  }
  const cmd = (d: string) => `"%~dp0..\\Code.exe" "%~dp0..\\${d}\\resources\\app\\out\\cli.js" %*\r\n`;

  it('uses the dir named by code.cmd, not a leftover old one', () => {
    const root = fakeRoot(cmd('zzz'), { aaa: JSON.stringify({ commit: hex('a') }), zzz: JSON.stringify({ commit: hex('b') }) });
    const i = locateVsCode();
    expect(i.commit).toBe(hex('b'));
    expect(i.cliJs).toBe(path.join(root, 'zzz', 'resources', 'app', 'out', 'cli.js'));
  });

  it('falls back to scanning when code.cmd is missing', () => {
    fakeRoot(null, { aaa: JSON.stringify({ commit: hex('a') }) });
    expect(locateVsCode().commit).toBe(hex('a'));
  });

  it('throws "not found" for bad product.json, bad commit, or missing Code.exe', () => {
    const root = fakeRoot(cmd('zzz'), { zzz: '{not json' });
    expect(() => locateVsCode()).toThrow(/VS Code not found at/);
    fs.writeFileSync(path.join(root, 'zzz', 'resources', 'app', 'product.json'), JSON.stringify({ commit: 'nope' }));
    expect(() => locateVsCode()).toThrow(/VS Code not found at/);
    fs.rmSync(path.join(root, 'Code.exe'));
    expect(() => locateVsCode()).toThrow(/VS Code not found at/);
  });
});
