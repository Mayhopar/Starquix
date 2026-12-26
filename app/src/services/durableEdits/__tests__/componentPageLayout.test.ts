import { describe, it, expect } from 'vitest';
import { planMoveLayer, moveOffsetClasses, readOffset, splitPlace, withOffset } from '../componentPageLayout';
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
  it('every side a layer is pinned to is its place; look-alikes are not', () => {
    expect(splitPlace('absolute right-4 -top-2 inset-x-0 left-1/2 p-2 inset-shadow-sm inset-ring-2 md:right-8'))
      .toEqual({ place: 'absolute right-4 -top-2 inset-x-0 left-1/2', rest: 'p-2 inset-shadow-sm inset-ring-2 md:right-8' });
    expect(withOffset('absolute right-4 inset-y-0 w-4', 10, 20)).toBe('w-4 absolute left-[10px] top-[20px]');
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

describe('Create component keeps the place on the page', () => {
  const page = '---\n---\n<p class="w-[269px] h-[101px] absolute left-[40px] top-[60px]">Type here</p>\n';
  const make = () => planMakeComponentFromSource({ pageFile: PAGE, pageSource: page, existingNames: [], line: 3, column: 1 });
  it('forwards the class prop and moves the place to the usage tag', () => {
    const plan = make();
    expect(plan.files.find(f => f.file === plan.componentPath)!.afterSource)
      .toBe('---\nconst { class: className } = Astro.props;\n---\n<p class:list={["w-[269px] h-[101px]", className]}>Type here</p>\n');
    expect(plan.files.find(f => f.file === PAGE)!.afterSource)
      .toBe("---\n// @sq-main P\nimport P from '../components/P.astro';\n---\n<P class=\"absolute left-[40px] top-[60px]\" />\n");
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
    const plan = planMakeComponentFromSource({ pageFile: PAGE, pageSource: '---\n---\n<p>Hi</p>\n', existingNames: [], line: 3, column: 1 });
    expect(plan.files.find(f => f.file === plan.componentPath)!.afterSource).toContain('<p class:list={["", className]}>Hi</p>');
  });
});


describe('relative movement offsets', () => {
  it.each([
    ['relative', 'relative left-[5px] top-[-8px]'],
    ['relative left-[0px]', 'relative left-[5px] top-[-8px]'],
    ['relative left-[12px] top-[-4px]', 'relative left-[17px] top-[-12px]'],
    ['fixed', 'fixed left-[105px] top-[32px]'],
  ])('moves %s without converting its positioning', (classes, expected) => {
    const pageSource = `<P class="${classes}" />`;
    const [change] = planMoveLayer({ pageFile: PAGE, pageSource, location: { file: PAGE, line: 1, column: 1 }, dx: 5, dy: -8, rendered: { x: 100, y: 40 } });
    expect(change.afterSource).toBe(`<P class="${expected}" />`);
  });
});

it('uses effective component root defaults while writing only the usage', () => {
  const pageSource = '<Card class="bg-red-500" />\n<Card />';
  const [change] = planMoveLayer({ pageFile: PAGE, pageSource, location: { file: PAGE, line: 1, column: 1 }, dx: -10, dy: 8, rendered: { x: 200, y: 120 }, effectiveClasses: 'relative left-[12px] p-8' });
  expect(change.afterSource).toBe('<Card class="bg-red-500 relative left-[2px] top-[8px]" />\n<Card />');
});
it('accumulates scale, decimal, opposite and non-pixel offsets without conflicting tokens', () => {
  expect(moveOffsetClasses('relative left-4 top-[1.5px] bg-red-500', 5, -8, { x: 90, y: 90 })).toBe('bg-red-500 relative left-[21px] top-[-6px]');
  expect(moveOffsetClasses('relative right-[12px] bottom-[8px]', 5, 10, { x: 90, y: 90 })).toContain('left-[-7px] top-[2px]');
  const first = moveOffsetClasses('relative left-[2rem] top-[10%]', 5, -8, { x: 90, y: 90 });
  expect(first).toBe('relative left-[calc(2rem_+_5px)] top-[calc(10%_+_-8px)]');
  expect(moveOffsetClasses(first, -2, 4, { x: 90, y: 90 })).toBe('relative left-[calc(calc(2rem_+_5px)_+_-2px)] top-[calc(calc(10%_+_-8px)_+_4px)]');
});

it('re-anchors an absolute layer held by right/bottom to left/top, and keeps right/bottom beside an authored left/top', () => {
  expect(moveOffsetClasses('absolute right-4 bottom-4 bg-red-500', 5, -8, { x: 90, y: 60 })).toBe('bg-red-500 absolute left-[95px] top-[52px]');
  expect(moveOffsetClasses('absolute left-4 right-4 top-2', 5, -8, { x: 90, y: 60 })).toBe('right-4 absolute left-[21px] top-[0px]');
});

// Owner 2026-12-26: made into a component, a layer pinned right kept `right-4` inside it. A drag then set `left` outside it:
// pinned on both sides, it stretched.
it('a layer pinned to the right becomes a component that carries nothing of its place, and drags without stretching', () => {
  const page = '---\n---\n<div class="relative">\n  <p class="absolute right-4 top-4 bg-red-500">Hi</p>\n</div>\n';
  const [component, placed] = planMakeComponentFromSource({ pageFile: PAGE, pageSource: page, existingNames: [], line: 4, column: 3 }).files;
  expect(component.afterSource).toContain('<p class:list={["bg-red-500", className]}>');
  expect(placed.afterSource).toContain('<P class="absolute right-4 top-4" />');
  const line = placed.afterSource!.split('\n').findIndex(l => l.includes('<P ')) + 1;
  const [moved] = planMoveLayer({ pageFile: PAGE, pageSource: placed.afterSource!, location: { file: PAGE, line, column: 3 },
    effectiveClasses: 'bg-red-500 absolute right-4 top-4', dx: -50, dy: 20, rendered: { x: 900, y: 16 } });
  expect(moved.afterSource).toContain('<P class="absolute left-[850px] top-[36px]" />');
});
