import { medicationBrandFacets, medicationFacets, searchProducts } from './algolia.js';
import { dcbNames, internationalNames } from './dcb.js';

export const fold = text => String(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const phonetic = text => text.replace(/ph/g, 'f').replace(/z/g, 's').replace(/n$/, 'm').replace(/(.)\1/g, '$1');
const qualifiers = new Set('cloridrato sulfato sodico sodica potassico potassica calcio monoidratada monoidratado diidratado pentaidratado acetato citrato fosfato brometo maleato nitrato tartarato hemitartarato anidro anidra'.split(' '));

function add(map, key, value) {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(value);
}

function transposedOfficialNames(word) {
  const candidates = new Set();
  for (let i = 1; i < word.length; i++) {
    if (word[i - 1] === word[i]) continue;
    const candidate = word.slice(0,i - 1) + word[i] + word[i - 1] + word.slice(i + 1);
    if (dcbNames.has(candidate)) candidates.add(candidate);
  }
  return [...candidates];
}
export function nameIndex([ingredients, brands]) {
  const ingredient = new Map(), brand = new Map();
  for (const value of ingredients) {
    const full = fold(value);
    add(ingredient, full, value);
    if (internationalNames.has(full)) add(ingredient, internationalNames.get(full), value);
    // Keep the retailer's complete salt in the search filter. Index the base
    // as an additional spelling only if the official list contains that name.
    const base = full.replace(/^(?:oxalato|bromidrato) de | calcic[oa]$/g, '');
    if (base !== full && dcbNames.has(base)) add(ingredient, base, value);
    const words = full.split(/\s+/).filter(word => !['de', 'do', 'da'].includes(word) && !qualifiers.has(word)
      && !/^(mono|di|tri|tetra|penta|hexa)?-?hidratad[oa]$/.test(word));
    if (words.length === 1) add(ingredient, words[0], value);
  }
  for (const value of brands) add(brand, fold(value), value);
  return { ingredient, brand };
}
// Look up names only. A scoped facet can document a brand omitted from the daily
// index without reading any offers. Keep spelling candidates local to this word.
export function queryNameIndex(names, lookup) {
  const scoped = new Map();
  return async (query = '') => {
    const words = fold(query).split(/\s+/);
    const head = words[0];
    if (!lookup || !/^[\p{L}][\p{L}\d-]{1,39}$/u.test(head)) return names;
    for (let end = words.length; end; end--) {
      const prefix = words.slice(0, end).join(' ');
      if (names.brand.has(prefix) || names.ingredient.has(prefix) ||
          dcbNames.has(prefix) || internationalNames.has(prefix)) return names;
    }
    if (!scoped.has(head)) {
      if (scoped.size >= 128) scoped.delete(scoped.keys().next().value);
      const result = lookup(head).then(values => values.filter(value => {
        const first = fold(value).split(/\s+/)[0];
        return first === head || (head.length >= 3 && first.startsWith(head)) ||
          (head.length >= 5 && Math.abs(first.length - head.length) <= 1 && distance(head, first) <= 1);
      }));
      scoped.set(head, result);
      result.catch(() => { if (scoped.get(head) === result) scoped.delete(head); });
    }
    const values = await scoped.get(head).catch(() => []);
    if (!values.length) return names;
    const brand = new Map(names.brand);
    for (const value of values) {
      const key = fold(value);
      brand.set(key, new Set([...(brand.get(key) ?? []), value]));
    }
    return {...names, brand};
  };
}

let pending, expires = 0;
export async function medicationIndex(query) {
  if (!pending || Date.now() >= expires) {
    expires = Date.now() + 24 * 60 * 60 * 1000;
    pending = medicationFacets()
      .then(({names, limitedBrands}) => queryNameIndex(nameIndex(names), limitedBrands && medicationBrandFacets))
      .catch(err => { pending = undefined; throw err; });
  }
  return (await pending)(query);
}
export function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  let previousRow;
  for (let i = 0; i < a.length; i++) {
    const c = a[i];
    const next = [row[0] + 1];
    for (let j = 0; j < b.length; j++) {
      let cost = Math.min(row[j + 1] + 1, next[j] + 1, row[j] + Number(c !== b[j]));
      if (i > 0 && j > 0 && c === b[j - 1] && a[i - 1] === b[j]) {
        cost = Math.min(cost, previousRow[j - 1] + 1);
      }
      next.push(cost);
    }
    previousRow = row;
    row = next;
  }
  return row[b.length];
}
function fragmentChoices(typed, names) {
  if (typed.length < 8) return [];
  const endings = [];
  const catalog = new Set([...names.ingredient.keys(), ...names.brand.keys()]);
  for (const name of new Set([...catalog, ...dcbNames])) {
    if (!name.endsWith(typed.slice(-6)) || name.length <= typed.length ||
        name.length > typed.length + 5 || !/^[a-z]+$/.test(name)) continue;
    const edits = distance(typed, name.slice(-typed.length));
    if (edits <= 1) endings.push({name, edits, inCatalog:catalog.has(name)});
  }
  endings.sort((a,b) => Number(b.inCatalog) - Number(a.inCatalog) || a.edits - b.edits ||
    a.name.length - b.name.length || a.name.localeCompare(b.name));
  return endings.slice(0, 7).map(entry => entry.name);
}
export function resolveName(query, names) {
  const input = fold(query);
  const tokens = input.split(/\s+/);
  for (let n = tokens.length; n; n--) {
    const prefix = tokens.slice(0, n).join(' ');
    const suffix = tokens.slice(n).join(' ');
    let key = prefix;
    if (!names.ingredient.has(key) && !names.brand.has(key) && !dcbNames.has(key)) {
      key = internationalNames.get(prefix) ?? prefix;
    }
    if (!names.ingredient.has(key) && (key !== prefix || !names.brand.has(key))) {
      if (dcbNames.has(key)) {
        const canonicalQuery = [key, suffix].filter(Boolean).join(' ');
        return {kind:'text', suffix:canonicalQuery, ...(key !== prefix && {
          interpretation:{original:query, interpreted:canonicalQuery},
        })};
      }
      if (n !== 1 || !/^[a-z]{5,40}$/.test(key)) continue;
      // A missing official name must still be available for clarification.
      // Otherwise a distant in-catalog ingredient could win by default.
      const swaps = transposedOfficialNames(key);
      if (swaps.some(name => !names.ingredient.has(name))) {
        const choices = new Set(swaps);
        for (const name of [...names.ingredient.keys(), ...names.brand.keys()]) {
          if (Math.abs(key.length - name.length) <= 1 && distance(key, name) === 1) choices.add(name);
        }
        return {status:'ambiguous', nameCandidates:[...choices].sort(), officialSpellingChoice:true};
      }
      let best = Infinity, found = [];
      const limit = key.length >= 8 ? 2 : 1;
      const plausible = [];
      const sound = phonetic(key);
      for (const word of new Set([...names.ingredient.keys(), ...names.brand.keys()])) {
        const lengthGap = Math.abs(word.length - key.length);
        if (key.length >= 11 && lengthGap <= 3 && word.startsWith(key.slice(0,3)) &&
            word.endsWith(key.slice(-3)) && distance(key, word) === 3) plausible.push(word);
        if (lengthGap > limit) continue;
        const d = distance(sound, phonetic(word));
        if (d > limit || d > best) continue;
        if (d < best) { best = d; found = []; }
        found.push(word);
      }
      if (!found.length) {
        const choices = plausible.length ? plausible.sort() : fragmentChoices(key, names);
        if (choices.length) return {status:'ambiguous', nameCandidates:choices};
        continue;
      }
      if (found.length > 1) return { status: 'ambiguous', nameCandidates: found.sort() };
      key = found[0];
    }
    const ingredient = names.ingredient.get(key), brand = names.brand.get(key);
    if (!ingredient && !brand) continue;
    const field = ingredient ? 'details.activeIngredients.description' : 'filters.Marca';
    const terms = [...(ingredient ?? brand)].map(value => field + ':' + JSON.stringify(value));
    const filters = 'categories.id=532 AND (' + terms.join(' OR ') + ')';
    const interpreted = [key, suffix].filter(Boolean).join(' ');
    return { kind: ingredient ? 'ingredient' : 'brand', name: [...(ingredient ?? brand)][0], suffix, filters,
      ...(interpreted !== input ? { interpretation: { original: query, interpreted } } : {}) };
  }
  return { kind: 'text', suffix: input };
}
export async function resolveMedication(query) {
  if (/^\d+$/.test(query)) return { kind: 'sku', suffix: query };
  return resolveName(query, await medicationIndex(query));
}
export async function medicationSearch(query, options = {}, resolved) {
  const name = resolved ?? await resolveMedication(query);
  if (name.status === 'ambiguous') return { ...name, hits: [], nbPages: 0 };
  const result = await searchProducts(name.suffix, { ...options, filters: name.filters });
  return { ...result, interpretation: name.interpretation, status: result.nbHits ? 'matches' : 'no_reference',
    ...(!result.nbHits ? { hint: `Catalog names are in Portuguese; no match for "${query}".` } : {}) };
}
export async function ingredientPresentations(query, resolved, includeUnpriced = false) {
  const first = await medicationSearch(query, { hitsPerPage: 100 }, resolved);
  const products = first.hits.slice();
  for (let page = 1; page < first.nbPages; page++) {
    const next = await medicationSearch(query, { page, hitsPerPage: 100 }, resolved);
    products.push(...next.hits);
  }
  return products.filter(p => p.isActive !== false && (includeUnpriced || (Number.isFinite(p.price) && p.price > 0)))
    .sort((a, b) => a.price - b.price || String(a.sku).localeCompare(String(b.sku)));
}
