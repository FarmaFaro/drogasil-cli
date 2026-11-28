import { readFileSync } from 'node:fs';

// The packaged index contains lowercase, accent-folded official names.
export const dcbNames = new Set(readFileSync(new URL('../data/dcb-names.txt', import.meta.url), 'utf8').trimEnd().split('\n'));

// Only exact, unambiguous substance identities from the offline CAS join.
export const internationalNames = new Map(readFileSync(
  new URL('../data/ingredient-names.tsv', import.meta.url), 'utf8',
).trimEnd().split('\n').slice(1).map(line => {
  const [foreign, denomination] = line.split('\t', 2);
  return [foreign, denomination];
}));
