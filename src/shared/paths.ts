/** The only way paths are compared: lowercase, backslashes, no trailing `\` (except a drive root). */
export function folderKey(p: string): string {
  const k = p.toLowerCase().replaceAll('/', '\\');
  return /^[a-z]:\\$/.test(k) ? k : k.replace(/\\+$/, '');
}

/** `C:\Repos\X` -> `/c:/Repos/X` (drive letter lowercased, rest kept). */
export function toServeWebFolderParam(p: string): string {
  return '/' + p.replaceAll('\\', '/').replace(/^[A-Za-z]:/, (d) => d.toLowerCase());
}
