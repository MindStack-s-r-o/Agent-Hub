export function sha256File(file: string): Promise<string>;
export function verifyHash(file: string, expected: string): Promise<void>;
export function computeStamp(inputs: { pins: unknown; helperVsixHash: string; patchCodeHash: string; patchedExtensionHash: string }): string;
export function isStale(vendorDir: string, wanted: string): boolean;
