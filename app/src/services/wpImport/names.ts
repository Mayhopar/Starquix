/** WordPress import: the first of `base`, `base2`, `base3`… that `taken` doesn't have. */
export const fresh = (base: string, taken: (name: string) => boolean): string => {
  let name = base;
  for (let i = 2; taken(name); i++) name = `${base}${i}`;
  return name;
};
