import { describe, expect, it } from 'vitest';
import { ponytailBoard } from '../../src/main/paths.js';

describe('ponytailBoard', () => {
  it('uses XDG_CONFIG_HOME when set', () => {
    expect(ponytailBoard({ XDG_CONFIG_HOME: 'D:\\cfg', USERPROFILE: 'C:\\Users\\a' })).toBe('D:\\cfg\\ponytail\\band\\board.html');
  });
  it('an empty XDG_CONFIG_HOME counts as set, as in ponytail', () => {
    expect(ponytailBoard({ XDG_CONFIG_HOME: '', USERPROFILE: 'C:\\Users\\a' })).toBe('\\ponytail\\band\\board.html');
  });
  it('falls back to HOME, then USERPROFILE, under .config', () => {
    expect(ponytailBoard({ HOME: 'C:\\h', USERPROFILE: 'C:\\Users\\a' })).toBe('C:\\h\\.config\\ponytail\\band\\board.html');
    expect(ponytailBoard({ USERPROFILE: 'C:\\Users\\a' })).toBe('C:\\Users\\a\\.config\\ponytail\\band\\board.html');
  });
  it('matches names in any case', () => {
    expect(ponytailBoard({ UserProfile: 'C:\\Users\\a' })).toBe('C:\\Users\\a\\.config\\ponytail\\band\\board.html');
    expect(ponytailBoard({ xdg_config_home: 'D:\\cfg' })).toBe('D:\\cfg\\ponytail\\band\\board.html');
  });
  it('no home at all: no path', () => {
    expect(ponytailBoard({ PATH: 'C:\\x' })).toBeUndefined();
  });
});
