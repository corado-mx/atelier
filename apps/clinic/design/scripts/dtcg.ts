/**
 * W3C DTCG token serialization/parsing, Penpot native `tokensLib` reader for all token families,
 * Tailwind v4 `@theme inline` CSS generation, and WCAG AA text + control-border contrast validation.
 */

import {
  CONTRAST_PAIRS,
  REQUIRED_BORDER_WIDTH_KEYS,
  REQUIRED_RADIUS_KEYS,
  REQUIRED_SPACING_KEYS,
  REQUIRED_TYPOGRAPHY_KEYS,
  SEMANTIC_COLOR_KEYS,
  type SemanticColorKey,
} from './design-spec.ts';
import { isRecord } from './penpot-client.ts';

/** A DTCG leaf token carrying `$value`, `$type` and optional `$description`. */
export interface DtcgLeafToken<TValue = unknown> {
  /** Token value matching the DTCG type. */
  readonly $value: TValue;
  /** W3C DTCG token type. */
  readonly $type: 'color' | 'dimension' | 'fontFamily' | 'fontWeight' | 'number' | 'typography';
  /** Human-readable token description. */
  readonly $description?: string;
}

/** Composite DTCG typography token value. */
export interface DtcgTypographyValue {
  /** Font family stack. */
  readonly fontFamily: readonly string[];
  /** Font size dimension. */
  readonly fontSize: string;
  /** Numeric font weight. */
  readonly fontWeight: number;
  /** Unitless line height. */
  readonly lineHeight: number;
  /** Letter spacing dimension. */
  readonly letterSpacing: string;
}

/** Penpot theme descriptor inside `$themes`. */
export interface DtcgThemeDefinition {
  /** Stable theme identifier. */
  readonly id: string;
  /** Theme display name. */
  readonly name: string;
  /** Theme group name in Penpot. */
  readonly group: string;
  /** Map of token set name to activation state. */
  readonly selectedTokenSets: Readonly<Record<string, 'enabled' | 'source' | 'disabled'>>;
}

/** Multi-set W3C DTCG document compatible with Penpot's Tokens panel and downstream generators. */
export interface DtcgDocument {
  /** Shared non-themed tokens (spacing, radius, borders, typography). */
  readonly core: {
    /** Spacing scale tokens. */
    readonly spacing: Readonly<Record<string, DtcgLeafToken<string>>>;
    /** Border radius tokens. */
    readonly radius: Readonly<Record<string, DtcgLeafToken<string>>>;
    /** Border width tokens. */
    readonly borderWidth: Readonly<Record<string, DtcgLeafToken<string>>>;
    /** Font family stacks. */
    readonly fontFamily: {
      /** UI sans-serif stack. */
      readonly sans: DtcgLeafToken<readonly string[]>;
      /** Monospace code stack. */
      readonly mono: DtcgLeafToken<readonly string[]>;
    };
    /** Composite typography scale. */
    readonly typography: Readonly<Record<string, DtcgLeafToken<DtcgTypographyValue>>>;
  };
  /** Semantic color tokens for light mode. */
  readonly light: {
    /** Light mode semantic colors. */
    readonly color: Readonly<Record<SemanticColorKey, DtcgLeafToken<string>>>;
  };
  /** Semantic color tokens for dark mode. */
  readonly dark: {
    /** Dark mode semantic colors. */
    readonly color: Readonly<Record<SemanticColorKey, DtcgLeafToken<string>>>;
  };
  /** Penpot theme mappings. */
  readonly $themes: readonly DtcgThemeDefinition[];
  /** Penpot token set ordering metadata. */
  readonly $metadata: {
    /** Ordered list of token sets. */
    readonly tokenSetOrder: readonly string[];
  };
}

/** One evaluated contrast pair result. */
export interface ContrastCheckResult {
  /** Whether the check is a text pair (>= 4.5:1) or a control border pair (>= 3.0:1). */
  readonly kind: 'text' | 'border';
  /** Theme mode evaluated (`light` or `dark`). */
  readonly mode: 'light' | 'dark';
  /** Human-readable pair label. */
  readonly label: string;
  /** Foreground hex color. */
  readonly foreground: string;
  /** Background hex color. */
  readonly background: string;
  /** Computed WCAG 2.1 contrast ratio. */
  readonly ratio: number;
  /** Minimum required ratio. */
  readonly minRatio: number;
  /** Whether the pair passes the threshold. */
  readonly ok: boolean;
}

