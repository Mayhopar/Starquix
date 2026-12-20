import { mkdir, copyFile } from 'node:fs/promises';
const modules = ['sq-editable-scan', 'sq-editable-catalog', 'sq-editable-capabilities', 'sq-class-ownership', 'sq-prop-fallback', 'sq-expression-ownership'];
const declarations = process.argv.includes('--declarations');
const dest = new URL(declarations ? '../src/shared/' : '../dist/shared/', import.meta.url);
await mkdir(dest, { recursive: true });
for (const name of modules) {
  const file = `${name}.${declarations ? 'd.ts' : 'js'}`;
  await copyFile(new URL(`../../preview-template/src/plugins/${file}`, import.meta.url), new URL(file, dest));
}
