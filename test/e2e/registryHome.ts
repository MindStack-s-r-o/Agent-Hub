import { execFileSync } from 'node:child_process';
import { parseRegQuery } from '../../src/main/cleanEnv.js';

const KEYS = ['HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', 'HKCU\\Environment'];

/**
 * The variables of these `reg query` outputs that move a home the hub reads. codexHome() takes CODEX_HOME from the registry,
 * never from the test's own environment, so one set there would point the hub at the developer's real Codex home. The Claude
 * home (claudeDir) is the profile's `.claude` only: no variable redirects it.
 */
export function homeRedirects(outputs: string[]): string[] {
  return outputs.flatMap((o) => Object.keys(parseRegQuery(o))).filter((n) => n.toUpperCase() === 'CODEX_HOME');
}

/** The names found in the machine's and the user's registry Environment. A key that cannot be read throws: no answer must not read as "nothing redirects". */
export function registryHomeRedirects(): string[] {
  return homeRedirects(KEYS.map((key) => execFileSync('reg', ['query', key], { encoding: 'utf8', windowsHide: true })));
}
