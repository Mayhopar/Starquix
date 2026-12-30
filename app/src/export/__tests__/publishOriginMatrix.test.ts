// @vitest-environment jsdom
/**
 * What blocks Publish / Export, case by case: an edit only the editor holds blocks; a value the files carry, or an
 * entry whose element is gone, never does (../instanceOverlayGuard.ts). G = the guard alone, X = the real scan,
 * storage and assertPublishable together, C = the words.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import * as Y from 'yjs';
import { db } from '@/db';
import { applyCommand } from '@/store/commands';
import { noteFromFiles } from '@/store/sourceOverrideEntries';
import { handleElementsScanned } from '@/components/Canvas/viewportMessages/scanning';
import { makeFakeCtx, makeFakeIframe } from '@/components/Canvas/viewportMessages/__tests__/fakeContext';
import { serializeSourceClasses, serializeSourceImageAttrs, restoreSourceClasses, restoreSourceImageAttrs, KEY_SCHEME } from '@/hooks/useSourceOverridesPersistence';
import { serializeSourceText, restoreSourceText } from '@/hooks/useSourceTextPersistence';
import { resetClassWriteBaselines } from '@/services/classWriteBaseline';
import { armRenderedCopies, assertPublishable } from '../filesTruthZip';
import { exportFailureMessage } from '../operationFailure';
import { assertNoUnpushedInstanceOverlays, instanceOverlayCopy, InstanceOverlayExportError, type BlockedEdit } from '../instanceOverlayGuard';

const FILE = 'src/components/PersonPhoto.astro', PAGE = 'src/pages/index.astro', COPY = 's1111111111111111';
type Kind = 'text' | 'class' | 'image';
const MAP = { text: 'sourceText', class: 'sourceClasses', image: 'sourceImageAttributes' } as const;
const TEXT = { textContent: 'mayhopar.com', baseText: 'Website' };
const CLASS = { edited: true, classes: 'card px-16', baseClasses: 'card' };
const at = (line: number, column: number, copy = COPY, file = FILE) => `${file}:${line}:${column}~${copy}`;
const put = (doc: Y.Doc, kind: Kind, key: string, values: Record<string, unknown>) => { doc.getMap(MAP[kind]).set(key, new Y.Map(Object.entries(values))); };
const page = (props: string) => `---\nimport PersonPhoto from '../components/PersonPhoto.astro';\n---\n<PersonPhoto ${props} />\n`;
const PASSES = page('aText="mayhopar.com"');

/** Reading a shared map creates it: do that before comparing states. */
const touch = (doc: Y.Doc) => { for (const map of [...Object.values(MAP), 'sourceLinkAttributes']) doc.getMap(map); };
function blocked(doc: Y.Doc, files: Record<string, string>): readonly BlockedEdit[] {
  touch(doc);
  const before = JSON.stringify(doc.toJSON());
  try { assertNoUnpushedInstanceOverlays(doc, new Map(Object.entries(files))); return []; }
  catch (e) { if (e instanceof InstanceOverlayExportError) return e.edits; throw e; }
  finally { expect(JSON.stringify(doc.toJSON())).toBe(before); } // the check only reads
}
/** `|` in `component` marks the key's position. */
function verdict(kind: Kind, values: Record<string, unknown>, component: string, pageSource = page(''), mark?: string | true): 'pass' | 'BLOCK' {
  const offset = component.indexOf('|');
  const before = component.slice(0, offset).split('\n');
  const doc = new Y.Doc(), key = at(before.length, before[before.length - 1].length + 1);
  put(doc, kind, key, values);
  if (mark) noteFromFiles(doc, MAP[kind], key, mark === true ? undefined : mark);
  return blocked(doc, { [FILE]: component.replace('|', ''), [PAGE]: pageSource }).length ? 'BLOCK' : 'pass';
}

