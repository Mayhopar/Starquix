import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SourceLocation } from '@/bridge/types';
import type { DurableFileChange } from '../types';
import type { SetFile, SetPlan } from '../componentSetProperties';
import { locationAt } from '../componentPageLayout';
import { parseComponentManifest, propDefaults } from '@/core/manifest/parseManifest';
import { acceptFileChanges } from '../fileAcceptance';
import { transform } from '@astrojs/compiler';

const io = vi.hoisted(() => ({
  sources: new Map<string, string>(), importers: [] as string[], pending: [] as DurableFileChange[],
  batches: [] as DurableFileChange[][], resolve: vi.fn(), finish: vi.fn(),
}));
vi.mock('@/utils/sqLocalBase', () => ({
  localFetch: async () => ({ ok: true, json: async () => ({ importers: io.importers }) }),
}));
vi.mock('../projectedSource', () => ({
  readProjectedSourceState: async (_id: string, file: string) => io.sources.get(file) ?? null,
  projectedSourceFiles: () => io.pending,
}));
vi.mock('../sourceGesture', () => ({ prepareSourceGesture: () => ({ resolve: io.resolve }) }));
vi.mock('../fileAcceptance', () => ({
  acceptFileChanges: vi.fn(async (_folder: string, plan: () => Promise<DurableFileChange[]>) => {
    const files = await plan();
    if (files.length) io.batches.push(files);
    return { revision: 1 };
  }),
  finishAcceptedFiles: io.finish,
}));

import {
  planAddBooleanProperty, planBindBoolean, planUnbindBoolean, readBooleanBinding, planRemoveBooleanProperty,
  bindBooleanOnComponent, removeBooleanPropertyOnComponent, readComponentProperties,
  planAddTextProperty, planBindText, readTextBinding, planUnbindText, planRemoveTextProperty,
  bindTextOnComponent, removeTextPropertyOnComponent, planRenameComponentProperty,
  planSetComponentPropertyDefault, setComponentPropertyDefault,
} from '../componentProperties';

const componentPath = 'src/components/P.astro';
const site = 'src/pages/index.astro';
const page = 'src/component-pages/Page1.astro';
const usage = (markup: string) => "---\nimport P from '../components/P.astro';\n---\n" + markup;
const root = '<p class:list={["px-4", className]}>Type here</p>';
const plain = '---\nconst { class: className } = Astro.props;\n---\n' + root + '\n';
const set = [
  '---', 'interface Props {', "  variant?: 'A' | 'B';", '  class?: string;', '}',
  "const { variant = 'A', class: className } = Astro.props;", '---',
  "{variant === 'A' && <div>" + root + '</div>}', "{variant === 'B' && <div>" + root + '</div>}', '',
].join('\n');
const input = (componentSource: string, importers: SetFile[] = []) => ({ componentSource, componentPath, importers });
const at = (source: string, needle = '<p'): SourceLocation => {
  expect(source).toContain(needle);
  return { ...locationAt(source, source.indexOf(needle)), file: componentPath };
};
function after(plan: SetPlan) {
  expect(plan.reason).toBeUndefined();
  expect(plan.files[0].file).toBe(componentPath);
  return plan.files[0].afterSource!;
}
const refused = (plan: SetPlan) => expect(plan).toEqual({ files: [], reason: expect.stringMatching(/\w+/) });
const addShow = (source = plain) => after(planAddBooleanProperty(input(source), 'show', true));
const args = { projectId: 'p', projectPath: '/project', componentPath };
beforeEach(() => {
  io.sources.clear();
  io.importers = [];
  io.pending = [];
  io.batches = [];
  io.resolve.mockReset().mockImplementation(async location => location);
  io.finish.mockReset();
});

