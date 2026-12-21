// @vitest-environment node
// Component FILE create/rename/delete must behave IDENTICALLY for the built-in
// library and for a user's local project — same helper, same guards, only the
// root directory differs. The table below runs the same assertions against both
// roots so a future change cannot fix one runtime and forget the other.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'fs/promises';
import { existsSync, readdirSync, writeFileSync } from 'fs';
import { withSourceFileLock } from '../../../../../preview-template/src/plugins/sq-file-write-lock.js';
import { tmpdir } from 'os';
import * as path from 'path';
import { configureMockServer, findRouteHandler, makeJsonRequest, makeCapturedResponse, type MockServer } from './mockServer';
import { resolveInRoot, ComponentFileError } from '../componentFiles';

const io = vi.hoisted(() => ({
  reads: new Set<string>(),
  beforeLink: undefined as (() => void) | undefined,
  afterReplace: undefined as (() => void) | undefined,
  beforeReplace: undefined as ((target: string) => void) | undefined,
}));
vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return {
    ...fs,
    readFileSync: (...args: Parameters<typeof fs.readFileSync>) => {
      io.reads.add(String(args[0]));
      return fs.readFileSync(...args);
    },
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      fs.writeFileSync(...args);
      if (String(args[0]).endsWith('.sq-stamp-tmp')) io.beforeReplace?.(String(args[0]));
    },
    renameSync: (...args: Parameters<typeof fs.renameSync>) => {
      fs.renameSync(...args);
      const hook = io.afterReplace;
      io.afterReplace = undefined;
      hook?.();
    },
    linkSync: (...args: Parameters<typeof fs.linkSync>) => {
      io.beforeLink?.();
      fs.linkSync(...args);
    },
  };
});
afterEach(() => {
  io.reads.clear();
  io.beforeLink = io.afterReplace = io.beforeReplace = undefined;
});

let base: string;
let root: string;
let userDir: string;
let builtInLib: string;
let server: MockServer;

beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'sq-compfiles-'));
  root = path.join(base, 'app');
  userDir = path.join(base, 'their-site');
  builtInLib = path.join(base, 'preview-template', 'src', 'components', 'library');
  await mkdir(builtInLib, { recursive: true });
  await mkdir(root, { recursive: true });
  await mkdir(path.join(userDir, 'src', 'components'), { recursive: true });
  server = configureMockServer(root);
});

afterEach(async () => { await rm(base, { recursive: true, force: true }); });

async function post(route: string, body: unknown) {
  const handler = findRouteHandler(server, route);
  const captured = makeCapturedResponse();
  await handler(makeJsonRequest('POST', body, route), captured.res, () => {});
  await captured.done;
  return captured;
}

/**
 * The two runtimes, expressed as data. `file(name)` is where the .astro lives
 * on disk; `scanned(name)` is the path the panel/manifest uses.
 */
const RUNTIMES = [
  {
    label: 'built-in library (WC)',
    dir: () => builtInLib,
    file: (n: string) => path.join(builtInLib, `${n}.astro`),
    scanned: (n: string) => `library/${n}.astro`,
    rename: (n: string, newName: string) => ['/__sq/rename-component', { componentPath: `library/${n}.astro`, newName }] as const,
    remove: (n: string) => ['/__sq/delete-component', { componentPath: `library/${n}.astro` }] as const,
  },
  {
    label: 'local project',
    dir: () => path.join(userDir, 'src', 'components'),
    file: (n: string) => path.join(userDir, 'src', 'components', `${n}.astro`),
    scanned: (n: string) => `src/components/${n}.astro`,
    rename: (n: string, newName: string) => ['/__sq/local/component-rename', { path: userDir, componentPath: `src/components/${n}.astro`, newName }] as const,
    remove: (n: string) => ['/__sq/local/component-delete', { path: userDir, componentPath: `src/components/${n}.astro` }] as const,
  },
] as const;

