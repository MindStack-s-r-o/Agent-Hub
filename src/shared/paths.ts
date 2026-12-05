/** The only way paths are compared: lowercase, backslashes, no trailing `\` (except a drive root). */
export function folderKey(p: string): string {
  const k = p.toLowerCase().replaceAll('/', '\\');
  return /^[a-z]:\\$/.test(k) ? k : k.replace(/\\+$/, '');
}
