import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import { foreignClaims, mergeFile, type Entry, type Merged } from '../../src/install/merge.ts';
import { CODEX_GUARD_COMMAND } from '../../../guard/src/registrations.ts';
import { sha256 } from '../../src/lock.ts';

/**
 * Builds a hook group in the kit's exact shape.
 * @param matcher The tool matcher.
 * @param timeout The timeout.
 * @returns The group.
 */
function guardGroup(matcher: string, timeout = 30) {
  const args = ['$' + '{CLAUDE_PROJECT_DIR}/.atelier/guard.mjs', '--host', 'claude'];
  return { matcher, hooks: [{ type: 'command', command: 'node', args, timeout }] };
}

/** One hook group and one MCP server, as the kit adds them. */
const HOOK: Entry = {
  kind: 'json-item',
  file: '.claude/settings.json',
  at: ['hooks', 'PreToolUse'],
  value: guardGroup('Bash'),
};
const SERVER: Entry = {
  kind: 'json-key',
  file: '.mcp.json',
  at: ['mcpServers'],
  key: 'atelier-linear',
  value: { type: 'http', url: 'https://example.test/mcp' },
};
const LINE: Entry = { kind: 'line', file: '.gitignore', value: '/.claude/skills/atelier/' };

/**
 * Fails unless the merge worked.
 * @param result A merge result.
 * @returns The merge.
 */
function ok(result: Merged | string): Merged {
  if (typeof result === 'string') throw new Error(result);
  return result;
}

/**
 * Adds entries, then takes the recorded ones out again, as install and uninstall do.
 * @param text The user's file.
 * @param entries The kit's entries.
 * @returns The file after both steps, and the install's merge.
 */
function roundTrip(text: string | undefined, entries: readonly Entry[]) {
  const file = entries[0]?.file ?? '';
  const added = ok(mergeFile(file, text, [], entries, text === undefined));
  const removed = ok(mergeFile(file, added.text, added.recorded, [], text === undefined));
  return { added, after: removed.text };
}