/** Converts camelCase or PascalCase token identifiers into kebab-case CSS custom property suffixes. */
export function toKebabCase(name: string): string {
  return name.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);
}

/** Formats a font family stack for CSS font-family declarations. */
function formatFontStack(stack: readonly string[]): string {
  return stack.map((family) => (family.includes(' ') ? `'${family}'` : family)).join(', ');
}

/** Builds a canonical slug id for a Penpot theme from its name. */
function canonicalThemeId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-|-$/gu, '');
  return `consultorio-${slug.length > 0 ? slug : 'theme'}`;
}

/** Reads a required non-empty string value from a DTCG or Penpot token node. */
function readTokenString(
  group: Record<string, unknown>,
  key: string,
  context: string,
): {
  readonly value: string;
  readonly description?: string;
} {
  const node = group[key];
  if (!isRecord(node) || typeof node['$value'] !== 'string' || node['$value'].trim().length === 0) {
    throw new Error(`Missing or invalid token "${context}.${key}"`);
  }
  const desc = typeof node['$description'] === 'string' ? node['$description'] : undefined;
  return { value: node['$value'], ...(desc !== undefined ? { description: desc } : {}) };
}

/** Reads a required font-family array (or comma-separated string) from a token node. */
function readFontFamilyToken(
  group: Record<string, unknown>,
  key: string,
  context: string,
): DtcgLeafToken<readonly string[]> {
  const node = group[key];
  if (!isRecord(node)) {
    throw new Error(`Missing fontFamily token "${context}.${key}"`);
  }
  const rawVal = node['$value'];
  let list: string[];
  if (Array.isArray(rawVal) && rawVal.every((item): item is string => typeof item === 'string')) {
    list = rawVal;
  } else if (typeof rawVal === 'string') {
    list = rawVal
      .split(',')
      .map((entry) => entry.trim().replace(/^['"]|['"]$/gu, ''))
      .filter((entry) => entry.length > 0);
  } else {
    throw new Error(`Invalid fontFamily token "${context}.${key}"`);
  }
  if (list.length === 0) {
    throw new Error(`Empty fontFamily token "${context}.${key}"`);
  }
  const desc = typeof node['$description'] === 'string' ? node['$description'] : undefined;
  return {
    $value: list,
    $type: 'fontFamily',
    ...(desc !== undefined ? { $description: desc } : {}),
  };
}

/** Reads a required dimension group (`spacing`, `radius`, or `borderWidth`) and rejects empty maps. */
function readDimensionGroup(
  rawGroup: unknown,
  context: string,
  requiredKeys: readonly string[],
): Record<string, DtcgLeafToken<string>> {
  if (!isRecord(rawGroup)) {
    throw new Error(`Missing token group "${context}"`);
  }
  const entries = Object.keys(rawGroup);
  if (entries.length === 0) {
    throw new Error(`Empty token group "${context}"`);
  }
  for (const key of requiredKeys) {
    if (!(key in rawGroup)) {
      throw new Error(`Incomplete token group "${context}": missing "${key}"`);
    }
  }
  const result: Record<string, DtcgLeafToken<string>> = {};
  for (const key of entries) {
    const parsed = readTokenString(rawGroup, key, context);
    result[key] = {
      $value: parsed.value,
      $type: 'dimension',
      ...(parsed.description !== undefined ? { $description: parsed.description } : {}),
    };
  }
  return result;
}

/** Reads a complete semantic color group (`light.color` or `dark.color`), rejecting missing/invalid hexes. */
function readColorGroup(
  rawGroup: unknown,
  context: string,
): Record<SemanticColorKey, DtcgLeafToken<string>> {
  if (!isRecord(rawGroup)) {
    throw new Error(`Missing color token group "${context}"`);
  }
  const entries = new Map<SemanticColorKey, DtcgLeafToken<string>>();
  for (const key of SEMANTIC_COLOR_KEYS) {
    const parsed = readTokenString(rawGroup, key, context);
    const hex = parsed.value.toLowerCase();
    if (!/^#[0-9a-f]{6}$/u.test(hex)) {
      throw new Error(`Invalid hex color at "${context}.${key}": ${parsed.value}`);
    }
    entries.set(key, {
      $value: hex,
      $type: 'color',
      ...(parsed.description !== undefined ? { $description: parsed.description } : {}),
    });
  }
  const get = (k: SemanticColorKey): DtcgLeafToken<string> => {
    const found = entries.get(k);
    if (found === undefined) {
      throw new Error(`Missing color token "${context}.${k}"`);
    }
    return found;
  };
  return {
    ground: get('ground'),
    surface: get('surface'),
    surfaceSubtle: get('surfaceSubtle'),
    ink: get('ink'),
    inkMuted: get('inkMuted'),
    borderCard: get('borderCard'),
    border: get('border'),
    borderStrong: get('borderStrong'),
    accent: get('accent'),
    accentHover: get('accentHover'),
    accentSubtle: get('accentSubtle'),
    onAccent: get('onAccent'),
    danger: get('danger'),
    dangerSubtle: get('dangerSubtle'),
    dangerBorder: get('dangerBorder'),
    onDanger: get('onDanger'),
    success: get('success'),
    successSubtle: get('successSubtle'),
    successBorder: get('successBorder'),
    onSuccess: get('onSuccess'),
  };
}

/** Parses and validates `$metadata.tokenSetOrder`. */
function parseTokenSetOrder(rawMetadata: unknown, context: string): readonly string[] {
  if (!isRecord(rawMetadata)) {
    throw new Error(`Missing $metadata in ${context}`);
  }
  const order = rawMetadata['tokenSetOrder'];
  if (
    !Array.isArray(order) ||
    order.length === 0 ||
    !order.every((item): item is string => typeof item === 'string' && item.length > 0)
  ) {
    throw new Error(`Invalid or empty $metadata.tokenSetOrder in ${context}`);
  }
  return order;
}

/** Parses and validates `$themes` dynamically from DTCG JSON or Penpot `tokensLib`. */
function parseThemes(
  rawThemes: unknown,
  tokenSetOrder: readonly string[],
  context: string,
): readonly DtcgThemeDefinition[] {
  if (!Array.isArray(rawThemes) || rawThemes.length === 0) {
    throw new Error(`Missing or empty $themes in ${context}`);
  }
  const themes: DtcgThemeDefinition[] = [];
  for (const [index, entry] of rawThemes.entries()) {
    if (!isRecord(entry)) {
      throw new Error(`Invalid $themes[${String(index)}] in ${context}`);
    }
    const name = entry['name'];
    const group = entry['group'];
    const rawSelected = entry['selectedTokenSets'];
    if (
      typeof name !== 'string' ||
      name.trim().length === 0 ||
      typeof group !== 'string' ||
      !isRecord(rawSelected)
    ) {
      throw new Error(`Incomplete $themes[${String(index)}] entry in ${context}`);
    }
    const normalizedSelected: Record<string, 'enabled' | 'source' | 'disabled'> = {};
    const orderedKeys = new Set<string>([...tokenSetOrder, ...Object.keys(rawSelected)]);
    for (const setKey of orderedKeys) {
      const state = rawSelected[setKey];
      if (state === 'enabled' || state === 'source' || state === 'disabled') {
        normalizedSelected[setKey] = state;
      } else if (state === undefined) {
        normalizedSelected[setKey] = 'disabled';
      } else {
        throw new Error(
          `Invalid selectedTokenSets state for "${setKey}" in $themes[${String(index)}] of ${context}`,
        );
      }
    }
    const rawId = entry['id'];
    const id =
      typeof rawId === 'string' && rawId.startsWith('consultorio-')
        ? rawId
        : canonicalThemeId(name);
    themes.push({
      id,
      name,
      group,
      selectedTokenSets: normalizedSelected,
    });
  }
  return themes;
}

/** Parses and validates a committed W3C DTCG `tokens.json` document. */
export function parseDtcgDocument(raw: unknown): DtcgDocument {
  if (!isRecord(raw)) {
    throw new Error('tokens.json root must be a JSON object');
  }
  const core = raw['core'];
  const light = raw['light'];
  const dark = raw['dark'];
  if (!isRecord(core) || !isRecord(light) || !isRecord(dark)) {
    throw new Error('tokens.json must contain core, light, and dark token sets');
  }
  const fontFamilyRaw = core['fontFamily'];
  const typographyRaw = core['typography'];
  if (!isRecord(fontFamilyRaw) || !isRecord(typographyRaw)) {
    throw new Error('tokens.json core must contain fontFamily and typography');
  }

  const spacing = readDimensionGroup(core['spacing'], 'core.spacing', REQUIRED_SPACING_KEYS);
  const radius = readDimensionGroup(core['radius'], 'core.radius', REQUIRED_RADIUS_KEYS);
  const borderWidth = readDimensionGroup(
    core['borderWidth'],
    'core.borderWidth',
    REQUIRED_BORDER_WIDTH_KEYS,
  );
  const sans = readFontFamilyToken(fontFamilyRaw, 'sans', 'core.fontFamily');
  const mono = readFontFamilyToken(fontFamilyRaw, 'mono', 'core.fontFamily');

  const typography: Record<string, DtcgLeafToken<DtcgTypographyValue>> = {};
  for (const key of REQUIRED_TYPOGRAPHY_KEYS) {
    if (!(key in typographyRaw)) {
      throw new Error(`Incomplete core.typography: missing "${key}"`);
    }
  }
  for (const [key, rawNode] of Object.entries(typographyRaw)) {
    if (!isRecord(rawNode) || !isRecord(rawNode['$value'])) {
      throw new Error(`Invalid typography token "core.typography.${key}"`);
    }
    const val = rawNode['$value'];
    const fam = val['fontFamily'];
    const fontSize = val['fontSize'];
    const fontWeight = val['fontWeight'];
    const lineHeight = val['lineHeight'];
    const letterSpacing = val['letterSpacing'];
    if (
      !Array.isArray(fam) ||
      !fam.every((item): item is string => typeof item === 'string') ||
      typeof fontSize !== 'string' ||
      typeof fontWeight !== 'number' ||
      typeof lineHeight !== 'number' ||
      typeof letterSpacing !== 'string'
    ) {
      throw new Error(`Invalid typography value at "core.typography.${key}"`);
    }
    const desc = typeof rawNode['$description'] === 'string' ? rawNode['$description'] : undefined;
    typography[key] = {
      $type: 'typography',
      ...(desc !== undefined ? { $description: desc } : {}),
      $value: { fontFamily: fam, fontSize, fontWeight, lineHeight, letterSpacing },
    };
  }

  const tokenSetOrder = parseTokenSetOrder(raw['$metadata'], 'tokens.json');
  const themes = parseThemes(raw['$themes'], tokenSetOrder, 'tokens.json');

  return {
    core: {
      spacing,
      radius,
      borderWidth,
      fontFamily: { sans, mono },
      typography,
    },
    light: { color: readColorGroup(light['color'], 'light.color') },
    dark: { color: readColorGroup(dark['color'], 'dark.color') },
    $themes: themes,
    $metadata: { tokenSetOrder },
  };
}

/** Reads a numeric value from a Penpot token node (`number` or numeric `string`). */
function readTokenNumber(group: Record<string, unknown>, key: string, context: string): number {
  const node = group[key];
  if (!isRecord(node)) {
    throw new Error(`Missing numeric token "${context}.${key}"`);
  }
  const raw = node['$value'];
  const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN;
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid numeric token "${context}.${key}"`);
  }
  return parsed;
}

/**
 * Reads every token family (`color`, `spacing`, `radius`, `borderWidth`, `fontFamily`,
 * per-style typography families/metrics, `$themes`, and `$metadata`) directly from Penpot's
 * native `data.tokensLib`.
 *
 * Rejects empty or incomplete responses instead of falling back to hardcoded values.
 */
export function readDtcgFromPenpotTokensLib(
  fileData: Readonly<Record<string, unknown>>,
): DtcgDocument {
  const tokensLib = fileData['tokensLib'] ?? fileData['tokens-lib'];
  if (!isRecord(tokensLib)) {
    throw new Error('Penpot file data is missing native tokensLib');
  }
  const core = tokensLib['core'];
  const light = tokensLib['light'];
  const dark = tokensLib['dark'];
  if (!isRecord(core) || !isRecord(light) || !isRecord(dark)) {
    throw new Error('Penpot tokensLib is incomplete: expected core, light, and dark sets');
  }

  const spacing = readDimensionGroup(
    core['spacing'],
    'tokensLib.core.spacing',
    REQUIRED_SPACING_KEYS,
  );
  const radius = readDimensionGroup(core['radius'], 'tokensLib.core.radius', REQUIRED_RADIUS_KEYS);
  const borderWidth = readDimensionGroup(
    core['borderWidth'],
    'tokensLib.core.borderWidth',
    REQUIRED_BORDER_WIDTH_KEYS,
  );
  const fontFamilyRaw = core['fontFamily'];
  if (!isRecord(fontFamilyRaw)) {
    throw new Error('Penpot tokensLib is incomplete: missing core.fontFamily');
  }
  const sans = readFontFamilyToken(fontFamilyRaw, 'sans', 'tokensLib.core.fontFamily');
  const mono = readFontFamilyToken(fontFamilyRaw, 'mono', 'tokensLib.core.fontFamily');

  const typeFontFamilyRaw = core['typographyFontFamily'];
  const fontSizeRaw = core['fontSize'];
  const fontWeightRaw = core['fontWeight'];
  const lineHeightRaw = core['lineHeight'];
  const letterSpacingRaw = core['letterSpacing'];
  if (
    !isRecord(typeFontFamilyRaw) ||
    !isRecord(fontSizeRaw) ||
    !isRecord(fontWeightRaw) ||
    !isRecord(lineHeightRaw) ||
    !isRecord(letterSpacingRaw)
  ) {
    throw new Error(
      'Penpot tokensLib is incomplete: missing core.typographyFontFamily, core.fontSize, core.fontWeight, core.lineHeight, or core.letterSpacing',
    );
  }

  const typography: Record<string, DtcgLeafToken<DtcgTypographyValue>> = {};
  for (const key of REQUIRED_TYPOGRAPHY_KEYS) {
    if (!(key in fontSizeRaw)) {
      throw new Error(`Penpot tokensLib is incomplete: missing typography key "${key}"`);
    }
  }
  for (const key of Object.keys(fontSizeRaw)) {
    const family = readFontFamilyToken(
      typeFontFamilyRaw,
      key,
      'tokensLib.core.typographyFontFamily',
    );
    const size = readTokenString(fontSizeRaw, key, 'tokensLib.core.fontSize');
    const weight = readTokenNumber(fontWeightRaw, key, 'tokensLib.core.fontWeight');
    const lineHeight = readTokenNumber(lineHeightRaw, key, 'tokensLib.core.lineHeight');
    const letterSpacing = readTokenString(letterSpacingRaw, key, 'tokensLib.core.letterSpacing');
    typography[key] = {
      $type: 'typography',
      ...(size.description !== undefined ? { $description: size.description } : {}),
      $value: {
        fontFamily: family.$value,
        fontSize: size.value,
        fontWeight: weight,
        lineHeight,
        letterSpacing: letterSpacing.value,
      },
    };
  }

  const tokenSetOrder = parseTokenSetOrder(tokensLib['$metadata'], 'Penpot tokensLib');
  const themes = parseThemes(tokensLib['$themes'], tokenSetOrder, 'Penpot tokensLib');

  return {
    core: {
      spacing,
      radius,
      borderWidth,
      fontFamily: { sans, mono },
      typography,
    },
    light: { color: readColorGroup(light['color'], 'tokensLib.light.color') },
    dark: { color: readColorGroup(dark['color'], 'tokensLib.dark.color') },
    $themes: themes,
    $metadata: { tokenSetOrder },
  };
}

/** Serializes a DTCG document deterministically with inline short string arrays matching Prettier. */
export function serializeDtcgJson(doc: DtcgDocument): string {
  const raw = `${JSON.stringify(doc, null, 2)}\n`;
  return raw.replace(/\[\n((?:\s+"[^"]+",?\n)+)\s+\]/gu, (match, inner: string) => {
    const items = inner
      .trim()
      .split('\n')
      .map((line) => line.trim().replace(/,$/u, ''));
    const singleLine = `[${items.join(', ')}]`;
    return singleLine.length <= 80 ? singleLine : match;
  });
}

/** Generates a Tailwind v4 `theme.css` stylesheet directly from a DTCG `tokens.json` document. */
export function generateTailwindThemeCss(doc: DtcgDocument): string {
  const lines: string[] = [
    '/*',
    ' * Consultorio design tokens — Tailwind CSS v4 theme.',
    ' * Generated from apps/clinic/design/tokens.json by apps/clinic/design/scripts/export-tokens.ts.',
    ' * Do not hand-edit; edit tokens.json (or export from Penpot) and re-run export-tokens.ts.',
    ' */',
    '',
    ':root {',
    '  color-scheme: light;',
  ];

  for (const key of SEMANTIC_COLOR_KEYS) {
    lines.push(`  --clinic-color-${toKebabCase(key)}: ${doc.light.color[key].$value};`);
  }
  lines.push('}', '');

  lines.push('@media (prefers-color-scheme: dark) {', "  :root:not([data-theme='light']) {");
  lines.push('    color-scheme: dark;');
  for (const key of SEMANTIC_COLOR_KEYS) {
    lines.push(`    --clinic-color-${toKebabCase(key)}: ${doc.dark.color[key].$value};`);
  }
  lines.push('  }', '}', '');

  lines.push(".dark,\n[data-theme='dark'] {", '  color-scheme: dark;');
  for (const key of SEMANTIC_COLOR_KEYS) {
    lines.push(`  --clinic-color-${toKebabCase(key)}: ${doc.dark.color[key].$value};`);
  }
  lines.push('}', '');

  lines.push('@theme inline {');
  lines.push('  /* Semantic colors (resolved dynamically for light and dark themes) */');
  for (const key of SEMANTIC_COLOR_KEYS) {
    const kebab = toKebabCase(key);
    lines.push(`  --color-${kebab}: var(--clinic-color-${kebab});`);
  }

  lines.push('', '  /* Typography families */');
  lines.push(`  --font-sans: ${formatFontStack(doc.core.fontFamily.sans.$value)};`);
  lines.push(`  --font-mono: ${formatFontStack(doc.core.fontFamily.mono.$value)};`);

  lines.push('', '  /* Type scale */');
  for (const [key, token] of Object.entries(doc.core.typography)) {
    const kebab = toKebabCase(key);
    lines.push(`  --text-${kebab}: ${token.$value.fontSize};`);
    lines.push(`  --text-${kebab}--line-height: ${String(token.$value.lineHeight)};`);
    lines.push(`  --text-${kebab}--letter-spacing: ${token.$value.letterSpacing};`);
    lines.push(`  --text-${kebab}--font-weight: ${String(token.$value.fontWeight)};`);
  }

  lines.push('', '  /* Spacing scale */');
  for (const [key, token] of Object.entries(doc.core.spacing)) {
    lines.push(`  --spacing-${key}: ${token.$value};`);
  }

  lines.push('', '  /* Corner radii */');
  for (const [key, token] of Object.entries(doc.core.radius)) {
    lines.push(`  --radius-${toKebabCase(key)}: ${token.$value};`);
  }

  lines.push('', '  /* Border widths */');
  for (const [key, token] of Object.entries(doc.core.borderWidth)) {
    lines.push(`  --border-width-${toKebabCase(key)}: ${token.$value};`);
  }

  lines.push('}', '');
  return lines.join('\n');
}

/** Converts an sRGB 0..255 channel to linear luminance space. */
function srgbToLinear(channel: number): number {
  const normalized = channel / 255;
  return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
}

/** Computes WCAG 2.1 relative luminance for a `#rrggbb` color string. */
export function relativeLuminance(hex: string): number {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(hex);
  if (match === null) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  const r = Number.parseInt(match[1] ?? '00', 16);
  const g = Number.parseInt(match[2] ?? '00', 16);
  const b = Number.parseInt(match[3] ?? '00', 16);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

/** Computes WCAG 2.1 contrast ratio between two `#rrggbb` colors. */
export function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Evaluates all required light and dark text (>= 4.5:1) and control border (>= 3.0:1) pairs. */
export function checkTokenContrast(doc: DtcgDocument): readonly ContrastCheckResult[] {
  const results: ContrastCheckResult[] = [];
  const modes: ReadonlyArray<{
    readonly mode: 'light' | 'dark';
    readonly palette: Readonly<Record<SemanticColorKey, DtcgLeafToken<string>>>;
  }> = [
    { mode: 'light', palette: doc.light.color },
    { mode: 'dark', palette: doc.dark.color },
  ];

  for (const { mode, palette } of modes) {
    for (const pair of CONTRAST_PAIRS) {
      const foreground = palette[pair.foreground].$value;
      const background = palette[pair.background].$value;
      const ratio = contrastRatio(foreground, background);
      results.push({
        kind: pair.kind,
        mode,
        label: pair.label,
        foreground,
        background,
        ratio: Math.round(ratio * 100) / 100,
        minRatio: pair.minRatio,
        ok: ratio >= pair.minRatio,
      });
    }
  }

  return results;
}