for (const rt of RUNTIMES) {
  describe(`component files — ${rt.label}`, () => {
    it('renames the file on disk and reports the new scanned path', async () => {
      await writeFile(rt.file('Old'), '<div>x</div>', 'utf-8');
      const [route, body] = rt.rename('Old', 'New');
      const res = await post(route, body);
      expect(res.status() ?? 200).toBe(200);
      expect(existsSync(rt.file('Old'))).toBe(false);
      expect(await readFile(rt.file('New'), 'utf-8')).toBe('<div>x</div>');
      // the caller needs this to repoint the folder manifest
      expect((res.json() as { path: string }).path.replace(/\\/g, '/')).toBe(rt.scanned('New'));
    });

    it('refuses a rename that would clobber an existing component', async () => {
      await writeFile(rt.file('A'), 'a', 'utf-8');
      await writeFile(rt.file('B'), 'b', 'utf-8');
      const [route, body] = rt.rename('A', 'B');
      const res = await post(route, body);
      expect(res.status()).toBe(409);
      expect(await readFile(rt.file('B'), 'utf-8')).toBe('b'); // untouched
    });

    it('404s renaming a component that does not exist', async () => {
      const [route, body] = rt.rename('Ghost', 'X');
      expect((await post(route, body)).status()).toBe(404);
    });

    it('deletes the file and returns its bytes for undo', async () => {
      await writeFile(rt.file('Doomed'), '<p>bye</p>', 'utf-8');
      const [route, body] = rt.remove('Doomed');
      const res = await post(route, body);
      expect(res.status() ?? 200).toBe(200);
      expect(existsSync(rt.file('Doomed'))).toBe(false);
      expect((res.json() as { content: string }).content).toBe('<p>bye</p>');
    });
  });
}

describe('local component create', () => {
  it('writes a new .astro into the project and reports its path', async () => {
    const res = await post('/__sq/local/component-create', {
      path: userDir, name: 'Fresh', astroContent: '---\n---\n<section />\n',
    });
    expect(res.status() ?? 200).toBe(200);
    expect(await readFile(path.join(userDir, 'src', 'components', 'Fresh.astro'), 'utf-8'))
      .toBe('---\n---\n<section />\n');
  });

  it('refuses an unknown project folder', async () => {
    const res = await post('/__sq/local/component-create', {
      path: path.join(base, 'nope'), name: 'X', astroContent: 'x',
    });
    expect(res.status()).toBe(400);
  });

  it('puts a deleted file back in its own folder, as ⌘Z asks (#11)', async () => {
    const file = path.join(userDir, 'src', 'components', 'ui', 'Card.astro');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, '<div>Card</div>', 'utf-8');
    const removed = await post('/__sq/local/component-delete', { path: userDir, componentPath: 'src/components/ui/Card.astro' });
    const res = await post('/__sq/local/component-create', {
      path: userDir, name: 'Card', astroContent: (removed.json() as { content: string }).content, subDir: 'ui',
    });
    expect(res.status() ?? 200).toBe(200);
    expect(await readFile(file, 'utf-8')).toBe('<div>Card</div>');
    expect(existsSync(path.join(userDir, 'src', 'components', 'Card.astro'))).toBe(false);
  });
});