describe('boolean properties', () => {
  it.each([plain, set, root, '---\n---\n' + root, plain.replace(/\n/g, '\r\n')])('round trips the exact source %#', source => {
    const added = addShow(source);
    expect(added).toContain('  show?: boolean;');
    expect(added).toContain('show = true');
    expect(added).toContain(root);
    expect(parseComponentManifest(added).props).toContainEqual(expect.objectContaining({ name: 'show', control: { kind: 'boolean' } }));
    expect(propDefaults(added).show).toBe(true);
    expect(after(planRemoveBooleanProperty(input(added), 'show'))).toBe(source);
  });

  it('retains the other property and its default when the first is removed', () => {
    const source = after(planAddBooleanProperty(input(addShow()), 'visible', false));
    const remaining = after(planRemoveBooleanProperty(input(source), 'show'));
    expect(readComponentProperties(remaining)).toEqual([{ name: 'visible', kind: 'boolean', defaultValue: false }]);
    expect(after(planRemoveBooleanProperty(input(remaining), 'visible'))).toBe(plain);
  });

  it.each(['', 'class', 'className', 'foo-bar', 'await', 'Astro', 'variant'])('refuses invalid or taken name "%s"', name => {
    refused(planAddBooleanProperty(input(set), name, true));
  });

  it('wraps and unwraps the selected layer without changing any of its bytes', () => {
    const source = addShow();
    expect(readBooleanBinding(source, at(source))).toBeNull();
    const bound = after(planBindBoolean(input(source), at(source), 'show'));
    expect(bound).toBe(source.replace(root, '{show && ' + root + '}'));
    expect(readBooleanBinding(bound, at(bound))).toBe('show');
    refused(planBindBoolean(input(bound), at(bound), 'show'));
    expect(after(planUnbindBoolean(input(bound), at(bound)))).toBe(source);
  });

  it('refuses unknown properties, stale coordinates, already guarded roots and cross-file writes', () => {
    const source = addShow(set);
    refused(planBindBoolean(input(source), at(source), 'missing'));
    refused(planBindBoolean(input(source), at(source, '<div'), 'show'));
    refused(planBindBoolean(input(source), { ...at(source), column: 1 }, 'show'));
    refused(planBindBoolean(input(source), { ...at(source), file: site }, 'show'));
    refused(planUnbindBoolean(input(source), at(source)));
    refused(planRemoveBooleanProperty(input(source), 'variant'));
    expect(readBooleanBinding(source, { file: componentPath, line: 999, column: 1 })).toBeNull();
  });

  it('unwraps every nested guard, keeping variant tests, other guards, comments and class lists intact', () => {
    const original = set.replaceAll(root, '<section>' + root + '</section>') + '<!-- {show && <b/>} -->';
    const guarded = addShow(original).replaceAll('<section>' + root + '</section>', '{show && <section>{show && ' + root + '}</section>}');
    expect(after(planRemoveBooleanProperty(input(guarded), 'show'))).toBe(original);
  });

  it('cleans every explicit attribute of the imported component, including aliases, and skips unrelated bytes', () => {
    const aliases = usage('<P show={false} />\n<P show />\n<Q show />\n<!-- <P show /> -->\n<script>const tag = "<P show />"</script>');
    const other = usage('<Alias class:list={["show", extra]} show={flags.ok} />').replace('import P ', 'import Alias ');
    const result = planRemoveBooleanProperty(input(addShow(), [
      { file: site, source: aliases }, { file: page, source: other }, { file: 'src/pages/a.astro', source: usage('<P />') },
    ]), 'show');
    expect(result.files).toEqual([
      { file: componentPath, beforeSource: addShow(), afterSource: plain },
      { file: site, beforeSource: aliases, afterSource: aliases.replace('<P show={false} />\n<P show />', '<P />\n<P />') },
      { file: page, beforeSource: other, afterSource: other.replace(' show={flags.ok}', '') },
    ]);
  });

  it('refuses to leave unsupported code references dangling or edit class expressions', () => {
    const source = addShow().replace('className]}', 'className, show]}');
    refused(planRemoveBooleanProperty(input(source), 'show'));
    refused(planRemoveBooleanProperty(input(addShow() + '{show ? <p/> : null}'), 'show'));
  });

  it('resolves the selected layer on projected bytes and accepts a single reversible change', async () => {
    const source = addShow();
    io.sources.set(componentPath, source);
    io.resolve.mockResolvedValue(at(source));
    const scanned = at(plain);
    expect(await bindBooleanOnComponent(args, scanned, 'show')).toEqual({ ok: true });
    expect(io.resolve).toHaveBeenCalledWith(scanned);
    expect(io.batches).toEqual([[{ file: componentPath, beforeSource: source, afterSource: source.replace(root, '{show && ' + root + '}'), identityMaps: [expect.anything()] }]]);
    expect(io.finish).toHaveBeenCalledOnce();
  });

  it('accepts one batch for disk and newly projected importers and no batch on read failure', async () => {
    io.sources.set(componentPath, addShow());
    io.importers = [site];
    expect(await removeBooleanPropertyOnComponent(args, 'show')).toMatchObject({ ok: false });
    expect(io.batches).toHaveLength(0);
    io.sources.set(site, usage('<P show={false} />'));
    io.sources.set(page, usage('<P show />'));
    io.pending = [{ file: page, beforeSource: null, afterSource: io.sources.get(page)! }];
    expect(await removeBooleanPropertyOnComponent(args, 'show')).toEqual({ ok: true });
    expect(io.batches.map(batch => batch.map(f => f.file))).toEqual([[componentPath, site, page]]);
  });
});