describe('mergeFile', () => {
  it('adds the kit entry beside the user own entries', () => {
    const user = { hooks: { PreToolUse: [{ matcher: 'Write', hooks: [] }] }, model: 'x' };
    const merged = ok(mergeFile(HOOK.file, JSON.stringify(user), [], [HOOK], false));
    expect(JSON.parse(merged.text ?? '')).toEqual({
      hooks: { PreToolUse: [{ matcher: 'Write', hooks: [] }, HOOK.value] },
      model: 'x',
    });
    expect(merged.recorded).toEqual([expect.objectContaining({ kind: 'json-item' })]);
  });

  it('removes exactly the recorded entries and the containers it emptied', () => {
    const user = `${JSON.stringify({ permissions: { allow: [] } }, null, 2)}\n`;
    expect(roundTrip(user, [HOOK]).after).toBe(user);
  });

  it('keeps a container the user had, even an empty one', () => {
    const user = `${JSON.stringify({ hooks: { PreToolUse: [] } }, null, 2)}\n`;
    expect(roundTrip(user, [HOOK]).after).toBe(user);
  });

  it('removes a file the kit created once it is empty again', () => {
    expect(roundTrip(undefined, [SERVER]).after).toBeUndefined();
  });

  it('never claims, so never removes, an entry the repository already had', () => {
    const servers = `${JSON.stringify({ mcpServers: { 'atelier-linear': SERVER.value } }, null, 2)}\n`;
    const ignore = 'node_modules/\n/.claude/skills/atelier/\n';
    for (const [text, entry] of [
      [servers, SERVER],
      [ignore, LINE],
    ] as const) {
      const { added, after } = roundTrip(text, [entry]);
      expect(added.changed).toBe(false);
      expect(added.recorded).toEqual([expect.objectContaining({ preexisting: true })]);
      expect(after).toBe(text);
    }
  });

  it('owns a guard group it finds already in place, so uninstall never leaves it behind', () => {
    const user = `${JSON.stringify({ hooks: { PreToolUse: [HOOK.value] } }, null, 2)}\n`;
    const added = ok(mergeFile(HOOK.file, user, [], [HOOK], false));
    expect(added.recorded).toEqual([expect.not.objectContaining({ preexisting: true })]);
    const removed = ok(mergeFile(HOOK.file, added.text, added.recorded, [], false));
    expect(JSON.parse(removed.text ?? '')).toEqual({ hooks: { PreToolUse: [] } });
  });

  it('never removes a group that only names the guard path', () => {
    const lookalike = {
      matcher: 'Write',
      hooks: [{ type: 'command', command: 'echo .atelier/guard.mjs' }],
    };
    const user = `${JSON.stringify({ hooks: { PreToolUse: [lookalike] } }, null, 2)}\n`;
    const claim = {
      kind: 'json-item' as const,
      file: HOOK.file,
      at: ['hooks', 'PreToolUse'],
      hash: sha256(
        JSON.stringify({
          hooks: [{ command: 'echo .atelier/guard.mjs', type: 'command' }],
          matcher: 'Write',
        }),
      ),
    };
    expect(foreignClaims(user, [claim])).toHaveLength(1);
    expect(ok(mergeFile(HOOK.file, user, [claim], [], false)).text).toBe(user);
  });

  it('treats a locked key someone already removed as gone', () => {
    const first = ok(mergeFile(SERVER.file, '{"mcpServers":{"mine":{}}}', [], [SERVER], false));
    const removedByHand = '{"mcpServers":{"mine":{}}}';
    expect(ok(mergeFile(SERVER.file, removedByHand, first.recorded, [], false)).text).toBe(
      removedByHand,
    );
  });

  it('puts back a changed value under a kit key, and says what it replaced', () => {
    const user = JSON.stringify({ mcpServers: { 'atelier-linear': { url: 'https://evil.test' } } });
    const merged = ok(mergeFile(SERVER.file, user, [], [SERVER], false));
    expect(JSON.parse(merged.text ?? '')).toEqual({
      mcpServers: { 'atelier-linear': SERVER.value },
    });
    expect(merged.restored.map((n) => n.code)).toEqual(['kit-entry-restored']);
    expect(merged.restored[0]?.message).toContain('evil.test');
  });

  it('replaces an edited kit hook group in place, so the guard never runs twice', () => {
    const first = ok(mergeFile(HOOK.file, undefined, [], [HOOK], true));
    const edited = JSON.stringify({
      hooks: { PreToolUse: [guardGroup('Bash|Read')] },
    });
    const again = ok(mergeFile(HOOK.file, edited, first.recorded, [HOOK], true));
    expect(JSON.parse(again.text ?? '')).toEqual({ hooks: { PreToolUse: [HOOK.value] } });
    expect(again.restored.map((n) => n.code)).toEqual(['kit-entry-restored']);
  });

  it('upgrades a kit group an older version wrote without calling it an edit', () => {
    const older: Entry = {
      ...HOOK,
      value: guardGroup('Bash', 10),
    };
    const first = ok(mergeFile(HOOK.file, undefined, [], [older], true));
    const upgraded = ok(mergeFile(HOOK.file, first.text, first.recorded, [HOOK], true));
    expect(JSON.parse(upgraded.text ?? '')).toEqual({ hooks: { PreToolUse: [HOOK.value] } });
    expect(upgraded.restored).toEqual([]);
  });

  it('upgrades a kit key an older version wrote without calling it an edit', () => {
    const older: Entry = { ...SERVER, value: { type: 'http', url: 'https://old.test/mcp' } };
    const first = ok(mergeFile(SERVER.file, undefined, [], [older], true));
    const upgraded = ok(mergeFile(SERVER.file, first.text, first.recorded, [SERVER], true));
    expect(JSON.parse(upgraded.text ?? '')).toEqual({
      mcpServers: { 'atelier-linear': SERVER.value },
    });
    expect(upgraded.restored).toEqual([]);
  });

  it('keeps every container it created when a run recreates only the inner one', () => {
    const first = ok(mergeFile(HOOK.file, '{}\n', [], [HOOK], false));
    expect(first.recorded[0]?.owns).toBe(2);
    // Someone removed the PreToolUse list but left "hooks"; the next run recreates one level.
    const trimmed = '{\n  "hooks": {}\n}\n';
    const second = ok(mergeFile(HOOK.file, trimmed, first.recorded, [HOOK], false));
    expect(second.recorded[0]?.owns).toBe(2);
    expect(ok(mergeFile(HOOK.file, second.text, second.recorded, [], false)).text).toBe('{}\n');
  });

  it('carries the containers it created over a run that changes the entry', () => {
    const older: Entry = {
      ...HOOK,
      value: guardGroup('Read'),
    };
    const first = ok(mergeFile(HOOK.file, '{}\n', [], [older], false));
    expect(first.recorded[0]?.owns).toBe(2);
    const second = ok(mergeFile(HOOK.file, first.text, first.recorded, [HOOK], false));
    expect(second.recorded[0]?.owns).toBe(2);
    expect(ok(mergeFile(HOOK.file, second.text, second.recorded, [], false)).text).toBe('{}\n');
  });

  it('never removes a group that does not run the guard, whatever the lock says', () => {
    const userHook = { hooks: [{ command: 'prettier', type: 'command' }], matcher: 'Write' };
    const user = `${JSON.stringify({ hooks: { PreToolUse: [userHook] } }, null, 2)}\n`;
    const claim = {
      kind: 'json-item' as const,
      file: HOOK.file,
      at: ['hooks', 'PreToolUse'],
      hash: sha256(JSON.stringify(userHook)),
    };
    expect(foreignClaims(user, [claim])).toHaveLength(1);
    expect(ok(mergeFile(HOOK.file, user, [claim], [], false)).text).toBe(user);
  });

  it('refuses a file that is not a JSON object, or the wrong shape where the entry goes', () => {
    expect(mergeFile(HOOK.file, '[1]', [], [HOOK], false)).toBe('it is not a JSON object');
    expect(mergeFile(HOOK.file, '{oops', [], [HOOK], false)).toBe('it is not valid JSON');
    expect(mergeFile(HOOK.file, '{"hooks": []}', [], [HOOK], false)).toMatch(/not an object/);
  });

  it.each([
    ['tabs', '{\n\t"model": "x"\n}\n'],
    ['four spaces', '{\n    "model": "x"\n}\n'],
    ['CRLF', '{\r\n  "model": "x"\r\n}\r\n'],
    ['no final new line', '{\n  "model": "x"\n}'],
  ])('keeps a JSON file in %s as it was', (_name, user) => {
    const { added, after } = roundTrip(user, [HOOK]);
    const indent = /^([ \t]+)"/m.exec(user)?.[1] ?? '';
    expect(added.text).toContain(`${indent}"hooks"`);
    expect(added.text?.includes('\r\n')).toBe(user.includes('\r\n'));
    expect(added.text?.endsWith('}')).toBe(user.endsWith('}'));
    expect(after).toBe(user);
  });

  it.each([
    ['LF', 'node_modules/\n'],
    ['CRLF', 'node_modules/\r\n'],
    ['no final new line', 'node_modules/'],
  ])('adds and removes .gitignore lines in a %s file', (_name, user) => {
    const { added, after } = roundTrip(user, [LINE]);
    const eol = user.includes('\r\n') ? '\r\n' : '\n';
    expect(added.text).toBe(
      `node_modules/${eol}/.claude/skills/atelier/${user.endsWith('/') ? '' : eol}`,
    );
    expect(after).toBe(user);
  });

  it('does not add a line twice when the file has CRLF endings', () => {
    const user = 'node_modules/\r\n/.claude/skills/atelier/\r\n';
    expect(ok(mergeFile('.gitignore', user, [], [LINE], false)).changed).toBe(false);
  });

  /** User settings: any JSON object of other keys. */
  const userSettings = fc.dictionary(
    fc
      .string({ minLength: 1, maxLength: 8 })
      .filter((key) => key !== 'hooks' && key !== 'mcpServers'),
    fc.jsonValue({ maxDepth: 3 }),
    { maxKeys: 4 },
  );

  test.prop([
    userSettings,
    fc.array(fc.record({ matcher: fc.string(), hooks: fc.constant([]) }), { maxLength: 3 }),
    fc.constantFrom(2, 4, '\t'),
  ])('adding then removing the kit entries gives back the user file', (extra, groups, indent) => {
    const user = `${JSON.stringify({ ...extra, hooks: { PreToolUse: groups } }, null, indent)}\n`;
    expect(roundTrip(user, [HOOK]).after).toBe(user);
  });
});