describe('text', () => {
  it.each([
    ['G1 inside a tag that moved there', `<a |href={Astro.props.siteHref} aria-label="x"><img src="/i.svg" alt="" /></a>`, '', 'pass'],
    ['G2 another element, page passes it', '|<h2>Team</h2>', PASSES, 'pass'],
    ['G3 another element, nothing passes it', '|<h2>Team</h2>', '', 'BLOCK'],
    ['G4 only child elements now', '|<a href="/"><img src="/i.svg" alt="" /></a>', '', 'pass'],
    ['G4 a custom element named like img can hold text', '|<a><img-comparison-slider /></a>', '', 'BLOCK'],
    ['G4 a comment is no text', '|<a href="/"><!-- x --><img src="/i.svg" alt="" />{/* y */}</a>', '', 'BLOCK'],
    ['G4 a component child can hold text', '|<a href="/"><Icon /></a>', '', 'BLOCK'],
    ['G4 an expression child can hold text', '|<a href="/"><b>{x}</b></a>', '', 'BLOCK'],
    ['a slot renders no element (owner site, ForkCard 12:3)', '|<slot />', '', 'pass'],
    ['a slot with a fallback', '|<slot><b>Website</b></slot>', '', 'pass'],
    ['a slot the browser gets', '|<slot is:inline />', '', 'BLOCK'],
    ['a slot right after the live element', '<a>|<slot />Website</a>', '', 'BLOCK'],
    ['G4 a slot can hold text', '|<a href="/"><slot /></a>', '', 'BLOCK'],
    ['G4 text inside a child', '|<a href="/"><b>Site</b></a>', '', 'BLOCK'],
    ['G5 empty element', '|<h1></h1>', '', 'BLOCK'],
    ['G5 content set by a directive', '|<h1 set:html={x} />', '', 'BLOCK'],
    ['G6 img', '|<img src="/i.svg" alt="">', '', 'pass'],
    ['G6 br', '|<br>', '', 'pass'],
    ['G6 a component named like a void tag', '|<Link />', '', 'BLOCK'],
    ['G7 the base still matches, page passes it', '|<a>Website</a>', PASSES, 'BLOCK'],
    ['G7 the base matches through inline markup', '|<a><b>Web</b>site</a>', PASSES, 'BLOCK'],
    ['G8 the master was edited', '|<h1>New</h1>', '', 'BLOCK'],
    ['G9 the component says it itself', '|<a>\n  mayhopar.com\n</a>', '', 'pass'],
    ['G9 as an entity', '|<a>mayhopar&#46;com</a>', '', 'BLOCK'],
    ['G10 dynamic, component never reads the prop', '|<h1>{title}</h1>', PASSES, 'BLOCK'],
    ['G10 dynamic, the prop is read elsewhere', '|<h1>{title}</h1>\n<p>{Astro.props.aText}</p>', PASSES, 'BLOCK'],
    ['G10 dynamic, the prop is destructured', '---\nconst { title, aText: label = "Website" } = Astro.props;\n---\n|<h1>{title}</h1><p>{label}</p>', PASSES, 'BLOCK'],
    ['G10 the prop is read only in a comment', '---\n// Astro.props.aText\n---\n|<h1>{title}</h1><!-- {Astro.props.aText} -->', PASSES, 'BLOCK'],
    ['an entity it cannot decode is unknown, not different', '|<h1>Team &mdash; us</h1>', PASSES, 'BLOCK'],
    ['a tag it cannot read', '|<h1>Team', PASSES, 'BLOCK'],
    ['a commented-out placement passes nothing', '|<h2>Team</h2>', page('').replace('<PersonPhoto  />', '<!-- <PersonPhoto aText="mayhopar.com" /> -->'), 'BLOCK'],
    ['a later spread can replace the value', '|<h2>Team</h2>', page('aText="mayhopar.com" {...rest}'), 'BLOCK'],
    ['another component gets the value', '|<h2>Team</h2>', PASSES.replace('PersonPhoto.astro', 'Other.astro'), 'BLOCK'],
    ['a value that only contains it', '|<h2>Team</h2>', page('aText="mayhopar.com!"'), 'BLOCK'],
    ['the value moved elsewhere (D6)', '|<h2>Team</h2><a>mayhopar.com</a>', '', 'BLOCK'],
  ])('%s', (_name, component, pageSource, expected) => {
    expect(verdict('text', TEXT, component, pageSource || page(''))).toBe(expected);
  });

  // Review 1: a prop without a value is `true`, so it passes no cleared text, class or alt.
  it.each<[Kind, Record<string, unknown>, string]>([
    ['text', { textContent: '', baseText: 'Website' }, '|<h1>{title}</h1>'],
    ['class', { edited: true, classes: '', baseClasses: 'card' }, '|<p class={title}>x</p>'],
    ['image', { alt: '' }, '|<img src={title} alt={title}>'],
  ])('a cleared %s is not passed by a prop without a value', (kind, values, element) => {
    const component = `---\nconst { featured, title } = Astro.props;\n---\n${element}`;
    expect(verdict(kind, values, component, page('featured title="A"'))).toBe('BLOCK');
  });
  it('the last of two same props counts, and only a real tag or code is evidence', () => {
    const reads = '|<h2>Team</h2>';
    expect(verdict('text', TEXT, reads, page('aText="mayhopar.com" aText="other"'))).toBe('BLOCK');
    expect(verdict('text', TEXT, reads, page('aText="other" aText="mayhopar.com"'))).toBe('pass');
    expect(verdict('text', TEXT, reads, page('').replace('<PersonPhoto  />', `{'<PersonPhoto aText="mayhopar.com" />'}`))).toBe('BLOCK');
  });

  // Review 2: the site would still show the words the edit removed.
  it.each([
    ['removed inline markup', 'We build ', 'We build fast', '|<h1>We build <em>fast</em></h1>', '', 'BLOCK'],
    ['removed inline markup, base without it', 'We build ', 'We build', '|<h1>We build <em>fast</em></h1>', '', 'BLOCK'],
    ['removed inline markup, no base', 'We build ', undefined, '|<h1>We build <em>fast</em></h1>', '', 'BLOCK'],
    ['removed inline markup, page passes it', 'We build', 'We build fast', '|<h1>We build <em>fast</em></h1><p>{Astro.props.aText}</p>', page('aText="We build"'), 'BLOCK'],
    ['removed a dynamic child', 'We now', 'We build now', '|<h1>We <em>{x}</em> now</h1>', '', 'BLOCK'],
    ['removed a component child', 'We build', 'We build fast', '|<h1>We build <Em /></h1>', '', 'BLOCK'],
    ['cleared, only inline markup', '', 'Website', '|<h1><b>Website</b></h1>', '', 'BLOCK'],
    ['cleared, inline markup edited since', '', 'Website', '|<h1><b>New</b></h1>', '', 'BLOCK'],
    ['cleared, and the file is', '', 'Website', '|<h1></h1>', '', 'pass'],
    ['the label beside a badge', 'mine', 'Website', '|<a>mine <b>new</b></a>', '', 'BLOCK'],
    ['the label beside a component', 'mine', 'Website', '|<a>mine <Icon /></a>', '', 'BLOCK'],
  ])('inline markup: %s', (_name, textContent, baseText, component, pageSource, expected) => {
    expect(verdict('text', baseText === undefined ? { textContent } : { textContent, baseText }, component, pageSource || page(''))).toBe(expected);
  });

  // Review 3: the canvas joins text pieces without the source's line breaks and comments, and cuts long text at 200.
  it('an unchanged element blocks however its text is laid out', () => {
    const split = '|<h1>\n  We build\n  <em>fast</em>\n  sites\n</h1><p>{Astro.props.aText}</p>';
    for (const baseText of ['We buildsites', 'We buildfastsites', 'We build fast sites'])
      expect(verdict('text', { textContent: 'Ours', baseText }, split, page('aText="Ours"'))).toBe('BLOCK');
    expect(verdict('text', { textContent: 'We buildsites', baseText: 'We buildfastsites' }, split)).toBe('BLOCK');
    expect(verdict('text', { textContent: 'Ours', baseText: 'WebSite' }, '|<h1>Web<!-- x -->Site</h1>', page('aText="Ours"'))).toBe('BLOCK');
    const long = 'word '.repeat(60).trim();
    expect(verdict('text', { textContent: long, baseText: `${long} bold tail`.slice(0, 200) }, `|<p>${long} <b>bold tail</b></p>`)).toBe('BLOCK');
    expect(verdict('text', { textContent: 'Ours', baseText: long.slice(0, 200) }, `|<p>${long}</p>`, page('aText="Ours"'))).toBe('BLOCK');
  });

  it.each([
    ['an object default', 'const { aText, o = {} } = Astro.props;', 'BLOCK'],
    ['a typed one, after nested defaults', 'const { o = { a: [1, 2] }, aText = "}" }: { aText?: string; o: any } = Astro.props;', 'BLOCK'],
    ['a nested name', 'const { o: { aText } } = Astro.props;', 'BLOCK'],
    ['a key of a default', 'const { o = { b: 1, aText: 1 } } = Astro.props;', 'BLOCK'],
    ['from inside a prop', 'const { aText, o = {} } = Astro.props.o;', 'BLOCK'],
    ['only a type', 'const p: { aText: string } = Astro.props;', 'BLOCK'],
  ])('G10 destructured: %s', (_name, code, expected) => {
    expect(verdict('text', TEXT, `---\n${code}\n---\n|<h1>{t}</h1>`, PASSES)).toBe(expected);
  });

  it.each([
    ['a shorthand after it', 'aText="mayhopar.com" {href}', 'BLOCK'],
    ['a comment after it', 'aText="mayhopar.com" {/* ...x */}', 'BLOCK'],
    ['its own shorthand after it', 'aText="mayhopar.com" {aText}', 'BLOCK'],
    ['a commented spread after it', 'aText="mayhopar.com" {/* c */ ...rest}', 'BLOCK'],
    ['a template literal', 'aText=`mayhopar.com`', 'pass'],
    ['a dynamic template', 'aText=`mayhopar.com ${x}`', 'BLOCK'],
  ])('a page passing %s', (_name, props, expected) => {
    expect(verdict('text', TEXT, '|<h2>Team</h2>', page(props))).toBe(expected);
  });

  // Review 5 (publish-guard 2, commit a06ee02d): each of these passed, and the edit was lost.
  it.each([
    ['a code comment beside the base', TEXT, '|<h1>Website{/* c */}</h1>'],
    ['the base as a string expression', TEXT, '|<h1>{"Website"}</h1>'],
    ['the base with a named entity', { ...TEXT, baseText: 'Website © us' }, '|<h1>Website &copy; us</h1>'],
    ['the base in a custom element', TEXT, '|<my-title>Website</my-title>'],
    ['the base with words added before it', TEXT, '|<h1>Our Website</h1>'],
    ['code that may still say the base', TEXT, '|<h1>{title}</h1>'],
  ])('review 5: %s blocks', (_name, values, element) => {
    expect(verdict('text', values, `${element}\n<a>{Astro.props.aText ?? "Website"}</a>`, PASSES)).toBe('BLOCK');
  });
  it('review 5: the prop named in a string with an escaped quote is no evidence', () => {
    expect(verdict('text', TEXT, "---\nconsole.warn('Don\\'t pass Astro.props.aText');\n---\n|<h1>{x}</h1>", PASSES)).toBe('BLOCK');
  });
  const TAG = '<PersonPhoto aText="mayhopar.com" />';
  it.each([
    ['a sample with an escaped backtick', `{\`a \\\` \n${TAG}\n\`}`],
    ['a sample after a quoted backtick', `{"\`"}\n{\`\n${TAG}\n\`}`],
    ['a string after an apostrophe', `{"it's" + '${TAG}'}`],
    ['a string after an apostrophe in text', `<p>it's</p>{'<b>${TAG}</b>'}`],
    ['an attribute after a quoted apostrophe', `<p title="it's" data-x='${TAG}'>x</p>`],
    ['an attribute of several lines', `<p title='\n${TAG}\n'>x</p>`],
    ['a comment that opens after //', `<a href="//x.com">x</a> <!--\n${TAG}\n-->`],
    ['a code comment that opens after //', `<a href="//x.com">x</a> {/*\n${TAG}\n*/}`],
    ['a textarea', `<textarea>\n${TAG}\n</textarea>`],
  ])('review 5: a page showing the tag in %s passes nothing', (_name, markup) => {
    expect(verdict('text', TEXT, '|<h2>Team</h2>', page('').replace('<PersonPhoto  />', markup))).toBe('BLOCK');
  });
  it('a placement among ordinary markup counts', () => {
    for (const markup of [`<main class="a b" id='m'>${TAG}</main>`, `<p title="x">it's</p>\n{show && ${TAG}}`, `<!-- a -->\n{/* b */}\n<title>x</title>\n  ${TAG}`])
      expect(verdict('text', TEXT, '|<h2>Team</h2>', page('').replace('<PersonPhoto  />', markup))).toBe('pass');
  });

  it('G4 a text added to an element that never had one is not lost', () => {
    for (const values of [{ textContent: 'mine' }, { textContent: 'mine', baseText: '' }])
      expect(verdict('text', values, '|<a href="/"><img src="/i.svg"></a>')).toBe('BLOCK');
  });

  // Review 4 (publish-guard 1, commit e3d4b6ea): each of these passed, and the edit was lost.
  it.each([
    ['cleared, the tag ends in an unquoted slash', { textContent: '', baseText: 'Website' }, '|<a href=/about/>Website</a>', '', 'BLOCK'],
    ['the same, page passes it and the prop is read', TEXT, '|<a href=/about/>Website</a><p>{Astro.props.aText}</p>', PASSES, 'BLOCK'],
    ['only a non-breaking space, no base', { textContent: 'a\u00a0b' }, '|<h1>a b</h1>', '', 'BLOCK'],
    ['only a line break, no base', { textContent: 'a\nb' }, '|<pre>a b</pre>', '', 'BLOCK'],
    ['a non-breaking space at the start, no base', { textContent: '\u00a0b' }, '|<h1>b</h1>', '', 'BLOCK'],
    ['only a leading space', { textContent: 'b', baseText: ' b' }, '|<b>\n b</b>', '', 'BLOCK'],
    ['a non-breaking space the page does not pass', { textContent: 'a\u00a0b', baseText: 'Website' }, '|<h2>Team</h2>', page('aText="a b"'), 'BLOCK'],
    ['no base, laid out on its own line', { textContent: 'a b' }, '|<h1>\n  a b\n</h1>', '', 'pass'],
    ['a base, wrapped in the source', { textContent: 'a b', baseText: 'Website' }, '|<h1>\n  a\n  b\n</h1>', '', 'pass'],
    ['the prop named in a sentence', TEXT, '|<h1>{x}</h1><p>Use Astro.props.aText here</p>', PASSES, 'BLOCK'],
    ['the prop named in a string', TEXT, "|<h1>{x}</h1><p>{'Use {Astro.props.aText} here'}</p>", PASSES, 'BLOCK'],
    ['the prop read in a code sample', TEXT, '---\nconst sample = `\nconst { aText } = Astro.props;\n`;\n---\n|<h1>{x}</h1>', PASSES, 'BLOCK'],
    ['the prop in raw content', TEXT, '|<h1>{x}</h1><code is:raw>{Astro.props.aText}</code>', PASSES, 'BLOCK'],
    ['the same prop again, set by code', TEXT, '|<h2>{x}</h2><p>{Astro.props.aText}</p>', page('aText="mayhopar.com" aText={other}'), 'BLOCK'],
    ['a page with the tag in a code sample', TEXT, '|<h2>Team</h2>', page('').replace('<PersonPhoto  />', '{`\n<PersonPhoto aText="mayhopar.com" />\n`}'), 'BLOCK'],
  ])('review 4: %s', (_name, values, component, pageSource, expected) => {
    expect(verdict('text', values, component, pageSource || page(''))).toBe(expected);
  });

  it('without a base nothing shows that the element changed', () => {
    for (const values of [{ textContent: 'mayhopar.com' }, { textContent: 'mayhopar.com', baseText: '' }])
      for (const component of ['|<h2>Team</h2>', '|<h2>Team</h2><a>{Astro.props.aText}</a>']) expect(verdict('text', values, component, PASSES)).toBe('BLOCK');
  });
});

