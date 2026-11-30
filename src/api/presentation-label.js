export function normalize(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/(\d),(\d)/g, '$1.$2').replace(/(\d)\s+(?=mg|mcg|ml|g\b)/g, '$1')
    .replace(/(\d)\.0+(?=[a-z\s]|$)/g, '$1').trim().replace(/\s+/g, ' ');
}

// Retailers sometimes prefix the trade name with the product's therapeutic class.
// Only strip leading category labels so references to other medicines stay excluded.
export function titleStartsWithTradeName(title, tradeName) {
  const name = normalize(title);
  const trade = normalize(tradeName);
  if (!trade) return false;
  const withoutCategory = name.replace(/^(?:(?:analgesico|antialergico|antitermico|medicamento)\s+(?:e\s+)?)+/u, '');
  return [name, withoutCategory].some(label => label === trade || label.startsWith(trade + ' '));
}

// Packaging prose can sit between the dosage and the count in a user's query.
export function catalogQuery(value) {
  return value.replace(/\bem\s+(?=gotas?\b)/giu, '')
    .replace(/\bde\s+(?=\d+(?:[.,]\d+)?\s*(?:mcg|mg|g|ui)\b)/giu, '')
    .replace(/\b(?:por\s+via|via)\s+(?=sub[- ]?lingua(?:l|is)\b)|\bem\s+(?=comprimidos?\s+sub[- ]?lingua(?:l|is)\b)/giu, '')
    .replace(/\bfrasco\s+(?:de|com)\s+(?=\d+(?:[.,]\d+)?\s*m[lL]\b)/gu, (phrase, offset, text) =>
      /\d\s*$/.test(text.slice(0, offset)) ? phrase : '')
    .replace(/\s*,?\s*\b(?:(?:caixa|embalagem)\s+(?:de|com)|com)\s+(?=\d+\s+(?:comprimidos?|c[áa]psulas?)\b)/giu, ' ').trim();
}

// A box count does not specify its dosage form. Keep it out of full-text search
// and compare it with the number of pieces documented for the actual pack.
export function unitPackRequest(query) {
  // After a strength, catalogs and shoppers also write “30 mg, 60 unidades”.
  // Keep a standalone dose in units, or units/mL, out of pack counting.
  const counted = query.replace(/(\b\d+(?:[.,]\d+)?\s*(?:mcg|mg|g))\s*,?\s+(?=\d+\s+unidades?\b)/iu, '$1 com ');
  const match = /(?:,?\s*)\b(?:(?:caixa|embalagem)\s+(?:com|de)\s+(\d+)(?:\s+unidades?)?|com\s+(\d+)(?:\s+unidades?)?)(?=\s*(?:[.!?]?\s*$|,\s*\p{L}))/iu.exec(counted);
  if (!match) return null;
  const before = counted.slice(0, match.index), after = counted.slice(match.index + match[0].length);
  return {count:Number(match[1] ?? match[2]), terms:(before + ' ' + after.replace(/^[,.!?]/, '')).trim()};
}

export function matchesUnitPack(product, count) {
  const counts = [];
  const observe = value => {
    const text = normalize(value);
    if (/\b(?:kit|brinde|gratis)\b|\d\s*[x×]\s*\d/.test(text)) return false;
    const pieces = /(?<![\d.,])\b(\d+)\s*(?:comprimidos?|capsulas?|ampolas?|frascos?|saches?|adesivos?|supositorios?|pastilhas?|unidades?|unid\.?|un\.?)\b/g;
    for (const match of text.matchAll(pieces)) counts.push(Number(match[1]));
    return true;
  };
  for (const title of [product.name, product.itemName]) if (!observe(title)) return false;
  for (const raw of [product.details?.quantidade, product.filters?.Quantidade,
    product.facts?.Quantidade, product.packageQuantities].flat().filter(v => v != null)) {
    if (!observe(raw)) return false;
    if (/^\d+$/.test(String(raw).trim())) counts.push(Number(raw));
  }
  return count > 0 && counts.length > 0 && counts.every(value => value === count);
}

export const normalizeSublingual = value => value.replace(/\bsub[- ]?lingua(?:l|is)\b/giu, 'sublingual');

// Some labels print the unit only once, e.g. "5 + 10 mg".
export function expandSharedStrengthUnit(text) {
  return text.replace(/\b((?:\d+(?:\.\d+)?\s*\+\s*)+)(\d+(?:\.\d+)?)\s*(mcg|mg|g|ui)\b/g,
    (_, prefix, last, unit) => prefix.replace(/(\d+(?:\.\d+)?)(?=\s*\+)/g, '$1' + unit) + last + unit);
}

