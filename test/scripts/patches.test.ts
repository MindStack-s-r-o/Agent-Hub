import { describe, expect, it } from 'vitest';
import { PATCH_FILES, patchExtensionJs } from '../../scripts/patches.mjs';

const SRC = 'a;isSpeechToTextEnabled(){if(X.env.remoteName||this.isConfined())return!1;b;includePartialMessages:!X.env.remoteName,c';
const OUT = 'a;isSpeechToTextEnabled(){if(this.isConfined())return!1;b;includePartialMessages:!0,c';

describe('patchExtensionJs', () => {
  it('applies both replacements, is idempotent, and names what is missing', () => {
    expect(patchExtensionJs(SRC)).toEqual({ ok: true, out: OUT });
    expect(patchExtensionJs(OUT)).toEqual({ ok: true, out: OUT });
    expect(patchExtensionJs('nothing here')).toEqual({ ok: false, missing: ['dictation', 'streaming'] });
    expect(patchExtensionJs(SRC.replace('includePartialMessages:!X.env.remoteName', 'other'))).toEqual({ ok: false, missing: ['streaming'] });
  });

  it('PATCH_FILES lists the patch code itself', () => {
    expect(PATCH_FILES.some((f) => f.replaceAll('\\', '/').endsWith('scripts/patches.mjs'))).toBe(true);
  });
});