const addLabel = (source = plain, value = '') => after(planAddTextProperty(input(source), 'label', value));
describe('text properties', () => {
  it('adopts the old literal, then restores exact source on detach and removal', () => {
    const source = addLabel();
    expect(source).toContain('  label?: string;');
    expect(source).toContain("label = ''");
    expect(readTextBinding(source, at(source))).toBeNull();
    const bound = after(planBindText(input(source), at(source), 'label'));
    expect(bound).toContain(root.replace('Type here', '{label}'));
    expect(bound).toContain("label = 'Type here'");
    expect(readTextBinding(bound, at(bound))).toBe('label');
    expect(after(planUnbindText(input(bound), at(bound)))).toBe(source);
    expect(after(planRemoveTextProperty(input(bound), 'label'))).toBe(plain);
  });

  it.each([true, false])('decodes HTML references exactly once for binding, unbinding and removal (new %s)', create => {
    const text = '&copy; Tom &mdash; Sue &NotEqualTilde; &#x1F680; &amp;copy; &lt;b&gt; &lbrace;x&rbrace;';
    const original = plain.replace('Type here', text);
    const source = create ? original : addLabel(original);
    const bound = after(planBindText(input(source), at(source), 'label', create));
    expect(propDefaults(bound).label).toBe('© Tom — Sue ≂\u0338 🚀 &copy; <b> {x}');
    const escaped = '© Tom — Sue ≂\u0338 🚀 &amp;copy; &lt;b&gt; &#123;x&#125;';
    expect(after(planUnbindText(input(bound), at(bound)))).toContain(root.replace('Type here', escaped));
    expect(after(planRemoveTextProperty(input(bound), 'label'))).toBe(plain.replace('Type here', escaped));
  });

  it('unbinding only one layer leaves a shared default in use', () => {
    const source = addLabel(plain + '<span>Different</span>');
    const first = after(planBindText(input(source), at(source), 'label'));
    const both = after(planBindText(input(first), at(first, '<span'), 'label'));
    const detached = after(planUnbindText(input(both), at(both)));
    expect(detached).toContain("label = 'Type here'");
    expect(detached).toContain(root + '\n<span>{label}</span>');
    expect(after(planRemoveTextProperty(input(both), 'label'))).toBe(plain + '<span>Type here</span>');
  });

  it('keeps explicit defaults and escapes them for both Astro and JavaScript', () => {
    const value = "It's $&, \\ \"ok\"\n<script>{alert(1)}</script>";
    const source = addLabel(addShow(set), value);
    expect(propDefaults(source).label).toBe(value);
    const bound = after(planBindText(input(source), at(source), 'label'));
    expect(readComponentProperties(bound)).toEqual([
      { name: 'show', kind: 'boolean', defaultValue: true },
      { name: 'label', kind: 'text', defaultValue: value },
    ]);
    const literal = "It's $&amp;, \\ \"ok\"\n&lt;script&gt;&#123;alert(1)&#125;&lt;/script&gt;";
    expect(after(planUnbindText(input(bound), at(bound)))).toBe(source.replace('Type here', () => literal));
    expect(after(planRemoveTextProperty(input(bound), 'label'))).toBe(addShow(set).replace('Type here', () => literal));
  });

  it('round trips escaped literal text and CRLF, including commas and apostrophes', () => {
    const original = plain.replace('Type here', "It's you, me &amp; &#123;them&#125;\nNext").replace(/\n/g, '\r\n');
    const source = addLabel(original);
    const bound = after(planBindText(input(source), at(source), 'label'));
    expect(propDefaults(bound).label).toBe("It's you, me & {them}\r\nNext");
    expect(after(planUnbindText(input(bound), at(bound)))).toBe(source);
    expect(after(planRemoveTextProperty(input(bound), 'label'))).toBe(original);
  });

  it.each(['<p><b>Nested</b></p>', '<p>{label}</p>', '<p>{fn()}</p>', '<p/>', '<p set:html={html}></p>'])('refuses non-literal %s', body => {
    const source = addLabel(body);
    refused(planBindText(input(source), at(source), 'label'));
  });

  it('keeps unrelated expressions, class lists, comments, scripts and attributes byte for byte', () => {
    const source = plain + '<p title="{label}">Buy {label}!</p><!-- {label} --><script>const s = "{label}"</script>';
    const withLabel = addLabel(source, 'Now');
    const siteSource = usage('<P label="Buy" />\n<P label={copy} subtitle="label" />\n<P {label} />');
    const result = planRemoveTextProperty(input(withLabel, [{ file: site, source: siteSource }]), 'label');
    expect(after(result)).toBe(source.replace('Buy {label}', 'Buy Now'));
    expect(result.files[1].afterSource).toBe(usage('<P />\n<P subtitle="label" />\n<P />'));
  });

  it('keeps literal examples intact without skipping later text bindings', () => {
    const text = '<textarea><!--</textarea><pre is:raw>{label}<script></pre><iframe>{label}</iframe>';
    const source = addLabel(plain + text + '<title>{label}</title><p>{label}</p>', 'Welcome');
    expect(after(planRemoveTextProperty(input(source), 'label'))).toBe(plain + text + '<title>Welcome</title><p>Welcome</p>');
    expect(after(planRenameComponentProperty(input(source), 'label', 'caption')))
      .toContain(text + '<title>{caption}</title><p>{caption}</p>');
  });

  it('refuses unsupported property references and wrong kinds with no partial edits', () => {
    const source = addLabel(addShow());
    refused(planBindText(input(source), at(source), 'show'));
    refused(planUnbindText(input(source), at(source)));
    refused(planRemoveTextProperty(input(source), 'show'));
    refused(planRemoveTextProperty(input(source + '<p>{label.trim()}</p>'), 'label'));
    refused(planRemoveTextProperty(input(source.replace('className]}', 'className, label]}')), 'label'));
  });

  it('creates and binds a text property in one accepted revision, then removes all usages in one revision', async () => {
    io.sources.set(componentPath, plain);
    expect(await bindTextOnComponent(args, at(plain), 'Property1', true)).toEqual({ ok: true });
    const bound = io.batches[0][0].afterSource!;
    expect(io.batches[0]).toHaveLength(1);
    expect(io.batches[0][0].beforeSource).toBe(plain);
    expect(bound).toContain("Property1 = 'Type here'");
    expect(bound).toContain('>{Property1}</p>');
    io.sources.set(componentPath, bound);
    io.importers = [site];
    io.sources.set(site, usage('<P Property1="Buy" />'));
    expect(await removeTextPropertyOnComponent(args, 'Property1')).toEqual({ ok: true });
    expect(io.batches[1].map(f => f.afterSource)).toEqual([plain, usage('<P />')]);
  });
});

