import { describe, expect, it } from 'vitest';
import { toAntigravityAgent, type HostToolMap } from '../../src/install/agents.ts';

/** Two actions, one with no Antigravity tool. */
const MAP: HostToolMap = {
  actions: {
    'read-file': { 'claude-code': 'Read', antigravity: 'read_file' },
    'search-content': { 'claude-code': 'Grep', antigravity: null },
    'run-command': { 'claude-code': 'Bash', antigravity: 'run_command' },
  },
};

describe('toAntigravityAgent', () => {
  it('maps tools to a YAML list and drops model and comment lines', () => {
    const agent =
      '---\nname: r\n# a note\ntools:\n  - Read\n  - Grep\nmodel: inherit\n---\n\nBody.\n';
    expect(toAntigravityAgent(agent, MAP)).toBe(
      '---\nname: r\ntools:\n  - read_file\n---\n\nBody.\n',
    );
  });

  it('reads an inline tools value', () => {
    expect(toAntigravityAgent('---\nname: r\ntools: Read, Bash\n---\n', MAP)).toBe(
      '---\nname: r\ntools:\n  - read_file\n  - run_command\n---\n',
    );
  });

  it('keeps an indented # line inside a block value', () => {
    const agent = '---\nname: r\ndescription: |\n  Reviews.\n  # Not a comment\ntools: Read\n---\n';
    expect(toAntigravityAgent(agent, MAP)).toBe(
      '---\nname: r\ndescription: |\n  Reviews.\n  # Not a comment\ntools:\n  - read_file\n---\n',
    );
  });

  it('writes an empty list, never all tools, when no tool maps', () => {
    expect(toAntigravityAgent('---\nname: r\ntools: [Grep, Unknown]\n---\n', MAP)).toBe(
      '---\nname: r\ntools: []\n---\n',
    );
  });
});