describe('local component rename', () => {
  const rename = (newName: string, from = 'Hero') => post('/__sq/local/component-rename', {
    path: userDir, componentPath: `src/components/${from}.astro`, newName, guardedHistory: true,
  });
  const file = (rel: string) => path.join(userDir, 'src', rel);
  const read = (rel: string) => readFile(file(rel), 'utf8');
  const main = (name: string) => `---
// @sq-main ${name}
// @sq-main HeroText
import ${name} from "../components/${name}.astro";
---
<!-- <Hero/> -->😃<div data-sq-set="${name}"><${name} class="Hero">Hero</${name}><${name} /></div><HeroText />
`.replaceAll('\n', '\r\n');
  beforeEach(async () => {
    await mkdir(file('component-pages'));
    await writeFile(file('components/Hero.astro'), '<section>Hero</section>');
    await writeFile(file('component-pages/A.astro'), main('Hero'));
  });

  it.each([undefined, false, 'true'])('refuses imported renames without guarded history (%s)', async guardedHistory => {
    const res = await post('/__sq/local/component-rename', {
      path: userDir, componentPath: 'src/components/Hero.astro', newName: 'Banner', guardedHistory,
    });
    expect(res.status()).toBe(409);
    expect(res.json()).toMatchObject({ error: "Can't rename Hero: imported by src/component-pages/A.astro" });
    expect(await read('component-pages/A.astro')).toBe(main('Hero'));
    expect(await read('components/Hero.astro')).toBe('<section>Hero</section>');
    expect(existsSync(file('components/Banner.astro'))).toBe(false);
  });

  it.each([
    [false, ''], [true, ''], [false, "export const direction = 'from'; "], [true, "export const direction = 'from'; "],
  ] as const)('refuses a graph dependency outside the rename plan (guarded history %s, prefix %s)', async (guardedHistory, prefix) => {
    const source = prefix + "export { default as Hero } from './Hero.astro';";
    await writeFile(file('components/index.ts'), source);
    // Assets must also refuse when this is the only dependency.
    if (!guardedHistory) await writeFile(file('component-pages/A.astro'), '<main />');
    const res = await post('/__sq/local/component-rename', {
      path: userDir, componentPath: 'src/components/Hero.astro', newName: 'Banner', guardedHistory,
    });
    expect(res.status()).toBe(409);
    expect(await read('components/index.ts')).toBe(source);
    expect(await read('component-pages/A.astro')).toBe(guardedHistory ? main('Hero') : '<main />');
    expect(await read('components/Hero.astro')).toBe('<section>Hero</section>');
    expect(existsSync(file('components/Banner.astro'))).toBe(false);
  });

  it.each([
    ["import Copy from '/src/components/Hero.astro';", '<Copy />'],
    ["import Copy from '@/components/Hero.astro';", '<Copy />'],
    ["import Copy from '#components/Hero.astro';", '<Copy />'],
    ["type Copy = typeof import('../components/Hero.astro');", ''],
    ["import Copy from '~/components/\\u0048ero.astro';", '<Copy />'],
    ['', "{(await import('../components/\\x48ero.astro?raw')).default}"],
    ['', "{(await import('../components/\\x42anner.astro?raw')).default}"],
  ])('refuses a second dependency alongside a rewritable import (%s %s)', async (extra, template) => {
    const source = `---\nimport Hero from '../components/Hero.astro';\n${extra}\n---\n<Hero />${template}`;
    await writeFile(file('component-pages/A.astro'), source);
    expect((await rename('Banner')).status()).toBe(409);
    expect(await read('component-pages/A.astro')).toBe(source);
    expect(await read('components/Hero.astro')).toBe('<section>Hero</section>');
    expect(existsSync(file('components/Banner.astro'))).toBe(false);
  });

  it('rewrites direct importers, paired tags, sets and markers and reverses byte for byte', async () => {
    const site = (name: string) => `---\nimport ${name} from './${name}.astro';\n---\n{show && <${name} />}<${name}/>\n`;
    const alias = (name: string) => `---\nimport Promo from './${name}.astro';\n---\n<Promo />\n`;
    await writeFile(file('components/Parent.astro'), site('Hero'));
    await writeFile(file('components/Other.astro'), alias('Hero'));
    for (const [from, to] of [['Hero', 'Banner'], ['Banner', 'Hero']]) {
      const res = await rename(to, from);
      expect(res.status()).toBe(200);
      expect(await read('component-pages/A.astro')).toBe(main(to));
      expect(await read('components/Parent.astro')).toBe(site(to));
      expect(await read('components/Other.astro')).toBe(alias(to));
      expect(await read(`components/${to}.astro`)).toBe('<section>Hero</section>');
      expect(existsSync(file(`components/${from}.astro`))).toBe(false);
    }
  });

  it.each([
    "{import('../components/\\x48ero.astro?raw')}",
    "import('../components/Hero.astro?raw' as const)",
    "import('../components/Hero.astro' satisfies string)",
    "import(('../components/Hero.astro')!)",
    "import((`../components/Hero.astro?raw` as const)!)",
    "require(<string>'../components/Hero.astro')",
  ])('refuses guarded rename and matching replay with a secondary literal %s', async expression => {
    const component = '<section>Hero</section>';
    const source = (name: string) => expression.startsWith('{') ? main(name) + expression
      : main(name).replace('---\r\n', '---\r\nconst raw = ' + expression + ';\r\n');
    await writeFile(file('component-pages/A.astro'), source('Hero'));
    expect((await rename('Banner')).status()).toBe(409);
    const result = await post('/__sq/local/component-rename', {
      path: userDir, componentPath: 'src/components/Hero.astro', newName: 'Banner',
      expectedFiles: [
        { file: 'src/components/Hero.astro', beforeSource: component, afterSource: null },
        { file: 'src/components/Banner.astro', beforeSource: null, afterSource: component },
        { file: 'src/component-pages/A.astro', beforeSource: source('Hero'), afterSource: source('Banner') },
      ],
    });
    expect(result.status()).toBe(409);
    expect(await read('component-pages/A.astro')).toBe(source('Hero'));
    expect(await read('components/Hero.astro')).toBe(component);
    expect(existsSync(file('components/Banner.astro'))).toBe(false);
  });

  it.each([
    'const { Banner } = Astro.props;',
    "import { Banner } from './icons';",
    "import { Other as Banner } from './icons';",
    'const widgets = [Hero];',
    'const label = `show ${Hero}`;',
    'const widgets = [Banner];',
    'const other = import(`./Hero.astro`);',
  ])('refuses bindings or references in %s without writing', async statement => {
    const source = `---\nimport Hero from './Hero.astro';\n${statement}\n---\n<main><Hero /></main>`;
    await writeFile(file('components/Parent.astro'), source);
    expect((await rename('Banner')).status()).toBe(409);
    expect(await read('components/Parent.astro')).toBe(source);
    expect(await read('component-pages/A.astro')).toBe(main('Hero'));
    expect(existsSync(file('components/Banner.astro'))).toBe(false);
  });

  it.each(['{Hero}', '<div widget={Hero}/>', '<Hero.Part />', '<div {...Hero} />'])(
    'refuses unhandled template references in %s', async expression => {
      const source = `---\nimport Hero from './Hero.astro';\n---\n<main><Hero />${expression}</main>`;
      await writeFile(file('components/Parent.astro'), source);
      expect((await rename('Banner')).status()).toBe(409);
      expect(await read('components/Parent.astro')).toBe(source);
    });

  it.each([' />', '/>\n', ' title="a > b" />', ' a={">"} />', '>Hi</NAME>'])(
    'reverses root usage %s without touching string contents or comments', async tail => {
      const source = (n: string) => `---
const note = 'class Hero';
const label = "import Banner from './Banner.astro'";
const example = \`
// @sq-main Hero
import Hero from './Hero.astro';
\`;
// const Banner = 0;
import ${n} from './${n}.astro';
---
<${n}${tail.replace('NAME', n)}`;
      await writeFile(file('components/Parent.astro'), source('Hero'));
      for (const [from, to] of [['Hero', 'Banner'], ['Banner', 'Hero']]) {
        expect((await rename(to, from)).status()).toBe(200);
        expect(await read('components/Parent.astro')).toBe(source(to));
      }
    });

  it.each([
    ['Source.astro', "---\nimport code from './Hero.astro?raw';\n---\n<pre>{code}</pre>"],
    ['Source.astro', "<p>{(await import('./Hero.astro')).default.name}</p>"],
    ['Example.mdx', "import Hero from /* main */ './Hero.astro'\n\n<Hero/>"],
  ])('refuses unsupported direct references in %s before moving the component (%s)', async (name, source) => {
    await writeFile(file('components/' + name), source);
    expect((await rename('Banner')).status()).toBe(409);
    expect(await read('components/' + name)).toBe(source);
    expect(await read('component-pages/A.astro')).toBe(main('Hero'));
    expect(existsSync(file('components/Banner.astro'))).toBe(false);
  });

  it('refuses MDX with a rendered component and a fenced example before any edits', async () => {
    const mdx = "import Hero from './Hero.astro'\n\n<Hero/>\n\n```astro\n<Hero/>\n```";
    await writeFile(file('components/Example.mdx'), mdx);
    expect((await rename('Banner')).status()).toBe(409);
    expect(await read('components/Example.mdx')).toBe(mdx);
    expect(await read('component-pages/A.astro')).toBe(main('Hero'));
  });

  it('returns exact changes and refuses stale guarded undo, then accepts the unchanged inverse', async () => {
    type Change = {file: string; beforeSource: string | null; afterSource: string | null};
    const { files } = (await rename('Banner')).json() as {files: Change[]};
    expect(files).toHaveLength(3);
    const undo = () => post('/__sq/local/component-rename', {
      path: userDir, componentPath: 'src/components/Banner.astro', newName: 'Hero',
      expectedFiles: files.map(({file, beforeSource, afterSource}) => ({file, beforeSource: afterSource, afterSource: beforeSource})),
    });
    await writeFile(file('component-pages/A.astro'), main('Banner') + 'later');
    expect((await undo()).status()).toBe(409);
    expect(await read('component-pages/A.astro')).toBe(main('Banner') + 'later');
    await writeFile(file('component-pages/A.astro'), main('Banner'));
    expect((await undo()).status()).toBe(200);
    expect(await read('component-pages/A.astro')).toBe(main('Hero'));
    const redo = () => post('/__sq/local/component-rename', {
      path: userDir, componentPath: 'src/components/Hero.astro', newName: 'Banner', expectedFiles: files,
    });
    await writeFile(file('component-pages/Late.astro'), main('Hero'));
    expect((await redo()).status()).toBe(409);
    expect(await read('component-pages/Late.astro')).toBe(main('Hero'));
    await writeFile(file('component-pages/Late.astro'), '<p/>');
    expect((await redo()).status()).toBe(200);
    expect(await read('component-pages/A.astro')).toBe(main('Banner'));
  });

  it('refuses an importer added while waiting for the source lock', async () => {
    let release!: () => void;
    const held = withSourceFileLock(file('components/Hero.astro'), () => new Promise<void>(resolve => { release = resolve; }));
    const renaming = rename('Banner');
    try {
      await vi.waitFor(() => expect(io.reads.has(file('component-pages/A.astro'))).toBe(true));
      await writeFile(file('component-pages/Late.astro'), main('Hero'));
    } finally { release(); await held; }
    expect((await renaming).status()).toBe(409);
    expect(await read('component-pages/A.astro')).toBe(main('Hero'));
    expect(await read('component-pages/Late.astro')).toBe(main('Hero'));
  });

  it.each(['afterReplace', 'beforeLink'] as const)('cannot clobber a destination created at %s', async hook => {
    io[hook] = () => writeFileSync(file('components/Banner.astro'), 'another editor');
    expect((await rename('Banner')).status()).toBe(409);
    expect(await read('components/Banner.astro')).toBe('another editor');
    expect(await read('components/Hero.astro')).toBe('<section>Hero</section>');
    expect(await read('component-pages/A.astro')).toBe(main('Hero'));
  });

  it('uses exclusive creation even for a component without importers', async () => {
    await writeFile(file('components/Unused.astro'), '<p/>');
    io.beforeLink = () => writeFileSync(file('components/Banner.astro'), 'another editor');
    expect((await rename('Banner', 'Unused')).status()).toBe(409);
    expect(await read('components/Banner.astro')).toBe('another editor');
    expect(await read('components/Unused.astro')).toBe('<p/>');
  });

  it('aborts on a concurrent component save and restores every written importer', async () => {
    io.afterReplace = () => writeFileSync(file('components/Hero.astro'), 'later edit');
    expect((await rename('Banner')).status()).toBe(409);
    expect(await read('components/Hero.astro')).toBe('later edit');
    expect(await read('component-pages/A.astro')).toBe(main('Hero'));
    expect(existsSync(file('components/Banner.astro'))).toBe(false);
  });

  it('checks each baseline at replacement and rolls back earlier writes', async () => {
    await writeFile(file('component-pages/B.astro'), main('Hero'));
    io.beforeReplace = target => {
      if (target.startsWith(file('component-pages/B.astro'))) writeFileSync(file('component-pages/B.astro'), 'later edit');
    };
    expect((await rename('Banner')).status()).toBe(409);
    expect(await read('component-pages/A.astro')).toBe(main('Hero'));
    expect(await read('component-pages/B.astro')).toBe('later edit');
    expect(existsSync(file('components/Banner.astro'))).toBe(false);
  });

  it.each(['restore error', 'later save'])('continues rollback after %s and retains the original bytes', async fault => {
    await writeFile(file('component-pages/B.astro'), main('Hero'));
    io.beforeLink = () => {
      if (fault === 'later save') writeFileSync(file('component-pages/B.astro'), 'later edit');
      else io.beforeReplace = target => {
        if (target.startsWith(file('component-pages/B.astro'))) throw new Error('restore failed');
      };
      throw new Error('move failed');
    };
    const res = await rename('Banner');
    expect(res.status()).toBe(500);
    const { error } = res.json() as {error: string};
    expect(error).toContain('move failed');
    expect(error).toContain('B.astro');
    if (fault === 'restore error') expect(error).toContain('restore failed');
    expect(await read('component-pages/A.astro')).toBe(main('Hero'));
    expect(await read('component-pages/B.astro')).toBe(fault === 'later save' ? 'later edit' : main('Banner'));
    expect(await read('components/Hero.astro')).toBe('<section>Hero</section>');
    const backup = readdirSync(file('component-pages')).find(n => n.startsWith('B.astro.') && error.includes(n));
    expect(backup).toBeDefined();
    expect(await read('component-pages/' + backup)).toBe(main('Hero'));
  });

  it('refuses invalid names and importer conflicts before touching any file', async () => {
    const conflict = "---\nimport Hero from './Hero.astro';\nimport Card from './Other.astro';\n---\n<Hero/><Card/>";
    await writeFile(file('components/Parent.astro'), conflict);
    expect((await rename('new-name')).status()).toBe(400);
    expect((await rename('Card')).status()).toBe(409);
    expect(await read('component-pages/A.astro')).toBe(main('Hero'));
    expect(await read('components/Parent.astro')).toBe(conflict);
    expect(existsSync(file('components/Hero.astro'))).toBe(true);
    expect(existsSync(file('components/Card.astro'))).toBe(false);
  });
});

describe('resolveInRoot guard', () => {
  it('refuses a path escaping the component root', () => {
    expect(() => resolveInRoot('/a/b', '../../../etc/passwd')).toThrow(ComponentFileError);
  });

  it('allows a nested path inside the root', () => {
    expect(resolveInRoot('/a/b', 'sub/Thing.astro')).toBe(path.resolve('/a/b/sub/Thing.astro'));
  });
});

describe('the two runtimes are wired to the same guard', () => {
  it('refuses an escaping componentPath in a local project too', async () => {
    const res = await post('/__sq/local/component-delete', {
      path: userDir, componentPath: '../../../../etc/passwd',
    });
    expect(res.status()).toBe(400);
  });
});