describe('image and class', () => {
  const SRC = { src: '/b.jpg', baseAttributes: '/a.jpg' };
  it.each([
    ['G11 src on a paragraph', SRC, '|<p>x</p>', '', 'pass'],
    ['G11 alt goes with its src', { ...SRC, alt: 'B' }, '|<p>x</p>', '', 'pass'],
    ['G11 a box with a picture placeholder', SRC, '|<div data-sq-media="true"></div>', '', 'BLOCK'],
    ['G11 a component', SRC, '|<Picture />', '', 'BLOCK'],
    ['G11 video', SRC, '|<video src="/a.mp4"></video>', '', 'BLOCK'],
    ['G11 the old picture', SRC, '|<img src="/a.jpg">', '', 'BLOCK'],
    ['G11 already this picture', SRC, '|<img src="/b.jpg">', '', 'pass'],
    ['G12 another img reads the prop', { src: '/b.jpg' }, '|<img src="/a.jpg"><img src={Astro.props.imgSrc}>', page('imgSrc="/b.jpg"'), 'pass'],
    ['G12 the prop is read, but by no picture', { src: '/b.jpg' }, '|<img src="/a.jpg"><a href={Astro.props.imgSrc}>x</a>', page('imgSrc="/b.jpg"'), 'BLOCK'],
    ['G12 a picture in a string reads it', { src: '/b.jpg' }, `|<img src="/a.jpg">{'<img src={Astro.props.imgSrc}>'}`, page('imgSrc="/b.jpg"'), 'BLOCK'],
    ['G12 dynamic, another img reads the prop', SRC, '|<img src={x}><img src={Astro.props.imgSrc}>', page('imgSrc="/b.jpg"'), 'BLOCK'],
    ['review 5: an alt equal to another prop', { alt: 'Blue vase' }, '|<img src="/a.jpg" alt="A"><h3>{Astro.props.title}</h3>', page('title="Blue vase"'), 'BLOCK'],
    ['review 5: an alt another img reads', { alt: 'B' }, '|<img src="/a.jpg" alt="A"><img src="/c.jpg" alt={Astro.props.imgAlt}>', page('imgAlt="B"'), 'BLOCK'],
    ['G12 nothing reads the prop', { src: '/b.jpg' }, '|<img src="/a.jpg">', page('imgSrc="/b.jpg"'), 'BLOCK'],
    ['G13 alt only, on a heading', { alt: 'B' }, '|<h1>x</h1>', '', 'BLOCK'],
    ['alt the file already says', { alt: 'B' }, '|<img src="/a.jpg" alt="B">', '', 'pass'],
    ['a template literal src', SRC, '|<img src=`/a.jpg`>', page('t="/b.jpg"'), 'BLOCK'],
    ['an attribute no prop carries', { loading: 'eager' }, '|<img src="/a.jpg">', '', 'BLOCK'],
  ])('%s', (_name, values, component, pageSource, expected) => {
    expect(verdict('image', values, component, pageSource || page(''))).toBe(expected);
  });

  it.each([
    ['G14 page passes it, order apart', '|<p class="note">x</p>', page('articleClass="px-16 card"'), 'pass'],
    ['G14 nothing passes it', '|<p class="note">x</p>', '', 'BLOCK'],
    ['G14 the base still matches', '|<p class="card">x</p>', page('articleClass="px-16 card"'), 'BLOCK'],
    ['G15 dynamic, the prop is read', '|<p class={x}>x</p><b class={Astro.props.articleClass}>y</b>', page('articleClass="card px-16"'), 'BLOCK'],
    ['G15 dynamic, the prop is not read', '|<p class={x}>x</p>', page('articleClass="card px-16"'), 'BLOCK'],
    ['class:list is dynamic', "|<p class:list={['note']}>x</p>", page('articleClass="card px-16"'), 'BLOCK'],
    ['cleared, but a spread can set it', '|<p {...rest}>x</p>', '', 'BLOCK'],
    ['the component has these classes', '|<p class="px-16 card">x</p>', '', 'pass'],
    // Review 2: the base still matches, or cannot be compared.
    ['a dynamic template literal', '|<p class=`card ${x}`>x</p>', page('t="card px-16"'), 'BLOCK'],
    ['a template literal the base matches', '|<p title=`a > ${x} {b` class = `card`>x</p><b class={Astro.props.t}>y</b>', page('t="card px-16"'), 'BLOCK'],
    ['a template literal that says it', '|<p class=`px-16 card`>x</p>', '', 'BLOCK'],
    ['a shorthand attribute before it', '|<p {id} class="card">x</p><b class={Astro.props.t}>y</b>', page('t="card px-16"'), 'BLOCK'],
    ['a comment before it', '|<p {/* ...x */} class="card">x</p><b class={Astro.props.t}>y</b>', page('t="card px-16"'), 'BLOCK'],
    ['capitals', '|<p CLASS="card">x</p><b class={Astro.props.t}>y</b>', page('t="card px-16"'), 'BLOCK'],
    ['cleared, set by className (review 5)', '|<p className={look}>x</p>', '', 'BLOCK'],
    ['cleared, set by a literal className', '|<p className="card">x</p>', '', 'BLOCK'],
    ['cleared, and the file has none', '|<p title="x">x</p>', '', 'pass'],
    ['className beside class', '|<p className={look} class="note">x</p>', page('t="card px-16"'), 'BLOCK'],
    ['no class to compare with', '|<p>x</p><b class={Astro.props.t}>y</b>', page('t="card px-16"'), 'BLOCK'],
    ['cleared, beside a shorthand', '|<p {id}>x</p>', '', 'BLOCK'],
  ])('%s', (_name, component, pageSource, expected) => {
    expect(verdict('class', _name.startsWith('cleared') ? { ...CLASS, classes: '' } : CLASS, component, pageSource || page(''))).toBe(expected);
  });
});

