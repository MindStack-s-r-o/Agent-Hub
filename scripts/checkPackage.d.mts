export function missingFiles(src: string, dst: string, skip?: (rel: string) => boolean): string[];
export function isRunTimeFile(rel: string): boolean;
export function missingPackageParts(vendorDir: string, rawPins: unknown): string[];
