import { describe, it, expect } from 'vitest';
import { planMoveLayer, readOffset, splitPlace, withOffset } from '../componentPageLayout';
import { planMakeComponentFromSource, planDetachComponent } from '../componentPage';

const PAGE = 'src/component-pages/Page1.astro';

describe('place classes', () => {
  it('splits a class list into its place and the rest', () => {
    expect(splitPlace('w-4 absolute left-[10px] bg-black top-[-4px]')).toEqual({ place: 'absolute left-[10px] top-[-4px]', rest: 'w-4 bg-black' });
    expect(readOffset('absolute left-[10px] top-[-4px]')).toEqual({ x: 10, y: -4 });
    expect(readOffset('w-4')).toEqual({ x: null, y: null });
  });
  it('places a class list, keeping its own classes first', () => {
    expect(withOffset('w-4 relative left-[1px] bg-black', 20.4, 30)).toBe('w-4 bg-black absolute left-[20px] top-[30px]');
  });
});

describe('planMoveLayer', () => {
  const source = '---\n---\n<p class="w-4">One</p>\n<p class="w-4 absolute left-[10px] top-[20px]">Two</p>\n';
  it('moves a placed layer by the drag', () => {
    const [change] = planMoveLayer({ pageFile: PAGE, pageSource: source, location: { file: PAGE, line: 4, column: 1 }, dx: 5, dy: -8, rendered: { x: 0, y: 0 } });
    expect(change.afterSource).toBe('---\n---\n<p class="w-4">One</p>\n<p class="w-4 absolute left-[15px] top-[12px]">Two</p>\n');
  });
  it('places a flow layer from where it renders', () => {
    const [change] = planMoveLayer({ pageFile: PAGE, pageSource: source, location: { file: PAGE, line: 3, column: 1 }, dx: 5, dy: 5, rendered: { x: 100, y: 40 } });
    expect(change.afterSource).toContain('<p class="w-4 absolute left-[105px] top-[45px]">One</p>');
    expect(change.afterSource).toContain('<p class="w-4 absolute left-[10px] top-[20px]">Two</p>');
  });
  it('places a component by its usage tag', () => {
    const page = "---\nimport P from '../components/P.astro';\n---\n<P />\n";
    const [change] = planMoveLayer({ pageFile: PAGE, pageSource: page, location: { file: PAGE, line: 4, column: 1 }, dx: 1, dy: 2, rendered: { x: 10, y: 10 } });
    expect(change.afterSource).toBe("---\nimport P from '../components/P.astro';\n---\n<P class=\"absolute left-[11px] top-[12px]\" />\n");
  });
  it('refuses another file', () => {
    expect(() => planMoveLayer({ pageFile: PAGE, pageSource: source, location: { file: 'src/components/P.astro', line: 3, column: 1 }, dx: 1, dy: 1, rendered: { x: 0, y: 0 } })).toThrow();
  });
  it('places a layer of a site page from where it renders', () => {
    const [change] = planMoveLayer({ pageFile: 'src/pages/index.astro', pageSource: source, location: { file: 'src/pages/index.astro', line: 3, column: 1 }, dx: 1, dy: 1, rendered: { x: 0, y: 0 } });
    expect(change.afterSource).toContain('<p class="w-4 absolute left-[1px] top-[1px]">One</p>');
  });
});

describe('Make component keeps the place on the page', () => {
  const page = '---\n---\n<p class="w-[269px] h-[101px] absolute left-[40px] top-[60px]">Type here</p>\n';
  const make = () => planMakeComponentFromSource({ pageFile: PAGE, pageSource: page, tag: 'p', existingNames: [], line: 3, column: 1 });
  it('forwards the class prop and moves the place to the usage tag', () => {
    const plan = make();
    expect(plan.files.find(f => f.file === plan.componentPath)!.afterSource)
      .toBe('---\nconst { class: className } = Astro.props;\n---\n<p class:list={["w-[269px] h-[101px]", className]}>Type here</p>\n');
    expect(plan.files.find(f => f.file === PAGE)!.afterSource)
      .toBe("---\nimport P from '../components/P.astro';\n---\n<div data-sq-set=\"P\" class=\"absolute left-[24px] top-[44px]\">\n  <P class=\"absolute left-[16px] top-[16px]\" />\n</div>\n");
  });
  it('detach returns the page bytes, place included', () => {
    const plan = make();
    const detached = planDetachComponent({
      pageFile: PAGE, pageSource: plan.files.find(f => f.file === PAGE)!.afterSource!,
      componentName: plan.componentName, componentPath: plan.componentPath,
      componentSource: plan.files.find(f => f.file === plan.componentPath)!.afterSource!, importedElsewhere: false,
    });
    expect(detached.files.find(f => f.file === PAGE)!.afterSource).toBe(page);
  });
  it('gives a root without classes a forwarded class list too', () => {
    const plan = planMakeComponentFromSource({ pageFile: PAGE, pageSource: '---\n---\n<p>Hi</p>\n', tag: 'p', existingNames: [], line: 3, column: 1 });
    expect(plan.files.find(f => f.file === plan.componentPath)!.afterSource).toContain('<p class:list={["", className]}>Hi</p>');
  });
});
