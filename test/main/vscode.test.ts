import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCleanEnv } from '../../src/main/cleanEnv.js';
import { VsCodeCli, findVsCode } from '../../src/main/vscode.js';

describe('VsCodeCli', () => {
  const install = { codeExe: 'C:\\VS\\Code.exe', cliJs: 'C:\\VS\\abc\\resources\\app\\out\\cli.js' };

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
    await cli.openFileAt('C:\\x', 'C:\\x\\a b.ts', 12);
    await cli.openFileAt('C:\\x', 'C:\\x\\a.ts');
    expect(calls).toEqual([['--list-extensions'], ['C:\\x'], ['--open-url', 'vscode://a'], ['--install-extension', 'a.b'],
      ['C:\\x', '-g', 'C:\\x\\a b.ts:12'], ['C:\\x', '-g', 'C:\\x\\a.ts']]);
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
    await expect(cli.openFileAt('-x', 'C:\\a')).rejects.toThrow(/Refusing/);
    await expect(cli.openFileAt('C:\\x', '-a')).rejects.toThrow(/Refusing/);
  });
});

describe('findVsCode', () => {
  const cmd = (d: string) => `"%~dp0..\\Code.exe" "%~dp0..\\${d}\\resources\\app\\out\\cli.js" %*\r\n`;
  // A fake disk: path -> content ('' for a plain file).
  const disk = (files: Record<string, string>) => ({
    exists: (p: string) => p in files,
    read: (p: string) => { if (!(p in files)) throw new Error('ENOENT'); return files[p]; },
  });
  const install = (root: string, dir = 'abc') => ({
    [path.join(root, 'Code.exe')]: '',
    [path.join(root, 'bin', 'code.cmd')]: cmd(dir),
    [path.join(root, dir, 'resources', 'app', 'out', 'cli.js')]: '',
  });
  const local = 'C:\\Users\\u\\AppData\\Local\\Programs\\Microsoft VS Code';
  const system = 'C:\\Program Files\\Microsoft VS Code';
  const env = { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', ProgramFiles: 'C:\\Program Files', PATH: 'C:\\Windows' };
  const find = (files: Record<string, string>, e: Record<string, string | undefined> = env) => {
    const d = disk(files);
    return findVsCode(e, d.exists, d.read);
  };

  it('finds the per-user install through the dir named by code.cmd', () => {
    expect(find(install(local, 'zzz'))).toEqual({
      codeExe: path.join(local, 'Code.exe'),
      cliJs: path.join(local, 'zzz', 'resources', 'app', 'out', 'cli.js'),
    });
  });

  it('finds a system-wide install', () => {
    expect(find(install(system))?.codeExe).toBe(path.join(system, 'Code.exe'));
  });

  it('prefers the per-user install over the system one', () => {
    expect(find({ ...install(system), ...install(local) })?.codeExe).toBe(path.join(local, 'Code.exe'));
  });

  it('finds code.cmd on PATH', () => {
    const root = 'D:\\Tools\\VSCode';
    const e = { ...env, PATH: `C:\\Windows;${path.join(root, 'bin')}` };
    expect(find(install(root), e)?.codeExe).toBe(path.join(root, 'Code.exe'));
  });

  it('uses the flat layout when code.cmd names no version dir', () => {
    const files = { [path.join(local, 'Code.exe')]: '', [path.join(local, 'resources', 'app', 'out', 'cli.js')]: '' };
    expect(find(files)?.cliJs).toBe(path.join(local, 'resources', 'app', 'out', 'cli.js'));
  });

  it('returns null when nothing is found, or Code.exe or cli.js is missing', () => {
    expect(find({})).toBeNull();
    expect(find({}, {})).toBeNull();
    const noExe = install(local); delete noExe[path.join(local, 'Code.exe')];
    expect(find(noExe)).toBeNull();
    const noCli = install(local); delete noCli[path.join(local, 'abc', 'resources', 'app', 'out', 'cli.js')];
    expect(find(noCli)).toBeNull();
  });
});