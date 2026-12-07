import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

import {
  RULES,
  checkSource,
  mask,
  readTags,
} from '../../skills/accessible-components/scripts/check-a11y.mjs';

const script = fileURLToPath(
  new URL('../../skills/accessible-components/scripts/check-a11y.mjs', import.meta.url),
);
const dir = mkdtempSync(join(tmpdir(), 'accessible-components-scripts-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/**
 * Lists the rule codes a source fails, in order.
 * @param {string} source File text.
 * @returns {string[]} Rule codes.
 */
const codes = (source) => checkSource('x.tsx', source).map((f) => f.code);

/**
 * Wraps JSX in a component.
 * @param {string} jsx Markup.
 * @returns {string} A component file.
 */
const component = (jsx) => `export function Row() {\n  return (\n${jsx}\n  );\n}\n`;

/** A component that follows every rule. */
const GOOD = `
import { useId } from 'react';
import { Label } from './ui/label';
import { Input } from './ui/input';

export function Profile({ onSave, avatar }: Props) {
  const nameId = useId();
  return (
    <form>
      <img src={avatar} alt="" />
      <Label htmlFor={nameId}>Name</Label>
      <Input id={nameId} name="name" />
      <label>
        Bio <textarea name="bio" />
      </label>
      <label htmlFor="email">Email</label>
      <input id="email" type="email" />
      <input type="hidden" name="token" value="x" />
      <input aria-label="Search" type="search" />
      <div className="overlay" aria-hidden="true" onClick={onSave} />
      <ul role="listbox" aria-label="People">
        <li role="option" aria-selected={false} onClick={onSave}>Ann</li>
      </ul>
      <div role="button" tabIndex={0} onClick={onSave} onKeyDown={onSave}>Old button</div>
      <div onClick={(e) => e.stopPropagation()}><button type="button">Menu</button></div>
      <p>Read https://example.com/docs or don't.</p>
      <button type="submit" tabIndex={0}>Save</button>
      <section inert aria-hidden="true"><button>Behind</button></section>
    </form>
  );
}
`;

describe('check-a11y rules', () => {
  it('passes a component that follows every rule', () => {
    assert.deepEqual(checkSource('good.tsx', GOOD), []);
  });

  it('names a rule for every code', () => {
    assert.deepEqual(Object.keys(RULES).sort(), [
      'aria-hidden-focusable',
      'click-without-key',
      'field-label',
      'img-alt',
      'no-files',
      'positive-tabindex',
    ]);
  });

  it('fails a click handler on a div, span or li with no role', () => {
    assert.deepEqual(codes(component('<div onClick={open}>Open</div>')), ['click-without-key']);
    assert.deepEqual(codes(component('<span className="x" onClick={() => go(1)} />')), [
      'click-without-key',
    ]);
    assert.deepEqual(codes(component('<ul>{items.map((i) => <li onClick={pick}>{i}</li>)}</ul>')), [
      'click-without-key',
    ]);
  });

  it('fails a widget role without a key handler or a tabIndex, and passes it with both', () => {
    assert.deepEqual(codes(component('<div role="button" onClick={go}>Go</div>')), [
      'click-without-key',
    ]);
    assert.deepEqual(codes(component('<div role="button" tabIndex={0} onClick={go}>Go</div>')), [
      'click-without-key',
    ]);
    assert.deepEqual(codes(component('<div role="button" onKeyDown={key} onClick={go}>Go</div>')), [
      'click-without-key',
    ]);
    assert.deepEqual(
      codes(component('<div role="button" tabIndex={0} onKeyDown={key} onClick={go}>Go</div>')),
      [],
    );
  });

  it('fails a role that is not a widget, a stopper that also acts, and a handler named otherwise', () => {
    assert.deepEqual(codes(component('<div role="region" onClick={go}>Go</div>')), [
      'click-without-key',
    ]);
    assert.deepEqual(codes(component('<div role="region" onKeyDown={k} onClick={go}>Go</div>')), [
      'click-without-key',
    ]);
    assert.deepEqual(
      codes(component('<div onClick={(e) => { e.stopPropagation(); open(); }}>x</div>')),
      ['click-without-key'],
    );
    assert.deepEqual(codes(component('<div onClick={stopwatch}>x</div>')), ['click-without-key']);
  });

  it('passes native controls, child roles, backdrops, event stoppers and dialogs', () => {
    for (const jsx of [
      '<button onClick={go}>Go</button>',
      '<a href="/x" onClick={track}>X</a>',
      '<li role="menuitem" onClick={go}>Go</li>',
      '<div role="tab" onClick={go}>Tab</div>',
      '<div aria-hidden onClick={close} />',
      '<div role="presentation" onClick={close} />',
      '<div onClick={(event) => event.preventDefault()}>x</div>',
      '<dialog onClick={closeOnBackdrop}>x</dialog>',
      '<form onClick={focusField}>x</form>',
      '<Card onClick={open}>x</Card>',
      '<div onClick={stopRowToggle}>x</div>',
      '<div onClick={(e) => { if (e.target === e.currentTarget) close(); }}>x</div>',
      '<div onClick={focusRow} onKeyDown={onRowKey}><button>Open</button></div>',
      '<div role="region" tabIndex={0} onClick={zoom} onKeyDown={zoomKey}>x</div>',
    ]) {
      assert.deepEqual(codes(component(jsx)), [], jsx);
    }
  });

  it('skips the parts a spread can bring', () => {
    assert.deepEqual(codes(component('<div {...props} onClick={go}>Go</div>')), []);
    assert.deepEqual(codes(component('<div {...props} role="region" onClick={go}>Go</div>')), [
      'click-without-key',
    ]);
    assert.deepEqual(codes(component('<img {...imageProps} />')), []);
    assert.deepEqual(codes(component('<input {...field} />')), []);
  });

  it('fails an image with no alt and passes an empty alt', () => {
    assert.deepEqual(codes(component('<img src={url} />')), ['img-alt']);
    assert.deepEqual(codes(component('<img src={url} alt="" />')), []);
  });

  it('fails a field with no label, a placeholder only, and a literal id no label points at', () => {
    assert.deepEqual(codes(component('<input name="q" />')), ['field-label']);
    assert.deepEqual(codes(component('<Input placeholder="Email" />')), ['field-label']);
    assert.deepEqual(codes(component('<select name="role"><option>A</option></select>')), [
      'field-label',
    ]);
    assert.deepEqual(codes(component('<textarea id="bio" />')), ['field-label']);
    assert.deepEqual(codes(component('<input className="overflow-hidden sr-only" />')), [
      'field-label',
    ]);
    assert.deepEqual(
      codes(component('<><label htmlFor="bio">Bio</label><textarea id="bio" /></>')),
      [],
    );
  });

  it('passes fields labelled by a wrapper, an aria label or an id from an expression', () => {
    for (const jsx of [
      '<label>Name <input name="n" /></label>',
      '<Label>Name <Input name="n" /></Label>',
      '<FormItem><FormLabel>Name</FormLabel><FormControl><Input /></FormControl></FormItem>',
      '<input aria-labelledby="h" />',
      '<input id={id} />',
      '<input type="submit" value="Go" />',
      '<input type="hidden" name="t" />',
      '<Field label="Name"><Input value={v} /></Field>',
      '<input type="file" className="hidden" onChange={pick} />',
      '<input type="file" hidden />',
    ]) {
      assert.deepEqual(codes(component(jsx)), [], jsx);
    }
  });

  it('fails a positive tabIndex, as a number or a string', () => {
    assert.deepEqual(codes(component('<button tabIndex={2}>A</button>')), ['positive-tabindex']);
    assert.deepEqual(codes(component('<div tabindex="1">A</div>')), ['positive-tabindex']);
    assert.deepEqual(codes(component('<div tabIndex={-1}>A</div>')), []);
    assert.deepEqual(codes(component('<div tabIndex={index}>A</div>')), []);
  });

  it('fails aria-hidden on a focusable element and around one', () => {
    assert.deepEqual(codes(component('<button aria-hidden="true">x</button>')), [
      'aria-hidden-focusable',
    ]);
    assert.deepEqual(codes(component('<div aria-hidden><a href="/x">x</a></div>')), [
      'aria-hidden-focusable',
    ]);
    assert.deepEqual(
      codes(component('<div aria-hidden={true}><span tabIndex={0}>x</span></div>')),
      ['aria-hidden-focusable'],
    );
  });

  it('passes aria-hidden around nothing focusable, after it closes, and with inert', () => {
    for (const jsx of [
      '<div aria-hidden="true"><svg /></div>',
      '<><span aria-hidden="true">★</span><button>Star</button></>',
      '<div aria-hidden="true"><button disabled>x</button><a>no href</a></div>',
      '<div aria-hidden="true" inert><button>x</button></div>',
      '<div aria-hidden="false"><button>x</button></div>',
      '<div aria-hidden="true"><button tabIndex={-1}>x</button></div>',
    ]) {
      assert.deepEqual(codes(component(jsx)), [], jsx);
    }
  });

  it('honours a waiver with a reason on the line or the line above, and only for its rule', () => {
    const above = component(
      '    {/* a11y: allow click-without-key the row also has a Rename button */}\n    <div onClick={go}>x</div>',
    );
    assert.deepEqual(codes(above), []);
    const sameLine = component(
      '<div onClick={go}>x</div> // a11y: allow click-without-key canvas game',
    );
    assert.deepEqual(codes(sameLine), []);
    const noReason = component('{/* a11y: allow click-without-key */}\n<div onClick={go}>x</div>');
    assert.deepEqual(codes(noReason), ['click-without-key']);
    const otherRule = component(
      '{/* a11y: allow img-alt reason here */}\n<div onClick={go}>x</div>',
    );
    assert.deepEqual(codes(otherRule), ['click-without-key']);
  });

  it('reports the line of the tag', () => {
    const failures = checkSource('x.tsx', component('    <p>\n      <img src={a} />\n    </p>'));
    assert.equal(failures[0]?.line, 4);
  });
});

describe('check-a11y reading', () => {
  it('skips tags in comments and strings, and generics in code', () => {
    const source = `
// <div onClick={go}>commented</div>
/* <img src={x} /> */
const html = '<div onClick={go}>string</div>';
const list = useState<Item[]>([]);
const map = new Map<string, Row>();
function first<T>(items: T[]): T | undefined { return items[0]; }
export const A = () => <p>{count < max ? 'a' : 'b'}</p>;
`;
    assert.deepEqual(codes(source), []);
  });

  it('reads tags after JSX text that holds a URL or an apostrophe', () => {
    const source = component("<p>See https://example.com and don't <img src={a} /></p>");
    assert.deepEqual(codes(source), ['img-alt']);
  });

  it('reads attribute values with braces, strings and nested JSX', () => {
    const tags = readTags(
      '<div title="a > b" data-x={{ a: { b: 1 } }} onClick={() => go("}")} render={<span />} />',
    );
    const div = tags[0];
    assert.equal(div?.name, 'div');
    assert.equal(div?.attrs.get('title')?.text, 'a > b');
    assert.equal(div?.attrs.get('data-x')?.text, '{{ a: { b: 1 } }}');
    assert.ok(div?.attrs.has('onClick'));
    assert.equal(div?.selfClosing, true);
  });

  it('keeps every offset when masking', () => {
    const source = "const a = 'x'; // c\n/* d */ const b = `t${1}`;";
    const { code, bare } = mask(source);
    assert.equal(code.length, source.length);
    assert.equal(bare.length, source.length);
    assert.ok(!code.includes('c\n') && bare.includes("'x'"));
  });
});

describe('check-a11y command', () => {
  /**
   * Writes a file under the scratch folder.
   * @param {string} path Relative path.
   * @param {string} text Content.
   * @returns {string} The absolute path.
   */
  const write = (path, text) => {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return file;
  };
  /**
   * Runs the script.
   * @param {string[]} args Arguments.
   * @returns {{ status: number | null, stdout: string }} Result.
   */
  const run = (args) => {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout };
  };

  it('exits 0 on a clean folder and 1 with the rule on a bad one', () => {
    write('clean/src/profile.tsx', GOOD);
    assert.equal(run([join(dir, 'clean/src')]).status, 0);
    write('bad/src/row.tsx', component('<div onClick={go}>x</div>'));
    const bad = run([join(dir, 'bad/src'), '--json']);
    assert.equal(bad.status, 1);
    const report = JSON.parse(bad.stdout);
    assert.equal(report.failures[0].code, 'click-without-key');
    assert.equal(report.files, 1);
  });

  it('skips stories, tests and components/ui unless asked', () => {
    write('skip/src/row.stories.tsx', component('<div onClick={go}>x</div>'));
    write('skip/src/row.test.tsx', component('<div onClick={go}>x</div>'));
    write('skip/src/components/ui/select.tsx', component('<div onClick={go}>x</div>'));
    write('skip/src/ok.tsx', GOOD);
    assert.equal(run([join(dir, 'skip/src')]).status, 0);
    assert.equal(run([join(dir, 'skip/src'), '--include-ui']).status, 1);
  });

  it('fails when there is nothing to check, and exits 2 on a missing path', () => {
    mkdirSync(join(dir, 'empty'), { recursive: true });
    const empty = run([join(dir, 'empty'), '--json']);
    assert.equal(empty.status, 1);
    assert.equal(JSON.parse(empty.stdout).failures[0].code, 'no-files');
    assert.equal(run([join(dir, 'missing')]).status, 2);
    assert.equal(run(['--nope']).status, 2);
  });
});