// Review 4: an unchanged base blocks however the tag spells it.
it.each<[string, Kind, Record<string, unknown>, string, string]>([
  ['src with &amp;', 'image', { src: '/b.jpg', baseAttributes: '/a?w=8&q=80' }, '|<img src="/a?w=8&amp;q=80" alt="">', '/b.jpg'],
  ['src with a raw &', 'image', { src: '/b.jpg', baseAttributes: '/a?w=8&q=80' }, '|<img src="/a?w=8&q=80" alt="">', '/b.jpg'],
  ['src with an unknown entity', 'image', { src: '/b.jpg', baseAttributes: '/a.jpg' }, '|<img src="/a&#46;jpg">', '/b.jpg'],
  ['src twice: the first counts', 'image', { src: '/b.jpg', baseAttributes: '/a.jpg' }, '|<img src="/a.jpg" src="/b.jpg">', ''],
  ['class with &amp;', 'class', { ...CLASS, baseClasses: '[&_a]:mt-2' }, '|<p class="[&amp;_a]:mt-2">x</p>', 'card px-16'],
  ['class with &quot;', 'class', { ...CLASS, baseClasses: 'before:content-["x"]' }, '|<p class="before:content-[&quot;x&quot;]">x</p>', 'card px-16'],
  ['class with escapes', 'class', { ...CLASS, baseClasses: 'before:content-["x"]' }, '|<p class={"before:content-[\\"x\\"]"}>x</p>', 'card px-16'],
  ['cleared, other classes in capitals', 'class', { ...CLASS, classes: '' }, '|<p CLASS="note">x</p>', ''],
])('review 4: %s blocks', (_name, kind, values, element, passed) => {
  expect(verdict(kind, values, `${element}<i title={Astro.props.t}></i>`, page(`t="${passed}"`))).toBe('BLOCK');
});
it('an address with a raw & that the file already says passes', () => {
  expect(verdict('image', { src: '/b?w=8&q=80', baseAttributes: '/a.jpg' }, '|<img src="/b?w=8&q=80">')).toBe('pass');
  expect(verdict('image', { src: '/b?w=8&q=80', baseAttributes: '/a.jpg' }, '|<img src="/b?w=8&amp;q=80">')).toBe('pass');
});

