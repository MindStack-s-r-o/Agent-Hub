import { describe, it, expect } from 'vitest';
import { folderKey, toServeWebFolderParam } from '../../src/shared/paths.js';

describe('paths', () => {
  it('folderKey normalises', () => {
    expect(folderKey('C:\\Repos\\X\\')).toBe('c:\\repos\\x');
    expect(folderKey('c:/Repos/x')).toBe('c:\\repos\\x');
    expect(folderKey('C:\\')).toBe('c:\\');
  });
  it('toServeWebFolderParam', () => {
    expect(toServeWebFolderParam('C:\\Repos\\Agent Hub')).toBe('/c:/Repos/Agent Hub');
  });
});
