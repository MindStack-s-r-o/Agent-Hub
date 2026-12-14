import { describe, expect, it } from 'vitest';
import { homeRedirects } from '../e2e/registryHome.js';

const reg = (...lines: string[]) => ['', 'HKEY_CURRENT_USER\\Environment', ...lines.map((l) => '    ' + l), ''].join('\r\n');

describe('homeRedirects', () => {
  it('names CODEX_HOME set in either registry key, in any letter case', () => {
    expect(homeRedirects([reg('Path    REG_EXPAND_SZ    C:\\bin'), reg('Codex_Home    REG_SZ    D:\\codex')])).toEqual(['Codex_Home']);
    expect(homeRedirects([reg('CODEX_HOME    REG_SZ    D:\\codex'), reg('TEMP    REG_EXPAND_SZ    %USERPROFILE%\\Temp')])).toEqual(['CODEX_HOME']);
  });

  it('finds nothing when no variable moves the home', () => {
    expect(homeRedirects([reg('Path    REG_EXPAND_SZ    C:\\bin', 'CODEX_HOME_OTHER    REG_SZ    x'), ''])).toEqual([]);
  });
});
