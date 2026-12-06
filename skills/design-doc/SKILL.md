---
name: design-doc
description: Writes a design as one self-contained page, docs/design/<feature>/DESIGN.html, with the design first and its research below in collapsible sections, rendered from Markdown drafts by a script that highlights code at build time and fails on an unlabeled code fence, a broken local link or an external script. Use when asked to write, update or publish a design, a design doc, or the research behind one. Not for decision records (ADRs), READMEs or PR descriptions.
---

# Design doc

Each design is one page that people open in a browser: light and dark themes, a contents rail,
tables, and code highlighted when the page is built, so it loads no script from elsewhere. You
write Markdown drafts; this skill's script renders and checks them. Only the page is committed.

## Where it goes

`docs/design/<feature>/DESIGN.html`, where `<feature>` is a short kebab-case name for the feature
(`agent-kit`, `rate-limits`), never the repository's name. Supporting files the page links to
(diagram sources, data, mockups) sit beside it. Decision records go in `docs/adr/`, not here.

## Steps

1. **Write the drafts** in a folder outside the repository (the system temp folder), so they are not
   committed:
   - the design (`README.md`): a `# Title`, then `##` sections. Put a `Status:` line right under the
     title if you like; the renderer drops it, because status goes in the page's chips.
   - the research overview (`research.md`) and one file per research area (`<area>.md`), each with
     a `# Title`. Each area becomes a collapsible section below the design.
2. **Write the text plainly**, following the `deslop` skill when it is installed: short sentences,
   tables for lists of options, no filler.
3. **Name every code fence's language** right after the opening backticks: `ts`, `sh`, `json`, or
   `text` for plain text.
4. **Link between drafts by file name**: `[programming](programming.md)` or
   `[the CLI](README.md#the-cli)`. The renderer turns them into links within the page.
5. **Write the config** beside the drafts as `design.json` (keys below). Copy
   [references/agent-kit.design.json](references/agent-kit.design.json), the config of atelier's own
   design page, and change it.
6. **Render**, from the repository root, with this skill's script by its full path:

   ```sh
   node <this-skill-folder>/scripts/render.mjs --config <drafts>/design.json --out docs/design/<feature>/DESIGN.html --json
   ```

7. **Commit only `DESIGN.html`** and its supporting files. Keep the drafts; the next update starts
   from them.

## Config keys

| Key        | Required | Holds                                                                                                                        |
| ---------- | -------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `title`    | yes      | Page title and heading                                                                                                       |
| `lede`     | yes      | One or two sentences under the title                                                                                         |
| `eyebrow`  | yes      | Small line above the title, such as `owner/repo · design`                                                                    |
| `brand`    | yes      | Name at the top of the contents rail                                                                                         |
| `path`     | no       | Page path shown in the rail; defaults to the output path                                                                     |
| `meta`     | no       | Chips under the lede: `[{ "label": "Status", "value": "Draft", "tone": "warn" }]`                                            |
| `design`   | one of   | The design draft's file name                                                                                                 |
| `research` | these    | `{ "overview": "research.md", "areas": ["<area>", ...] }`, areas in page order                                               |
| `replace`  | no       | Per draft file, exact text swaps: `{ "research.md": [{ "from": "...", "to": "..." }] }`. Each `from` must occur exactly once |
| `text`     | no       | Overrides for the page's fixed labels and footer                                                                             |

`--src <folder>` reads the drafts from another folder; it defaults to the config's folder.

## Dependencies

The script needs `marked` and `highlight.js`, installed in the project as pinned dev dependencies at
their latest stable versions (see the `dependencies` skill). When either is missing it exits 2 and
prints the install command. It was tested with marked 18.4.0 and highlight.js 11.12.0.

## Check

The render command is the check. It exits 0 and writes the page only when every check passes:

| Code                                                 | Fails when                                                                                           |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `fence-language-missing`                             | a code fence names no language (reported as `file:line`)                                             |
| `fence-language-unknown`                             | highlight.js does not know the fence's language                                                      |
| `link-broken`                                        | a `#` link has no matching id; a link is empty or absolute, leaves the page's folder, or has no file |
| `link-draft`                                         | a link points at a `.md` draft the config does not list                                              |
| `script-external`                                    | the page would load a script from elsewhere                                                          |
| `draft-missing`, `replace-mismatch`, `title-missing` | a listed draft is missing, a replacement does not match once, or a draft has no title                |

On exit 1 nothing is written: fix every failure it lists in the drafts or the config, and render
again. Then open the page and read it once in both themes.
