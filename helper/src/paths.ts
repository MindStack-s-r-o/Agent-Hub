import fs from 'node:fs';

export const isDrivePath = (p: unknown): p is string => typeof p === 'string' && /^[A-Za-z]:[\\/]/.test(p);
/** An absolute drive path that is an existing directory. */
export const isDriveDir = (p: unknown): p is string => isDrivePath(p) && !!fs.statSync(p, { throwIfNoEntry: false })?.isDirectory();
