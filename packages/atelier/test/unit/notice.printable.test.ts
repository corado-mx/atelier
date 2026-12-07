import { describe, expect, it } from 'vitest';
import { printable } from '../../src/cli/notice.ts';

describe('printable', () => {
  it('escapes every control character, new lines included', () => {
    expect(printable('a\u001b[2K\rb\nc\u0000d\u007f')).toBe(
      'a\\u001b[2K\\u000db\\u000ac\\u0000d\\u007f',
    );
  });

  it('leaves other text alone', () => {
    expect(printable('.atelier/guard.mjs — ok')).toBe('.atelier/guard.mjs — ok');
  });
});
