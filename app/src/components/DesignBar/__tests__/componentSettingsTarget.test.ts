import { expect, it } from 'vitest';
import { componentSettingsTarget } from '../componentSettingsTarget';

const PAGE = 'src/pages/index.astro', BTN = 'src/components/Button.astro', ICON = 'src/components/Icon.astro';
const loc = (file: string, line: number, column = 1) => ({ file, line, column });
const key = (file: string, line: number, p: string) => `${file}:${line}:1~p${p.padEnd(16, '0')}`;
const main = `${PAGE}:4:1`, root = key(BTN, 9, 'a'), label = key(BTN, 10, 'a'), icon = key(ICON, 1, 'b');
const scan = (usageFile = PAGE) => new Map<string, Parameters<typeof componentSettingsTarget>[1] extends ReadonlyMap<string, infer N> ? N : never>([
  [main, { parentKey: null, sourceLocation: loc(PAGE, 4) }],
  [root, { parentKey: main, sourceLocation: loc(BTN, 9), usageLocation: loc(usageFile, 5, 3) }],
  [label, { parentKey: root, sourceLocation: loc(BTN, 10), usageLocation: loc(usageFile, 5, 3) }],
  [icon, { parentKey: root, sourceLocation: loc(ICON, 1), usageLocation: loc(BTN, 11, 3) }],
]);

it('any part of a button, also a nested icon, shows the button on the page', () => {
  for (const k of [root, label, icon]) {
    expect(componentSettingsTarget(k, scan(), PAGE)).toEqual({ rootKey: root, component: BTN, usage: loc(PAGE, 5, 3), readOnly: null });
  }
});
it("the page's own element shows nothing", () => {
  expect(componentSettingsTarget(main, scan(), PAGE)).toBeNull();
});
it('a button a layout places is read-only', () => {
  expect(componentSettingsTarget(label, scan('src/layouts/Main.astro'), PAGE)).toMatchObject({ rootKey: root, readOnly: 'placed-elsewhere' });
});
it('one tag drawing several copies is read-only', () => {
  const s = scan();
  s.set(key(BTN, 9, 'c'), { ...s.get(root)! });
  expect(componentSettingsTarget(root, s, PAGE)?.readOnly).toBe('loop');
});
