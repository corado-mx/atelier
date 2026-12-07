import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import { mergeFile, type Entry, type Merged } from '../../src/install/merge.ts';

/** One hook group and one MCP server, as the kit adds them. */
const HOOK: Entry = {
  kind: 'json-item',
  file: '.claude/settings.json',
  at: ['hooks', 'PreToolUse'],
  value: { matcher: 'Bash', hooks: [{ type: 'command', command: 'node' }] },
};
const SERVER: Entry = {
  kind: 'json-key',
  file: '.mcp.json',
  at: ['mcpServers'],
  key: 'linear',
  value: { type: 'http', url: 'https://example.test/mcp' },
};

/**
 * Fails unless the merge worked.
 * @param result A merge result.
 * @returns The merge.
 */
function ok(result: Merged | string): Merged {
  if (typeof result === 'string') throw new Error(result);
  return result;
}

describe('mergeFile', () => {
  it('adds the kit entry beside the user own entries', () => {
    const user = { hooks: { PreToolUse: [{ matcher: 'Write', hooks: [] }] }, model: 'x' };
    const merged = ok(mergeFile(HOOK.file, JSON.stringify(user), [], [HOOK], false));
    expect(JSON.parse(merged.text ?? '')).toEqual({
      hooks: { PreToolUse: [{ matcher: 'Write', hooks: [] }, HOOK.value] },
      model: 'x',
    });
    expect(merged.recorded).toHaveLength(1);
  });

  it('removes exactly the recorded entries and the containers it emptied', () => {
    const user = `${JSON.stringify({ permissions: { allow: [] } }, null, 2)}\n`;
    const added = ok(mergeFile(HOOK.file, user, [], [HOOK], false));
    const removed = ok(mergeFile(HOOK.file, added.text, added.recorded, [], false));
    expect(removed.text).toBe(user);
  });

  it('removes a file the kit created once it is empty again', () => {
    const added = ok(mergeFile(SERVER.file, undefined, [], [SERVER], true));
    expect(added.text).toBeDefined();
    const removed = ok(mergeFile(SERVER.file, added.text, added.recorded, [], true));
    expect(removed.text).toBeUndefined();
  });

  it('keeps a user value under the same key and does not record it', () => {
    const user = JSON.stringify({ mcpServers: { linear: { url: 'mine' } } });
    const merged = ok(mergeFile(SERVER.file, user, [], [SERVER], false));
    expect(merged.changed).toBe(false);
    expect(merged.text).toBe(user);
    expect(merged.recorded).toEqual([]);
    expect(merged.kept.map((n) => n.code)).toEqual(['user-entry-kept']);
  });

  it('does not add an item twice', () => {
    const once = ok(mergeFile(HOOK.file, undefined, [], [HOOK], true));
    const twice = ok(mergeFile(HOOK.file, once.text, [], [HOOK], true));
    expect(twice.changed).toBe(false);
  });

  it('refuses a file that is not a JSON object, or the wrong shape where the entry goes', () => {
    expect(mergeFile(HOOK.file, '[1]', [], [HOOK], false)).toBe('it is not a JSON object');
    expect(mergeFile(HOOK.file, '{oops', [], [HOOK], false)).toBe('it is not valid JSON');
    expect(mergeFile(HOOK.file, '{"hooks": []}', [], [HOOK], false)).toMatch(/not an object/);
  });

  it('adds and removes .gitignore lines', () => {
    const line: Entry = { kind: 'line', file: '.gitignore', value: '/.claude/skills/atelier/' };
    const added = ok(mergeFile('.gitignore', 'node_modules/\n', [], [line], false));
    expect(added.text).toBe('node_modules/\n/.claude/skills/atelier/\n');
    expect(ok(mergeFile('.gitignore', added.text, added.recorded, [], false)).text).toBe(
      'node_modules/\n',
    );
  });

  /** User settings: any JSON object of hook groups and other keys. */
  const userSettings = fc.dictionary(
    fc.string({ minLength: 1, maxLength: 8 }),
    fc.jsonValue({ maxDepth: 3 }),
    { maxKeys: 4 },
  );

  test.prop([
    userSettings,
    fc.array(fc.record({ matcher: fc.string(), hooks: fc.constant([]) }), { maxLength: 3 }),
  ])('adding then removing the kit entries gives back the user file', (extra, groups) => {
    const doc = { ...extra, hooks: { PreToolUse: groups } };
    const user = `${JSON.stringify(doc, null, 2)}\n`;
    const added = ok(mergeFile(HOOK.file, user, [], [HOOK, SERVER], false));
    const removed = ok(mergeFile(HOOK.file, added.text, added.recorded, [], false));
    expect(JSON.parse(removed.text ?? '')).toEqual(JSON.parse(user));
  });
});