describe('position', () => {
  it.each([
    ['inside a one-line tag', '<a hr|ef="/">Website</a>'],
    ['an inner line of a tag', '<a\n  hr|ef="/"\n  id="x">Website</a>'],
    ['a closing tag', '<a>Website|</a>'],
    ['the second character of a tag name', '<p>x</p><ar|ticle>Website</article>'],
    ['past the end of a line', '<p>x</p>\n\n|'],
  ])('G16 %s passes', (_name, component) => { expect(verdict('text', TEXT, component)).toBe('pass'); });

  it.each([
    ['the last line of a tag', '<a\n  href="/"\n| id="x">Website</a>'],
    ['the content start', '<a>|Website</a>'],
    ['the tag name', '<|a>Website</a>'],
    ['a type in the frontmatter', '---\nconst a: Array|<string> = [];\n---\n<a>Website</a>'],
    ['a quoted < in the last line of a tag', '<a\n  title="|<b>">Website</a>'],
    ['after a comparison in code', '{a <b && |<a>Website</a>}'],
    ['after a code comment that shares its braces', '{/* x */ show && |<a>Website</a>}{/* y */}'],
    ['after a comment that never closes', '<p>{x}</p> {/* |<a>Website</a>'],
    ['with Windows line endings', '<p>x</p>\r\n|<a>Website</a>\r\n'],
  ])('G17 %s blocks', (_name, component) => { expect(verdict('text', TEXT, component)).toBe('BLOCK'); });

  // Position rule, both were lost: the tagger keys an element with an omitted end tag at its tag name; Astro also closes
  // the frontmatter on a code line, where a later `---` line is only text.
  it.each<[string, string]>([
    ['an omitted end tag', '<ul>\n  <|li class="card">Website\n  <li>B\n</ul>'],
    ['an omitted end tag, the root', '<|section class="card">Website\n  <p>B</p>\n'],
    ['an omitted end tag, a tag of two lines', '<ul>\n  <|li\n    class="card">Website\n  <li>B\n</ul>'],
    ['frontmatter closed on a code line', '---\nconst a = 1; ---\n|<li class="card">Website</li>\n<pre>\n---\n</pre>'],
  ])('%s: a text and a class edit block', (_name, component) => {
    expect(verdict('text', TEXT, component)).toBe('BLOCK');
    expect(verdict('class', CLASS, component)).toBe('BLOCK');
  });
  it('the tag name after "é" is found by characters and by bytes', () => {
    for (const column of [8, 9]) {
      const doc = new Y.Doc(); put(doc, 'text', at(1, column), TEXT);
      expect(blocked(doc, { [FILE]: '<p>é  <a>Website</a></p>', [PAGE]: page('') })).toHaveLength(1);
    }
  });

  it.each([['U+2028', '\u2028'], ['U+2029', '\u2029'], ['a lone carriage return', '\r']])('G17 a line counted at %s blocks', (_name, separator) => {
    const doc = new Y.Doc(); put(doc, 'text', at(2, 1), TEXT);
    expect(blocked(doc, { [FILE]: `<p>x</p>${separator}<a>Website</a>` })).toHaveLength(1);
  });

  // Review 2: `<div>|<p>` names both. The child explains the edit only if it carries the value and the outer one changed.
  it.each<[string, Kind, Record<string, unknown>, string, string, string]>([
    ['a line break', 'text', TEXT, '<h1>|<br>Website</h1>', '', 'BLOCK'],
    ['a line break, after a tag of two lines', 'text', TEXT, '<h1\n class="a">|<br>Website</h1>', '', 'BLOCK'],
    ['a line break, the master edited', 'text', TEXT, '<h1>|<br>New</h1>', '', 'BLOCK'],
    ['no picture', 'image', { src: '/b.jpg', baseAttributes: '/a.jpg' }, '<video src="/a.jpg">|<p>x</p></video>', '', 'BLOCK'],
    ['the same classes', 'class', CLASS, '<div class="card">|<p class="card px-16">x</p></div>', '', 'BLOCK'],
    ['the text', 'text', TEXT, '<div>|<h2>mayhopar.com</h2></div>', '', 'BLOCK'],
    ['the prop', 'text', TEXT, '<div>|<h2>{Astro.props.aText ?? "Website"}</h2></div>', PASSES, 'BLOCK'],
    ['only a picture', 'text', TEXT, '<a href="/">|<img src="/i.svg" alt=""></a>', '', 'pass'],
    ['the picture', 'image', { src: '/b.jpg', baseAttributes: '/a.jpg' }, '<div>|<img src="/b.jpg"></div>', '', 'pass'],
    ['the alt', 'image', { alt: 'B' }, '<div>|<img src="/b.jpg" alt="B"></div>', '', 'BLOCK'],
  ])('content start before a child with %s', (_name, kind, values, component, pageSource, expected) => {
    expect(verdict(kind, values, component, pageSource || page(''))).toBe(expected);
  });

  // Review 1: text that only looks like the start of a comment, script or tag hides no element after it.
  it.each([
    ['<script> in a string', "<code>{'<script>'}</code>\n|<a>Website</a>\n<script>a()</script>"],
    ['<!-- in a string', "<code>{'<!--'}</code>\n|<a>Website</a>\n<code>{'-->'}</code>"],
    ['a code comment in a string', "<code>{'{/*'}</code>\n|<a>Website</a>\n<code>{'*/}'}</code>"],
    ['half a tag in a string', "<code>{'<b title='}{\"<i \"}</code>\n<a>|Website</a>\n<p>it's</p>"],
    ['nested templates', "<p>{`a ${b ? `<!--` : '`'} <script>`}</p>\n|<a>Website</a><!-- x --><script></script>"],
    ['a quote in a regex', "<p>{s.replace(/['\"]/g, '<!--')}</p>\n|<a>Website</a><!-- it's -->"],
    ['a division', "<p>{a / 2 + ' <!-- ' + b / 3}</p>\n|<a>Website</a><!-- x -->"],
    ['an apostrophe in text inside code', "{x && <p>don't</p>}{'<!--'}\n|<a>Website</a><!-- it's -->"],
    ['an apostrophe in a code comment', "{// don't\n '<!--'}\n|<a>Website</a><!-- it's -->"],
    ['an apostrophe in a comment in a tag', "<p class={/* don't */ x}>q</p>\n<a>|Website</a><p>it's</p>"],
    ['an apostrophe in an unquoted value', "<p title=it's>q</p>\n<a>|Website</a><p title=it's>q</p>"],
    ['a comparison', "{a <b ? '<!--' : 'y'}\n|<a>Website</a><!-- x -->"],
    ['an attribute value', '<p title="<!--">q</p>\n|<a>Website</a><!-- x -->'],
    ['a string in an attribute', "<p title={'<script>'}>q</p>\n|<a>Website</a><script></script>"],
    ['a title', '<title><!-- </title>\n|<a>Website</a><!-- x -->'],
    ['raw content', "<code is:raw>{'<!-- <script></code>\n|<a>Website</a><!-- x --><script></script>"],
    ['an empty comment', '<!-->\n|<a>Website</a><!-- x -->'],
    ['a comment closed by --!>', '<!-- x --!>\n|<a>Website</a><!-- x -->'],
    ['a brace that never closes', "<p>{ '</p>\n|<a>Website</a><!-- it's -->"],
  ])('G17 %s hides nothing', (_name, component) => { expect(verdict('text', TEXT, component)).toBe('BLOCK'); });
  it('markup in a comment, script or attribute is not told apart: an old entry there blocks', () => {
    for (const component of ['<!-- |<a>Website</a> -->', '{/* |<a>Website</a> */}', "<script>\nconst s = '|<a>Website</a>';\n</script>", '<a title="|<b>x</b>">Website</a>'])
      expect(verdict('text', TEXT, component)).toBe('BLOCK');
  });

  it.each([[7, 'start, characters'], [8, 'start, bytes'], [10, 'content, characters'], [11, 'content, bytes']])('G17 after "é", column %i (%s)', column => {
    const doc = new Y.Doc(); put(doc, 'text', at(1, column), TEXT);
    expect(blocked(doc, { [FILE]: '<p>é  <a>Website</a></p>', [PAGE]: page('') })).toHaveLength(1);
  });

  // Audit of the unmarked rules: whatever the helpers misread, or only seems to be evidence, blocks.
  it.each<[string, Kind, Record<string, unknown>, string, string]>([
    ['an apostrophe in a comment, never closed', 'text', TEXT, "|<p class={/* don't */ x}>Website</p>", ''],
    ['the same, content start', 'text', TEXT, "<p class={/* don't */ x}>|Website</p>", ''],
    ['the same, last line of the tag', 'text', TEXT, "<p\n  class={/* don't */ x}\n| id=\"a\">Website</p>", ''],
    ['the same, content start on that line', 'text', TEXT, "<p\n  class={/* don't */ x}\n  id=\"a\">|\n  Website</p>", ''],
    ['a tag read into the next element', 'text', TEXT, "|<p title=it's>Website</p><p title=it's>mayhopar.com</p>", ''],
    ['a misread tag before it reads the prop', 'class', CLASS, "<b class={Astro.props.c ?? \"x\"} title={/* don't */ y}>\n|<p class=\"card\">x</p></b>", ''],
    ['its parent reads the prop', 'class', CLASS, '<div class={Astro.props.c ?? "x"}>|<p class="card">x</p></div>', ''],
    ['many elements inside a tag of several lines', 'class', CLASS, `<div\n  title={[${'<i />,'.repeat(25)}]}\n| class="card">x</div>`, ''],
    ['cleared, set by a literal class:list', 'class', { ...CLASS, classes: '' }, '|<p class:list={"card"}>x</p>', ''],
    ['cleared, set in capitals', 'class', { ...CLASS, classes: '' }, '|<p CLASS="card">x</p>', ''],
    ['cleared, a component', 'text', { ...TEXT, textContent: '' }, '|<Icon />', ''],
    ['cleared alt, the file has none', 'image', { alt: '' }, '|<img src="/a.jpg">', ''],
    ['only a line break added', 'text', { textContent: 'one\ntwo', baseText: 'one two' }, '|<pre>one two</pre>', ''],
    ['an entity without its semicolon', 'text', { ...TEXT, baseText: '© us' }, '|<h1>&copy us</h1>', PASSES],
    ['an entity in a src', 'image', { src: '/b.jpg', baseAttributes: '/a.jpg' }, '|<img src="/a&#46;jpg">', page('t="/b.jpg"')],
    ['a page spread after a //', 'text', TEXT, '|<h2>Team</h2>', page('aText="mayhopar.com" href="//x.com"\n  {...rest}')],
    ['a page that quotes the tag in a sentence', 'text', TEXT, '|<h2>Team</h2>', page('').replace('<PersonPhoto  />', `{'Use <PersonPhoto aText="mayhopar.com" />'}`)],
    ['a prop named only in a default', 'text', TEXT, '---\nconst { title = "x, aText" } = Astro.props;\n---\n|<h1>{title}</h1>', PASSES],
  ])('unsettled: %s blocks', (_name, kind, values, component, pageSource) => {
    expect(verdict(kind, values, component, pageSource || page(''))).toBe('BLOCK');
  });

  it('G18 one label at four old positions, the live one reads the prop', () => {
    const doc = new Y.Doc();
    for (const [line, column] of [[9, 3], [11, 3], [11, 5], [12, 3]]) put(doc, 'text', at(line, column), TEXT);
    const component = `${'\n'.repeat(8)}  <p>Hi</p>\n\n  <b class="x">Hey</b>\n  <a>{Astro.props.aText ?? "Website"}</a>\n`;
    expect(blocked(doc, { [FILE]: component, [PAGE]: PASSES })).toEqual([]);
    expect(blocked(doc, { [FILE]: component, [PAGE]: page('') }).map(e => e.key)).toEqual([at(9, 3), at(11, 3)]);
  });

  it('G19 a deleted .astro file passes, an unknown one blocks', () => {
    const doc = new Y.Doc(); put(doc, 'text', at(1, 1), TEXT);
    expect(blocked(doc, {})).toEqual([]);
    put(doc, 'text', at(1, 1, COPY, 'src/components/Card.tsx'), TEXT);
    expect(blocked(doc, {})).toHaveLength(1);
  });
});

