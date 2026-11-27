/**
 * WordPress import: a field's value learned from samples (growth ledger, S20). A sample is a value and the facts of the
 * record it belongs to (its title, its link, the parts of its date…: named strings). A recipe is fixed text and facts
 * that writes every sample's value exactly — or one such recipe per value of one fact with few values (a plural, a part
 * one format doesn't show). Nothing is recognised by name: a recipe either writes the samples or isn't one.
 */
export type Facts = Record<string, string>;
export type Part = string | { fact: string };
/** `parts`: the recipe — with `by`, the one for a value of that fact no sample had (what most samples do). null: no value. */
export interface Recipe { parts: Part[] | null; by?: string; cases?: Record<string, Part[] | null> }

// shortcut: a longer value (a whole per-entry part) isn't learned — the search recurses once per character.
const LONGEST = 4000;

/** Fixed text and facts that write every value: all the values read at once, left to right — a fact where it stands in
 *  each of them, else a character they all have. Only a fact that differs among the samples is one: what every sample
 *  says alike is fixed text, whichever fact happens to say the same (a "© 2026" on posts all of 2026). `families`: the
 *  facts taken whole (a date's parts, by their names' prefix) — where the value has one of a family's facts that
 *  differs, its others count too, alike or not: "November 26, 2026 at 7:20 am" on comments all of one November is a
 *  date, not "November" and a day. */
function recipeOf(values: string[], facts: Facts[], families: string[]): Part[] | null {
  if (values.some((v) => v.length > LONGEST)) return null;
  const differs = (f: string) => facts.some((x) => x[f] !== facts[0][f]);
  const said = Object.keys(facts[0]).filter((f) => facts.every((x) => x[f]));
  const family = (f: string) => families.find((p) => f.startsWith(p));
  const whole = said.filter((f) => !differs(f) && family(f) !== undefined && said.some((g) => g.startsWith(family(f)!) && differs(g)));
  const found = whole.length ? search(values, facts, [...said.filter(differs), ...whole]) : null;
  // …only where the value does have a part of the family that differs.
  const sound = found?.every((p) => typeof p === 'string' || differs(p.fact) || found.some((q) => typeof q !== 'string' && differs(q.fact) && family(q.fact) === family(p.fact)));
  return found && sound ? found : search(values, facts, said.filter(differs));
}

function search(values: string[], facts: Facts[], candidates: string[]): Part[] | null {
  const names = [...candidates].sort((a, b) => facts[0][b].length - facts[0][a].length); // the longer first: a link before the path inside it
  const dead = new Set<string>();
  const from = (at: number[]): Part[] | null => {
    if (at.every((p, e) => p === values[e].length)) return [];
    const key = at.join();
    if (dead.has(key)) return null;
    for (const fact of names) {
      if (!values.every((v, e) => v.startsWith(facts[e][fact], at[e]))) continue;
      const rest = from(at.map((p, e) => p + facts[e][fact].length));
      if (rest) return [{ fact }, ...rest];
    }
    const c = values[0][at[0]];
    if (c !== undefined && values.every((v, e) => v[at[e]] === c)) {
      const rest = from(at.map((p) => p + 1));
      if (rest) return typeof rest[0] === 'string' ? [c + rest[0], ...rest.slice(1)] : [c, ...rest];
    }
    dead.add(key);
    return null;
  };
  return from(values.map(() => 0));
}

// A recipe that differs by a fact is believed where every value of the fact has this many samples: with one, any fact
// that happens to tell that sample apart would "explain" whatever it shows.
const MIN_CASE = 2;

/** The recipe that writes every sample's value. A value is a text; `null`: the sample was looked at and has none (its
 *  page doesn't show that part) — which a recipe must explain too; `undefined`: not a sample. `split`: the facts with
 *  few values a recipe may differ by, tried in order: each value of the fact with samples that all have the part (and
 *  one recipe writes them) or all lack it. */
export function learn(values: Array<string | null | undefined>, facts: Facts[], split: string[] = [], families: string[] = []): Recipe | null {
  const at = values.flatMap((v, i) => (v === undefined ? [] : [i]));
  const vs = at.map((i) => values[i] as string | null);
  const fs = at.map((i) => facts[i]);
  const texts = (ks: number[]) => ks.map((k) => vs[k] as string);
  const all = vs.map((_, k) => k);
  if (!vs.some((v) => v !== null)) return null;
  if (!vs.includes(null)) {
    const whole = recipeOf(texts(all), fs, families);
    if (whole) return { parts: whole };
  }
  for (const by of split) {
    const groups = new Map<string, number[]>();
    fs.forEach((f, k) => groups.set(f[by] ?? '', [...(groups.get(f[by] ?? '') ?? []), k]));
    if (groups.size < 2 || [...groups.values()].some((ks) => ks.length < MIN_CASE)) continue;
    const cases: Record<string, Part[] | null> = {};
    for (const [value, ks] of groups) {
      const none = ks.filter((k) => vs[k] === null).length;
      const parts = none === ks.length ? null : none ? undefined : recipeOf(texts(ks), ks.map((k) => fs[k]), families) ?? undefined;
      if (parts === undefined) break; // some have it and some don't, or no recipe writes them
      cases[value] = parts;
    }
    if (Object.keys(cases).length < groups.size) continue;
    const [most] = [...groups].sort((a, b) => b[1].length - a[1].length)[0];
    return { by, cases, parts: cases[most] };
  }
  return null;
}

/** The value a recipe writes for a record; null: it has none. */
export const write = (recipe: Recipe, facts: Facts): string | null => {
  const picked = recipe.by !== undefined ? recipe.cases?.[facts[recipe.by] ?? ''] : undefined;
  const parts = picked === undefined ? recipe.parts : picked;
  return parts && parts.map((p) => (typeof p === 'string' ? p : facts[p.fact] ?? '')).join('');
};

/** `learn` on real pages, where a sample or two have something of their own (a comment counted with its pingbacks, an
 *  address the author changed since): the recipe is the one **most** samples teach.
 *  - No fact says who has the part: the recipe of the ones that have it when they are the most (none when most lack it)
 *    — a part must not vanish from every record because one sample is built differently.
 *  - No recipe writes them all: one that a handful of them teach and that writes four in five of all is the recipe; the
 *    samples it doesn't write keep what they captured. */
export function learnMost(values: Array<string | null | undefined>, facts: Facts[], split: string[] = [], families: string[] = []): Recipe | null {
  const told = learn(values, facts, split, families);
  if (told) return told;
  const at = values.flatMap((v, i) => (v === undefined ? [] : [i]));
  const has = at.filter((i) => values[i] !== null);
  if (has.length < at.length && has.length * 2 > at.length) return learnMost(values.map((v) => v ?? undefined), facts, split, families);
  // A handful at a time, from different ends of the samples: the first whose recipe writes most of them all.
  const few = Math.min(6, at.length - 1);
  if (few < MIN_CASE + 1) return null;
  for (let from = 0; from + few <= at.length; from += Math.max(1, Math.floor((at.length - few) / 4))) {
    const hand = new Set(at.slice(from, from + few));
    const recipe = learn(values.map((v, i) => (hand.has(i) ? v : undefined)), facts, split, families);
    if (recipe && at.filter((i) => write(recipe, facts[i]) === values[i]).length * 5 >= at.length * 4) return recipe;
  }
  return null;
}
