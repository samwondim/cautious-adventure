import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * PORT_PLAN.md 18.3.8: every text and background pair of the design tokens, in both themes. The tokens are read
 * from `app/theme.css` itself, so the test cannot drift from what the pages use.
 */
const css = readFileSync(path.join(process.cwd(), 'app/theme.css'), 'utf8');

function block(selectorStart: string): Record<string, string> {
  const start = css.indexOf(selectorStart);
  if (start === -1) throw new Error(`no ${selectorStart} block in theme.css`);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim().replace(/\s*\/\*.*$/, '')]));
}

const dark = block(":root,\n[data-theme='dark']");
const light = { ...dark, ...block("[data-theme='light']") };

const hexToRgb = (hex: string): [number, number, number] => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`token is not a 6-digit hex colour: ${hex}`);
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const SURFACES = ['bg', 'bg-2', 'hover'];
const STATUS = ['ok', 'err', 'warn'];

/** [foreground token, background tokens, minimum ratio, why] */
const PAIRS: [string, string[], number, string][] = [
  ['text', [...SURFACES, ...STATUS.map((s) => `${s}-bg`)], 4.5, 'body text'],
  ['muted', SURFACES, 4.5, 'labels and secondary text'],
  ['muted-2', SURFACES, 3, 'non-essential meta only (large-text threshold)'],
  ['accent', SURFACES, 4.5, 'links, active tab, selected filter'],
  ['on-accent', ['accent'], 4.5, 'the primary button'],
  ['err', SURFACES, 4.5, 'error text and destructive actions'],
  ['err-ink', ['err-bg'], 4.5, 'error badge label and inline error'],
  ['ok-ink', ['ok-bg'], 4.5, 'ok badge label'],
  ['warn-ink', ['warn-bg'], 4.5, 'warn badge label'],
  ['warn', ['bg', 'bg-2'], 4.5, 'warning text'],
  // Not text: the focus ring and the status dots must stay visible against the surfaces (3:1).
  ['accent', ['bg', 'bg-2'], 3, 'focus ring'],
  ['ok', ['bg-2', 'ok-bg'], 3, 'status dot'],
  ['err', ['err-bg'], 3, 'status dot'],
  ['warn', ['warn-bg'], 3, 'status dot'],
];

describe.each([
  ['dark', dark],
  ['light', light],
] as const)('%s theme contrast', (_name, tokens) => {
  for (const [fg, bgs, min, why] of PAIRS) {
    for (const bg of bgs) {
      it(`${fg} on ${bg} is at least ${min}:1 (${why})`, () => {
        const ratio = contrast(tokens[fg]!, tokens[bg]!);
        expect(ratio, `${fg} ${tokens[fg]} on ${bg} ${tokens[bg]} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(min);
      });
    }
  }
});

describe('theme.css', () => {
  it('defines every token the pairs use in both themes', () => {
    for (const tokens of [dark, light]) {
      for (const [fg, bgs] of PAIRS) for (const t of [fg, ...bgs]) expect(tokens[t], t).toBeDefined();
    }
  });

  it('is the only place with a raw colour value: no component or page uses a hex colour or rgb()', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== 'coming-soon') walk(full); // the placeholder page is removed once every legacy URL has a real page
        } else if (/\.(tsx|css)$/.test(entry.name) && entry.name !== 'theme.css') {
          const src = readFileSync(full, 'utf8');
          if (/#[0-9a-fA-F]{3,8}\b(?![^\s"'`]*[(/])/.test(src.replace(/&#\d+;/g, ''))) offenders.push(path.relative(process.cwd(), full));
        }
      }
    };
    walk(path.join(process.cwd(), 'app'));
    walk(path.join(process.cwd(), 'src/components'));
    expect(offenders).toEqual([]);
  });
});