// D9: links keep the rules they had before the mark (review 5): any key inside a tag is on it.
it.each([
  ['the start of a tag', '|<a href="/x" class="b">Go</a>', 'BLOCK'],
  ['inside a one-line tag', '<a h|ref="/x" class="b">Go</a>', 'BLOCK'],
  ['a closing tag', '<a href="/x">Go|</a>', 'BLOCK'],
  ['an inner line of a tag', '<a\n  hr|ef="/x"\n  class="b">Go</a>', 'BLOCK'],
  ['text after a tag', '<a href="/x">Go| on</a>', 'pass'],
])('a link edit at %s', (_name, component, expected) => {
  const [before] = component.split('|'), lines = before.split('\n');
  const doc = new Y.Doc();
  doc.getMap('sourceLinkAttributes').set(at(lines.length, lines[lines.length - 1].length + 1), new Y.Map(Object.entries({ href: '/new' })));
  expect(blocked(doc, { [FILE]: component.replace('|', '') }).length ? 'BLOCK' : 'pass').toBe(expected);
});

describe('the files mark', () => {
  it.each<[Kind, Record<string, unknown>, string, string | true]>([
    ['text', TEXT, '|<h1>New</h1>', true], ['text', TEXT, '|<a>Website</a>', true], ['text', TEXT, '|<h1>{title}</h1>', true],
    ['class', CLASS, '|<p class="note">x</p>', true], ['image', { src: '/b.jpg' }, '|<img src="/a.jpg">', 'src'], ['image', { alt: 'B' }, '|<h1>x</h1>', 'alt'],
  ])('G21 a marked %s value passes', (kind, values, component, mark) => {
    expect(verdict(kind, values, component)).toBe('BLOCK');
    expect(verdict(kind, values, component, undefined, mark)).toBe('pass');
  });

  it('G22 a mark for another value, or for another attribute, does not count', () => {
    expect(verdict('text', { ...TEXT, sqFromFiles: 'other' }, '|<a>Website</a>')).toBe('BLOCK');
    const doc = new Y.Doc(); put(doc, 'image', at(1, 1), { src: '/b.jpg', alt: 'B' });
    noteFromFiles(doc, MAP.image, at(1, 1), 'src');
    const [edit] = blocked(doc, { [FILE]: '<img src="/a.jpg" alt="A">' });
    expect(edit.value).toBe('[["alt","B"]]');
  });
});