describe('property editor gestures', () => {
  it('updates commented and compact default imports on disk and in the projection', async () => {
    io.sources.set(componentPath, addShow());
    io.importers = [site];
    const disk = "---\nimport Copy from /* copy */ '../components/P.astro';\n---\n<Copy show />";
    const pending = "---\nimport P from'../components/P.astro';\n---\n<P show />";
    io.sources.set(site, disk);
    io.sources.set(page, pending);
    io.pending = [{ file: page, beforeSource: null, afterSource: pending }];
    expect(await removeBooleanPropertyOnComponent(args, 'show')).toEqual({ ok: true });
    expect(io.batches[0].map(change => change.afterSource)).toEqual([plain, disk.replace(' show', ''), pending.replace(' show', '')]);
    const rename = planRenameComponentProperty(input(addShow(), [{ file: site, source: disk }]), 'show', 'visible');
    expect(rename.files[1].afterSource).toBe(disk.replace(' show', ' visible'));
  });

  it('refuses incomplete importer responses instead of assuming no references', async () => {
    io.sources.set(componentPath, addShow());
    io.importers = [null as unknown as string];
    expect(await removeBooleanPropertyOnComponent(args, 'show')).toMatchObject({ ok: false });
    expect(io.batches).toHaveLength(0);
  });

  it.each([
    '<textarea><P label="example" /></textarea>', '<title><P label="example" /></title>',
    '<pre is:raw><!-- <P label="example" /></pre>', '<div is:raw><script></div>',
    '<iframe><P label="example" /></iframe>', '<style></stylex><P label="example" /></style>',
  ])('only updates live overrides outside %s', text => {
    const source = usage(text + '<P label="one" />{ok && <P label="two" />}');
    const target = input(addLabel(), [{ file: site, source }]);
    expect(planRenameComponentProperty(target, 'label', 'Title').files[1]?.afterSource)
      .toBe(usage(text + '<P Title="one" />{ok && <P Title="two" />}'));
    expect(planRemoveTextProperty(target, 'label').files[1]?.afterSource).toBe(usage(text + '<P />{ok && <P />}'));
  });

  it.each([
    ['const Copy = P;', '<Copy Label="two" />'],
    ['const Copy = (P as typeof P)!;', '<Copy Label="two" />'],
    ['', '<P {...{ Label: "two" }} />'],
    ['', '<P {...props} />'],
    ['', '{[P].map(Copy => <Copy Label="two" />)}'],
    ['', '<Widget item={P} />'],
    ['', '<textarea>unfinished<P Label="two" />'],
  ])('refuses the whole edit for ambiguous uses %s %s', (code, tail) => {
    const source = usage('<P Label="one" />' + tail).replace(';', ';' + code);
    const bound = after(planBindText(input(plain), at(plain), 'Label', true));
    const target = input(bound, [{ file: site, source }]);
    refused(planRenameComponentProperty(target, 'Label', 'Title'));
    refused(planRemoveTextProperty(target, 'Label'));
  });

  it('refuses a mixed declaration before changing either Text override', () => {
    const source = usage('<P Label="one" /><Copy Label="two" />').replace('import P', 'import P, { default as Copy }');
    const bound = after(planBindText(input(plain), at(plain), 'Label', true));
    const target = input(bound, [{ file: site, source }]);
    refused(planRenameComponentProperty(target, 'Label', 'Title'));
    refused(planRemoveTextProperty(target, 'Label'));
  });

  it('refuses unsupported imports even alongside an editable binding, without a partial property change', () => {
    const source = usage('<P show /><Copy show />').replace('import P', "import { default as Copy } from '../components/P.astro';\nimport P");
    const target = input(addShow(), [{ file: site, source }]);
    refused(planRemoveBooleanProperty(target, 'show'));
    refused(planRenameComponentProperty(target, 'show', 'visible'));
  });

  it('renames typed fields, defaults, bindings, and importer attributes without touching literal content', () => {
    const source = addLabel(addShow(), 'show label').replace(root, '{show && ' + root.replace('Type here', '{label}') + '}');
    const importer = usage('<P show={false} label="show label" />');
    const rename = planRenameComponentProperty(input(source, [{ file: site, source: importer }]), 'show', 'visible');
    expect(after(rename)).toBe(source.replace('show?:', 'visible?:').replace('show =', 'visible =').replace('{show &&', '{visible &&'));
    expect(rename.files[1].afterSource).toBe(importer.replace(' show=', ' visible='));
    expect(after(planRenameComponentProperty(input(source), 'label', 'caption'))).toBe(
      source.replace('label?:', 'caption?:').replace('label =', 'caption =').replace('{label}', '{caption}'));
    refused(planRenameComponentProperty(input(source), 'show', 'label'));
    refused(planRenameComponentProperty(input(source), 'label', 'class'));
  });

  it('preserves explicit default edits on detach and refuses the wrong type', async () => {
    const source = addLabel(addShow());
    const bound = after(planBindText(input(source), at(source), 'label'));
    const edited = after(planSetComponentPropertyDefault(input(bound), 'label', 'Buy'));
    expect(after(planUnbindText(input(edited), at(edited)))).toBe(source.replace("label = ''", "label = 'Buy'").replace('Type here', 'Buy'));
    refused(planSetComponentPropertyDefault(input(source), 'show', 'false'));
    io.sources.set(componentPath, source);
    expect(await setComponentPropertyDefault(args, 'show', false)).toEqual({ ok: true });
    expect(io.batches[0][0].afterSource).toBe(source.replace('show = true', 'show = false'));
  });
});