function strengthProfile(value) {
  const label = expandSharedStrengthUnit(normalize(value)).replace(/\s*\/\s*|\s+por\s+(?=(?:\d+(?:\.\d+)?\s*)?(?:ml|g|h|doses?|gotas?)\b)/g, '/');
  const pattern = /\b(\d+(?:\.\d+)?)\s*(mcg|µg|mg|g|ui|%)(?:\/(\d+(?:\.\d+)?)?\s*(ml|g|h|doses?|gotas?))?(?![\p{L}\d/])/gu;
  const profile = new Map();
  const group = new Map();
  let end = 0;
  for (const match of label.matchAll(pattern)) {
    const [measure, amount, unit, perQuantity, perUnit] = match;
    const between = label.slice(end, match.index);
    const joined = /^\s*\+\s*[\p{L}\s-]*$/u.test(between);
    // On semisolid packs a standalone mass describes the tube.
    if (unit === 'g' && !measure.includes('/') && !joined && /\b(?:bisnaga|pomada|creme|gel)\b|\/g\b/.test(label)) continue;
    if (!joined) group.clear();
    const scale = {g:1000000,mg:1000,mcg:1,'µg':1}[unit];
    const mass = scale ? Number(amount) * scale + 'mcg' : Number(amount) + unit;
    const key = perUnit ? mass + '/' + Number(perQuantity ?? 1) + perUnit.replace(/s$/, '') : mass;
    group.set(key, (group.get(key) ?? 0) + 1);
    profile.set(key, Math.max(group.get(key), profile.get(key) ?? 0));
    end = match.index + measure.length;
  }
  return profile;
}

// Repeated copies of the title describe the same pack. Only a joined group
// of strengths or the structured ingredient count establishes multiplicity.
export function matchesStrengthComposition(product, query, verifiedIngredients) {
  const requested = strengthProfile(query);
  if (!requested.size) return true;
  const details = product.details ?? {};
  const fields = [details.activeIngredients, verifiedIngredients, product.activeIngredients,
    product.facts?.NomeSubstanciaPrincipioAtivo, product.facts?.['Princípio Ativo']];
  const ingredientCounts = fields.map(field => new Set([field].flat().flatMap(item => {
    const label = normalize(typeof item === 'string' ? item : item?.description);
    return label.split(/\s*\+\s*/).filter(Boolean);
  })).size);
  const count = [...requested.values()].reduce((a,b) => a + b, 0);
  const components = Math.max(...ingredientCounts, Number(details.activeNumberIngredient) || 0);
  if (components > count) return false;
  const observed = new Map();
  // Catalog dosage fields sometimes publish only the numerator. They cannot
  // override an explicit concentration on the pack, or establish one alone.
  const concentrations = [...requested.keys()].filter(key => key.includes('/'));
  for (const label of [product.name, product.itemName, details.dosageList, product.facts?.Dosagem].flat()) {
    for (const [strength, amount] of strengthProfile(label)) {
      if (!requested.has(strength) && concentrations.some(key => key.startsWith(strength + '/'))) continue;
      if (amount > (requested.get(strength) ?? 0)) return false;
      observed.set(strength, Math.max(amount, observed.get(strength) ?? 0));
    }
  }
  for (const [strength, amount] of requested) {
    if (amount > 1 && (observed.get(strength) ?? 0) < amount) return false;
  }
  return true;
}

export function presentationTokens(value) {
  return expandSharedStrengthUnit(normalizeSublingual(normalize(value))).replace(/\s*\/\s*/g, '/')
    .replace(/\b(\d+)\s+(comprimidos?|capsulas?|frascos?)\b/g, '$1$2')
    .replace(/(comprimido|capsula|frasco)s\b/g, '$1')
    .match(/[\p{L}\d.]+(?:\/[\p{L}\d.]+)?/gu) ?? [];
}

// Full-text search can omit fields that identify drops and sublingual tablets.
// Remove these terms for retrieval, then verify the entire request on each pack.
export function presentationSearchTerms(query) {
  const terms = unitPackRequest(query)?.terms ?? query;
  return terms.replace(/\b(?:gotas|sub[- ]?lingua(?:l|is))\b/giu, ' ').replace(/\s+/g, ' ').trim();
}

export const requestsSublingual = query => /\bsub[- ]?lingua(?:l|is)\b/iu.test(query);

// A category may list several administration routes shared by unrelated packs.
// The title, a specific form, or a single declared route can identify this pack.
export function documentedSublingual(title, forms, routes) {
  if (requestsSublingual(title)) return true;
  const labels = [...new Set([forms].flat().filter(Boolean).map(normalize))];
  if (labels.length === 1 && requestsSublingual(labels[0])) return true;
  const declared = [...new Set([routes].flat().filter(Boolean).map(normalize))];
  return declared.length === 1 && /^(?:(?:uso|via) )?sublingual$/.test(declared[0]);
}

export function requestsDrops(query) {
  return /\b(?:gotas?|gts)\b/iu.test(query);
}