/** X: seeded by the real scan, stored by the real persistence, checked by assertPublishable. */
const projectId = 'browser_origin_matrix';
const write = (path: string, content: string) => db.projectFiles.put({ id: `${projectId}:${path}`, projectId, path, content: new TextEncoder().encode(content), isText: true });
const newDoc = () => { const doc = new Y.Doc(); doc.getMap('meta').set('projectId', projectId); touch(doc); return doc; };
const store = (doc: Y.Doc, strip = false) => {
  for (const [kind, entries] of [['text', serializeSourceText(doc)], ['classes', serializeSourceClasses(doc)], ['images', serializeSourceImageAttrs(doc)]] as const)
    localStorage.setItem(`sq:source-${kind}:${projectId}`, JSON.stringify({ keyScheme: KEY_SCHEME, entries },
      (key, value) => (strip && (key === 'fromFiles' || key === 'sqFromFiles') ? undefined : value)));
};
const restore = () => {
  resetClassWriteBaselines();
  const doc = newDoc();
  restoreSourceText(doc, projectId); restoreSourceClasses(doc, projectId); restoreSourceImageAttrs(doc, projectId);
  expect(Object.values(MAP).reduce((n, map) => n + doc.getMap(map).size, 0)).toBe(1);
  return doc;
};
const CASES: Record<Kind, { scan: object; reads: string; other: string; plain: string; props: string; edit: (key: string) => Parameters<typeof applyCommand>[1] }> = {
  text: { scan: { tagName: 'a', textContent: 'mayhopar.com', masterText: 'Website' }, props: 'aText="mayhopar.com"',
    reads: '<a>{Astro.props.aText ?? "Website"}</a>', other: '<h2>Team</h2>', plain: '<a>Website</a>',
    edit: sourceKey => ({ type: 'UPDATE_SOURCE_TEXT', sourceKey, textContent: 'mine.com' }) },
  class: { scan: { tagName: 'p', classes: 'card px-16', masterClasses: 'card' }, props: 'pClass="card px-16"',
    reads: '<p class={Astro.props.pClass ?? "card"}>x</p>', other: '<p class="note">x</p>', plain: '<p class="card">x</p>',
    edit: sourceKey => ({ type: 'UPDATE_SOURCE_CLASSES', sourceKey, classes: 'card px-2' }) },
  image: { scan: { tagName: 'img', imageSrc: '/b.jpg', masterSrc: '/a.jpg' }, props: 'imgSrc="/b.jpg"',
    reads: '<img src={Astro.props.imgSrc ?? "/a.jpg"} alt="">', other: '<img src="/logo.svg" alt=""><img src={Astro.props.imgSrc} alt="">', plain: '<img src="/a.jpg" alt="">',
    edit: elementId => ({ type: 'UPDATE_IMAGE_ATTRIBUTE', elementId, attribute: 'src', value: '/mine.jpg' }) },
};
describe.each<Kind>(['text', 'class', 'image'])('scan → storage → publish: %s', kind => {
  const c = CASES[kind], KEY = at(1, 1);
  const seed = async () => {
    await write(FILE, c.reads); await write(PAGE, page(c.props));
    const doc = newDoc();
    handleElementsScanned(makeFakeCtx({ refs: { iframe: makeFakeIframe().iframe }, env: { doc } }), { elements: [{ key: KEY, parentKey: null, classes: '',
      sourceLocation: { file: FILE, line: 1, column: 1 }, rect: { top: 0, left: 0, width: 1, height: 1 }, ...c.scan }] } as never);
    expect(doc.getMap(MAP[kind]).has(KEY)).toBe(true);
    return doc;
  };
  const passes = (doc: Y.Doc) => expect(assertPublishable(projectId, doc)).resolves.toBeUndefined();
  const blocks = (doc: Y.Doc) => expect(assertPublishable(projectId, doc)).rejects.toMatchObject({ edits: [{ key: KEY }] });
  beforeEach(async () => { await db.delete(); await db.open(); });
  afterEach(() => { resetClassWriteBaselines(); localStorage.clear(); armRenderedCopies(null); });

  it('X1/X2 a value the page passed never blocks after the component is rewritten, restart included', async () => {
    let doc = await seed();
    await passes(doc);
    store(doc);
    for (const component of [c.other, c.plain]) {
      await write(FILE, component); await write(PAGE, page(''));
      await passes(doc);
      doc = restore();
      await passes(doc);
    }
  });

  it('X3 an entry stored without a mark: passes at an unrelated element while a page passes it, else blocks', async () => {
    store(await seed(), true);
    expect(JSON.stringify(localStorage)).not.toMatch(/fromFiles/i);
    const doc = restore();
    if (kind === 'image') expect(doc.getMap<Y.Map<unknown>>(MAP.image).get(KEY)!.has('sqFromFiles')).toBe(false);
    await write(FILE, c.other);
    await passes(doc);
    await write(FILE, c.plain);
    await blocks(doc); // the element it was made on is still there
    await write(FILE, c.other); await write(PAGE, page(''));
    await blocks(doc);
  });

  it('X4 an editor-only edit made after the seed blocks, before and after a restart, and the check changes nothing', async () => {
    let doc = await seed();
    applyCommand(doc, c.edit(KEY));
    await write(FILE, c.plain);
    store(doc);
    for (let i = 0; i < 2; i++) {
      const state = async () => JSON.stringify([doc.toJSON(), { ...localStorage }, (await db.projectFiles.toArray()).map(f => [f.path, [...f.content]])]);
      const before = await state();
      await blocks(doc);
      expect(await state()).toBe(before);
      doc = restore();
    }
  });

  it('G20 a copy no page renders passes; unread pages block', async () => {
    const doc = await seed();
    applyCommand(doc, c.edit(KEY));
    await write(FILE, c.plain);
    armRenderedCopies(async () => new Set(['s9999999999999999']));
    await passes(doc);
    armRenderedCopies(() => Promise.reject(new Error('unread')));
    await blocks(doc);
  });
});