describe('mixed properties and guardrails', () => {
  it('compiles bindings inside a variant and can remove them in either order', async () => {
    const guarded = after(planBindBoolean(input(set), at(set), 'shown', true));
    const both = after(planBindText(input(guarded), at(guarded), 'caption', true));
    expect(both).toContain('{shown && ' + root.replace('Type here', '{caption}') + '}');
    const compiled = await transform(both, { filename: componentPath });
    expect(compiled.diagnostics.filter(d => d.severity === 1)).toEqual([]);
    const unguarded = after(planRemoveBooleanProperty(input(both), 'shown'));
    expect(after(planRemoveTextProperty(input(unguarded), 'caption'))).toBe(set);
    const unlabeled = after(planRemoveTextProperty(input(both), 'caption'));
    expect(after(planRemoveBooleanProperty(input(unlabeled), 'shown'))).toBe(set);
  });

  it('preserves authored Props, imports and default expressions containing commas', () => {
    const original = [
      '---', "import Q from './Q.astro';", 'interface Props {', '  extra?: string;', '}',
      "const { extra = render('a', 'b') } = Astro.props;", '---', '<Q extra={extra} />',
    ].join('\n');
    expect(after(planRemoveTextProperty(input(addLabel(original)), 'label'))).toBe(original);
    const onlyProps = original.replace("const { extra = render('a', 'b') } = Astro.props;\n", '');
    expect(after(planRemoveBooleanProperty(input(addShow(onlyProps)), 'show'))).toBe(onlyProps);
  });

  it('refuses stale columns pointing into the next line, raw content and unsupported code uses', () => {
    const source = addLabel();
    const loc = at(source);
    refused(planBindText(input(source), { ...loc, line: loc.line - 1, column: 5 }, 'label'));
    const raw = addLabel('<div is:raw><p>Literal</p></div>');
    refused(planBindText(input(raw), at(raw), 'label'));
    refused(planRemoveTextProperty(input(source + '{ok ? <span/> : label}'), 'label'));
    expect(after(planRemoveTextProperty(input(source + '<div is:raw>{label}</div>'), 'label'))).toBe(plain + '<div is:raw>{label}</div>');
  });

  it('passes the undo snapshot once, refuses stale locations and never publishes partial changes', async () => {
    const snapshot = { stage: vi.fn(), commit: vi.fn() };
    io.sources.set(componentPath, plain);
    const loc = at(plain);
    vi.mocked(acceptFileChanges).mockClear();
    expect(await bindBooleanOnComponent({ ...args, snapshot }, loc, 'show', true)).toEqual({ ok: true });
    expect(acceptFileChanges).toHaveBeenCalledExactlyOnceWith('wc://p', expect.any(Function), undefined, expect.any(Function), snapshot, { shifts: 'gesture' });
    io.resolve.mockRejectedValueOnce(new Error('Source element has been deleted'));
    expect(await bindTextOnComponent(args, loc, 'label', true)).toEqual({ ok: false, reason: 'Source element has been deleted' });
    expect(await bindTextOnComponent(args, loc, 'missing')).toMatchObject({ ok: false });
    expect(io.batches).toHaveLength(1);
    expect(io.finish).toHaveBeenCalledOnce();
  });
});