// Compare explicit package volumes. A concentration denominator or a dose per
// administration does not describe the amount in a sealed bottle.
export function bottleVolumeConflict(product) {
  const volumes = values => [...new Set(values.map(Number))].sort((a, b) => a - b);
  const titles = [product.name, product.itemName].filter(Boolean).map(normalize);
  if (titles.some(title => /\bkit\b|\b\d+\s*[x×]\s*\d|\b(?:[2-9]|\d{2,})\s*frascos?\b/.test(title))) return null;
  const titleVolumes = titles.flatMap(title => {
    const label = title.replace(/(?:\/|\bpor\s+)\s*\d+(?:\.\d+)?\s*ml\b/g, '');
    return [...label.matchAll(/\b(\d+(?:\.\d+)?)\s*ml\b(?!\s*\/)/g)].map(match => match[1]);
  });
  const fieldVolumes = [product.facts?.Quantidade, product.details?.quantidade,
    product.filters?.Quantidade, product.packageQuantities, product.pack].flat().filter(Boolean)
    .map(value => /^(\d+(?:\.\d+)?)\s*ml$/.exec(normalize(value))?.[1]).filter(Boolean);
  const labelMl = volumes(titleVolumes), quantityMl = volumes(fieldVolumes);
  if (!labelMl.length || !quantityMl.length || new Set([...labelMl, ...quantityMl]).size === 1) return null;
  return { labelMl, quantityMl };
}

export function documentedDrops(product) {
  const label = normalize([product.name, product.filters?.['Forma farmacêutica']].join(' '));
  if (/\b(?:injet[a-z]*|ampolas?|comprimidos?|capsulas?)\b/.test(label)) return false;
  if (/\bgotas\b/.test(label)) return true;
  if (!/\b(?:solucao|suspensao)\b/.test(label) || !/\boral\b/.test(normalize(
    [label, product.filters?.['Via de administração']].join(' ')))) return false;
  const brand = normalize(product.brand);
  if (!brand) return false;
  const description = labelDescription(product);
  if (/\badministrar por via oral[.:; ]+dissolver as gotas\b/.test(description)) return true;
  const prefixes = description.split(/[.:;!?]/).map(part => part.trim().replace(/^(?:a|o) /, ''));
  return prefixes.some(part => part.startsWith(brand + ' ') &&
    /^(?:solucao|suspensao)(?: oral)?(?: em)? gotas\b/.test(part.slice(brand.length + 1)));
}

export function matchesRequest(product, query) {
  if (!matchesStrengthComposition(product, query)) return false;
  const units = unitPackRequest(query);
  if (units && !matchesUnitPack(product, units.count)) return false;
  const requested = presentationTokens(units?.terms ?? query);
  if (requested.some(term => /^\d+(?:\.\d+)?ml$/.test(term)) && bottleVolumeConflict(product)) return false;
  const fields = [product.name, product.filters?.['Forma farmacêutica'], product.details?.quantidade,
    ...(product.details?.dosageList ?? [])];
  const route = product.filters?.['Via de administração'];
  if (requestsSublingual(query)) {
    if (!documentedSublingual(product.name, product.filters?.['Forma farmacêutica'], route) &&
        !requestsSublingual(product.details?.quantidade)) return false;
    fields.push('sublingual');
  } else fields.push(route);
  const evidence = fields.flat().flatMap(presentationTokens);
  for (const word of [...evidence]) {
    const count = /^\d+(comprimido|capsula|frasco)$/.exec(word);
    if (count) evidence.push(count[1]);
  }
  if (requested.includes('gotas') && documentedDrops(product)) evidence.push('gotas');
  const packVolumes = presentationTokens(product.details?.quantidade).filter(t => /^\d+(?:\.\d+)?ml$/.test(t));
  return (Boolean(units) || requested.length > 0) && requested.every(term =>
    evidence.includes(term) && (!/^\d+(?:\.\d+)?ml$/.test(term) || !packVolumes.length || packVolumes.includes(term)));
}

export function matchesLabeledDropRequest(row,query) {
  if (bottleVolumeConflict(row)) return false;
  const [form,route] = [row.facts?.['Forma Farmacêutica'] ?? row.facts?.Apresentação, row.facts?.['Forma de Administração']];
  const asProduct = name => ({name,filters:{'Forma farmacêutica':form,'Via de administração':route}});
  if (/\b(?:kit|brinde|gratis|injet[a-z]*|ampolas?|comprimidos?|capsulas?)\b/.test(normalize([row.name, row.itemName, form].join(' ')))) return false;
  const requested = catalogQuery(query);
  return [row.name,row.itemName ?? row.name].every(name => matchesRequest(asProduct(name),requested) &&
    (!/\bgts\b/iu.test(query) || documentedDrops(asProduct(name))));
}

export function labelDescription(product) {
  return normalize(String(product.productDescription ?? '').replace(/<[^>]*>/g, ' ')
    .replace(/&([aeiou])(?:acute|circ|tilde|grave);/gi, '$1').replace(/&ccedil;/gi, 'c')
    .replace(/(?:&reg;|®)/g, '').replace(/&nbsp;/g, ' '));
}