describe('the words', () => {
  const HERO = 'src/components/Hero.astro';
  const edit = (extra: Partial<BlockedEdit> = {}): BlockedEdit => ({ key: at(1, 1, COPY, HERO), file: HERO, change: 'text', value: 'Accepted edit', ...extra });
  const quote = (value: string) => /“(.*)”/s.exec(instanceOverlayCopy([edit({ value })], 'publish').title)?.[1];

  it('C1 quotes the text, for publish and export', () => {
    expect(instanceOverlayCopy([edit()], 'publish').title).toBe("Your text change “Accepted edit” to Hero can't be published yet.");
    expect(exportFailureMessage(new InstanceOverlayExportError([edit()]))).toMatch(/^Your text change “Accepted edit” to Hero can't be exported yet\. /);
  });
  it('C2 at most 40 characters, never half an emoji', () => {
    expect(quote('a'.repeat(60))).toBe(`${'a'.repeat(39)}…`);
    expect(quote('a'.repeat(40))).toBe('a'.repeat(40));
    expect(quote('😀'.repeat(60))).toBe(`${'😀'.repeat(39)}…`);
    expect(quote(`${'a'.repeat(37)}👨‍👩‍👧${'b'.repeat(9)}`)).toBe(`${'a'.repeat(37)}…`);
    expect(quote(' two\n   lines ')).toBe('two lines');
  });
  it('C3 no quotes for empty text, a style or an image', () => {
    for (const e of [edit({ value: ' ' }), edit({ value: undefined }), edit({ change: 'style' }), edit({ change: 'image' })])
      expect(instanceOverlayCopy([e], 'publish').title).toBe(`Your ${e.change} change to Hero can't be published yet.`);
  });
  it('C4 one edit in three copies counts once', () => {
    const doc = new Y.Doc();
    put(doc, 'class', at(1, 1), CLASS);
    for (const copy of ['s1111111111111111', 's2222222222222222', 's3333333333333333']) put(doc, 'text', at(1, 1, copy), TEXT);
    const [style, ...texts] = blocked(doc, { [FILE]: '<a class="card">Website</a>' });
    expect(texts).toHaveLength(3);
    expect(instanceOverlayCopy([texts[0], ...texts.slice(1), style], 'publish').title).toBe("Your text change “mayhopar.com” to PersonPhoto (and 1 more) can't be published yet.");
  });
  it('C5 never advises Push or Reset when the page carries another edit of the copy', () => {
    const detail = (marked: boolean, component: string) => {
      const doc = new Y.Doc(); put(doc, 'text', at(1, 1), TEXT); put(doc, 'class', at(2, 1), CLASS);
      if (marked) noteFromFiles(doc, MAP.class, at(2, 1));
      const [first, ...rest] = blocked(doc, { [FILE]: component }).slice().sort(a => (a.change === 'text' ? -1 : 1));
      return instanceOverlayCopy([first, ...rest], 'publish').detail;
    };
    const mixed = 'It exists only in the editor, so the site would lose it. Make the same change in PersonPhoto itself (updates every page), or undo it.';
    expect(detail(true, '<a>Website</a>\n<p class="card">x</p>')).toBe(mixed);
    expect(detail(false, '<a>Website</a>\n<p class={Astro.props.pClass ?? "card"}>x</p>')).toBe(mixed);
    expect(detail(false, '<a>Website</a>\n<p class="card">x</p>')).toBe('It exists only in the editor, so the site would lose it. Select it, then in Component options pick Push changes to main component (updates PersonPhoto on every page) or Reset all changes.');
  });
  it('C6 Show me opens an edit that really blocks', () => {
    const doc = new Y.Doc(); put(doc, 'text', at(1, 4), TEXT); put(doc, 'text', at(2, 1), { textContent: 'Mine', baseText: 'Website' });
    expect(blocked(doc, { [FILE]: '<p class="x">Hi</p>\n<a>Website</a>' }).map(e => e.key)).toEqual([at(2, 1)]);
  });
});