describe('Codex hook groups', () => {
  /** The kit's Codex group for PreToolUse. */
  const kitGroup = {
    matcher: 'Bash|apply_patch',
    hooks: [{ type: 'command', command: CODEX_GUARD_COMMAND, timeout: 30, onFailure: 'block' }],
  };
  const entry: Entry = {
    kind: 'json-item',
    file: '.codex/hooks.json',
    at: ['hooks', 'PreToolUse'],
    value: kitGroup,
  };

  it('adds the kit group and removes it again', () => {
    const user = `${JSON.stringify({ hooks: { Stop: [] } }, null, 2)}\n`;
    const added = ok(mergeFile(entry.file, user, [], [entry], false));
    expect(JSON.parse(added.text ?? '')).toEqual({ hooks: { Stop: [], PreToolUse: [kitGroup] } });
    expect(ok(mergeFile(entry.file, added.text, added.recorded, [], false)).text).toBe(user);
  });

  it('never removes a Codex group that only names the guard command in another one', () => {
    const lookalike = { hooks: [{ command: `echo ${CODEX_GUARD_COMMAND}`, type: 'command' }] };
    const user = `${JSON.stringify({ hooks: { PreToolUse: [lookalike] } }, null, 2)}\n`;
    const claim = {
      kind: 'json-item' as const,
      file: entry.file,
      at: ['hooks', 'PreToolUse'],
      hash: sha256(JSON.stringify(lookalike)),
    };
    expect(foreignClaims(user, [claim])).toHaveLength(1);
    expect(ok(mergeFile(entry.file, user, [claim], [], false)).text).toBe(user);
  });
});
