import { searchProducts, getProductsBySku } from './algolia.js';
import { medicationType, productInfo } from './product-info.js';
import { readStorefront } from './storefront.js';
import { compareProducts, normalizeOrigin } from './compare.js';
import { bottleVolumeConflict, documentedSublingual } from './presentation-label.js';
import { consistentPackCount } from './counted-pack.js';

const norm = text => String(text ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
  .replace(/(\d),(\d)/g,'$1.$2').replace(/\s*\/\s*/g,'/');
export function validBarcode(code) {
  return /^(?:\d{8}|\d{12,14})$/.test(code) && !/^0+$/.test(code) &&
    [...code].reverse().reduce((sum,n,i) => sum + Number(n) * (i % 2 ? 3 : 1),0) % 10 === 0;
}
function dimensions(title) {
  const text = norm(title);
  const tokens = pattern => [...new Set([...text.matchAll(pattern)].map(m => m[0].replace(/\s/g,'')))].sort().join('|');
  const forms = ['comprimido','capsula','gotas','xarope','pomada','creme','injeta','suspensao','spray','adesivo','supositorio'];
  return {
    strength: tokens(/\d+(?:\.\d+)?\s*(?:mcg|mg|ui|g)\b(?:\/(?:\d+\s*)?(?:ml|g|dose|gota)\b)?/g),
    volume: tokens(/(?<!\/)\b\d+(?:\.\d+)?\s*ml\b/g),
    count: [...text.matchAll(/(\d+)\s*(?:comprimidos?|capsulas?|unidades?|ampolas?|frascos?)\b/g)].map(m=>m[1]).join('|'),
    form: forms.filter(f=>text.includes(f)).join('|'),
    release: /\b(xr|xl|sr|cr|lp|retard)\b|liberacao (?:prolongada|modificada|controlada)/.test(text),
    route: ['nasal','oftalm','otolog','vaginal','retal','topico'].filter(f=>text.includes(f)).join('|'),
    multiplier: text.match(/\b(\d+)\s*[x×]\s*\d+/)?.[1] ?? '1',
  };
}
function ingredientNames(row) {
  const fields = [row.activeIngredients, row.details?.activeIngredients, row.facts?.activeIngredients,
    row.facts?.NomeSubstanciaPrincipioAtivo, row.facts?.['Princípio Ativo']];
  return [...new Set(fields.flat().map(item => typeof item === 'string' ? item : item?.description)
    .filter(value => typeof value === 'string' && value.trim())
    .map(value => norm(value).replace(/^com\s+/, '').trim()))].sort();
}

export function samePack(anchor, row) {
  if (!validBarcode(anchor.gtin) || anchor.gtin !== row.gtin) return false;
  for (const product of [anchor, row]) {
    if (bottleVolumeConflict(product)) return false;
    const quantity = product.facts?.Quantidade ?? product.details?.quantidade ?? product.packageQuantities ?? product.pack;
    if (![product.name, product.itemName].every(title => consistentPackCount(title, quantity))) return false;
  }
  // A seller can advertise an extra item only in its full title while the SKU
  // and itemName still identify the underlying medicine. The barcode cannot
  // establish equivalence for a promotional bundle.
  const bundle = /\b(?:kit|brinde|gratis)\b|\+\s*(?:\d+\s*)?(?:porta[- ]?comprimidos?|frasco|embalagem)|\bleve\s+\d+\s+(?:e\s+)?pague\b/;
  if ([anchor,row].some(p=>bundle.test(norm([p.name,p.itemName].join(' '))))) return false;
  const ingredientsA = ingredientNames(anchor), ingredientsB = ingredientNames(row);
  if (ingredientsA.length && ingredientsB.length && JSON.stringify(ingredientsA) !== JSON.stringify(ingredientsB)) return false;
  const a = dimensions(anchor.itemName ?? anchor.name), b = dimensions(row.itemName ?? row.name);
  const sublingual = product => documentedSublingual([product.name,product.itemName].join(' '),
    product.dosageForm ?? product.filters?.['Forma farmacêutica'] ?? product.facts?.['Forma Farmacêutica'],
    product.administrationRoute ?? product.filters?.['Via de administração'] ?? product.facts?.['Via de Administração']);
  if (a.release !== b.release || sublingual(anchor) !== sublingual(row) || a.route !== b.route || a.multiplier !== b.multiplier) return false;
  for (const key of ['strength','volume','count','form']) if (a[key] && b[key] && a[key] !== b[key]) return false;
  return !!(a.strength && a.strength === b.strength && ((a.volume && a.volume === b.volume) || (a.count && a.count === b.count)));
}
function reference(p) { return { ...productInfo(p), gtin: String(p.eanCode ?? ''), itemName: p.name, activeIngredients:ingredientNames(p),
  dosageForm:p.filters?.['Forma farmacêutica'], administrationRoute:p.filters?.['Via de administração'] }; }

// Without a chosen retailer product, a barcode identifies a comparable pack
// only if the independently documented presentations agree. A sparse label
// can match two incompatible labels, so check every pair.
export function agreeOnRetailPack(products) {
  const documented = products.filter(row => samePack(row, row));
  if (!documented.length) return {status:'no_reference'};
  const disagree = documented.some((row, index) =>
    documented.some((other, j) => j > index && !samePack(row, other)));
  if (!disagree) return {status:'matched', product:documented[0]};
  const candidates = new Map();
  for (const row of documented) {
    const {retailer, sku, gtin, name, itemName, type} = row;
    const activeIngredients = ingredientNames(row);
    const candidate = {retailer, sku, gtin, name, itemName, type, activeIngredients};
    candidates.set(JSON.stringify(candidate),candidate);
  }
  return {status:'presentation_unconfirmed', candidates:[...candidates.values()],
    question:'Os catálogos indicam apresentações diferentes. Qual delas você procura?'};
}

function packReference(row, retailer) {
  const {sku, gtin, name, itemName, type, brand, pack, referencePriceBRL} = row;
  return {retailer, sku, gtin, name, itemName, type, brand, pack, referencePriceBRL, activeIngredients:ingredientNames(row),
    dosageForm:row.dosageForm ?? row.facts?.['Forma Farmacêutica'],
    administrationRoute:row.administrationRoute ?? row.facts?.['Via de Administração'],
    packageQuantities:row.packageQuantities ?? row.facts?.Quantidade ?? pack};
}

async function readPartner(provider, origin, gtin) {
  try {
    if (origin && provider.serves && !await provider.serves(origin)) return {provider,status:'outside_local_directory'};
    const candidates = await provider.byGtin(gtin);
    return {provider, candidates:candidates.filter(row => row.gtin === gtin)};
  } catch {
    return {provider,status:'source_failed'};
  }
}

export async function compareRetailPrices(input, { zipcode, coordinates, retailers, includeGenerics = false, includeDrogasil = true, referenceProduct }) {
  const query = String(input).trim();
  if (zipcode != null && coordinates != null) throw new TypeError('Informe apenas uma origem');
  const location = coordinates == null ? null : { latitude: coordinates.latitude, longitude: coordinates.longitude };
  const normalized = normalizeOrigin(zipcode == null ? location : { zipcode });
  const origin = normalized?.zipcode ?? normalized;
  const localPriceScope = zipcode != null ? 'verified_for_cep' : 'verified_for_coordinates';
  const exactGtin = validBarcode(query);
  let hits, catalogFailed = false;
  if (referenceProduct && (!exactGtin || referenceProduct.gtin !== query || !samePack(referenceProduct,referenceProduct))) {
    return {status:'presentation_unconfirmed', verifiedOffers:[], onlineOffers:[], checkedRetailers:[], issues:[]};
  }
  if (exactGtin) {
    try {
      hits = (await searchProducts(query, { hitsPerPage: 100 })).hits.filter(p => String(p.eanCode) === query);
    } catch {
      hits = [];
      catalogFailed = true;
    }
  }
  else if (/^\d+$/.test(query)) hits = (await getProductsBySku([query])).filter(Boolean);
  else {
    const r = await compareProducts(query, { resolveNames:true, includeUnpriced:true });
    if (r.candidates || r.groups || r.nameCandidates || r.ingredientCandidates) return { status: 'ambiguous',
      candidates: (r.candidates ?? r.groups?.flat() ?? []).map(reference), names: r.nameCandidates ?? r.ingredientCandidates };
    hits = (r.products ?? []).filter(p => !r.requestedBrandSkus || r.requestedBrandSkus.includes(String(p.sku)));
  }
  const primaryReference = hit => ({...reference(hit), retailer:'Drogasil'});
  const hadPrimaryListings = hits.length > 0;
  if (referenceProduct) hits = hits.filter(hit => samePack(referenceProduct,primaryReference(hit)) &&
    (referenceProduct.retailer !== 'Drogasil' || String(hit.sku) === String(referenceProduct.sku)));
  const gtinDisagrees = referenceProduct && hadPrimaryListings && !hits.length;
  const unique = new Map(hits.map(p => [String(p.sku),p]));
  if (unique.size > 1 && !referenceProduct) return { status: 'ambiguous', candidates: [...unique.values()].map(reference) };
  // Two listings for an explicitly chosen box can still have different sellers.
  // Never attribute an arbitrary Drogasil offer or its generics to that box.
  const hit = unique.size === 1 ? unique.values().next().value : null;
  if (!hit && !exactGtin) return { status: 'no_reference', verifiedOffers: [], onlineOffers: [], checkedRetailers:includeDrogasil ? [{ retailer:'Drogasil', status:'no_exact_match' }] : [] };
  let anchor = referenceProduct ? packReference(referenceProduct,referenceProduct.retailer) : hit ? primaryReference(hit) : null;
  if (anchor && !validBarcode(anchor.gtin)) return { status: 'missing_gtin', reference:anchor };
  const verifiedOffers = [], onlineOffers = [], checked = [], issues = [];
  const referenceConflict = hit && bottleVolumeConflict(hit);
  if (referenceConflict) {
    if (includeDrogasil) checked.push({retailer:'Drogasil', status:'presentation_unconfirmed'});
    return { status:'presentation_unconfirmed', reference:anchor, verifiedOffers, onlineOffers, checkedRetailers:checked,
      issues:[{retailer:'Drogasil', status:'conflicting_bottle_volume', ...referenceConflict}] };
  }
  const catalogs = await Promise.all(retailers.map(provider => readPartner(provider, origin, anchor?.gtin ?? query)));
  if (exactGtin && !referenceProduct) {
    const rows = catalogs.flatMap(({provider,candidates}) => (candidates ?? []).map(row => ({...row, retailer:provider.name})));
    const decision = agreeOnRetailPack(anchor ? [anchor, ...rows] : rows);
    if (decision.status === 'presentation_unconfirmed') {
      if (includeDrogasil) checked.push({retailer:'Drogasil',status:hit ? decision.status : catalogFailed ? 'source_failed' : 'no_exact_match'});
      for (const {provider,candidates,status} of catalogs) checked.push({retailer:provider.name,
        status:status ?? (candidates.length ? decision.status : 'no_exact_match')});
      return {...decision, verifiedOffers, onlineOffers, checkedRetailers:checked,
        issues:[{status:'conflicting_catalog_presentations'}]};
    }
    if (!anchor && decision.product) anchor = packReference(decision.product,decision.product.retailer);
  }
  if (includeDrogasil && !hit) checked.push({retailer:'Drogasil',status:gtinDisagrees ? 'presentation_unconfirmed' :
    unique.size > 1 ? 'choose_offer' : catalogFailed ? 'source_failed' : 'no_exact_match'});
  else if (includeDrogasil) try {
    const { snapshot } = await readStorefront(hit,query);
    onlineOffers.push({ retailer:'Drogasil', sku:String(hit.sku), gtin:String(hit.eanCode), name:hit.name, seller:snapshot.seller,
      currentPrice:snapshot.currentPrice,listPrice:snapshot.listPrice,discountPercentage:snapshot.discountPercentage,
      inStock:snapshot.inStock, currency:'BRL', type:medicationType(hit),
      productUrl:snapshot.productUrl, observedAt:snapshot.scrapedAt, priceScope:'anonymous_online' });
    checked.push({ retailer:'Drogasil', status:'online_only' });
  } catch { checked.push({ retailer:'Drogasil',status:'source_failed' }); }
  for (const {provider,candidates,status} of catalogs) {
    if (status) {
      checked.push({retailer:provider.name, status});
      continue;
    }
    try {
      for (const candidate of candidates) {
        const conflict = bottleVolumeConflict(candidate);
        if (conflict && !issues.some(issue => issue.retailer === provider.name && issue.status === 'conflicting_bottle_volume' && issue.sku === candidate.sku)) {
          issues.push({retailer:provider.name, sku:candidate.sku, status:'conflicting_bottle_volume', ...conflict,
            productUrl:candidate.productUrl});
        }
      }
      const matched = anchor ? candidates.filter(row => samePack(anchor,row) &&
        (provider.name !== referenceProduct?.retailer || String(row.sku) === String(referenceProduct.sku))) : [];
      let verified = 0;
      for (const row of matched) {
        let offer = row;
        if (origin) {
          try { offer = await provider.local(row,origin); }
          catch { issues.push({ retailer:provider.name, sku:row.sku, status:'location_lookup_failed' }); }
        }
        if (['verified_for_coordinates', 'verified_for_cep'].includes(offer.priceScope) && offer.priceScope !== localPriceScope) {
          issues.push({ retailer:provider.name, sku:row.sku, status:'location_scope_mismatch' });
          offer = row;
        }
        const { facts, methods = [], branches, ...publicFields } = offer;
        const entry = { ...publicFields, type: offer.type ?? medicationType(offer),
          ...(branches ? { reportedBranches: branches } : {}),
          fulfillment: [...new Set(methods.map(m => m.channel))],
          fulfillmentOptions: methods.map(({ channel, service, feeBRL, pickupPointId, branch, address }) => ({
            channel, service, feeBRL, ...(channel === 'pickup-in-point' && { pickupPointId, branch, address }),
          })),
        };
        if (origin && offer.priceScope === localPriceScope && Number.isFinite(offer.currentPrice)) {
          verifiedOffers.push(entry); verified++;
        } else onlineOffers.push(entry);
      }
      checked.push({ retailer:provider.name,status:verified ? 'verified' : matched.length ? 'online_only' :
        candidates.length ? 'presentation_unconfirmed' : 'no_exact_match' });
    } catch { checked.push({ retailer:provider.name,status:'source_failed' }); }
  }
  verifiedOffers.sort((a,b)=>a.currentPrice-b.currentPrice || a.retailer.localeCompare(b.retailer));
  onlineOffers.sort((a,b) => (a.currentPrice ?? Infinity) - (b.currentPrice ?? Infinity) ||
    a.retailer.localeCompare(b.retailer));
  if (!anchor) return { status: issues.some(issue => issue.status === 'conflicting_bottle_volume') ? 'presentation_unconfirmed' : 'no_reference',
    verifiedOffers, onlineOffers, checkedRetailers: checked, issues };
  const genericOptions = [];
  if (includeGenerics && !hit) issues.push({ retailer: 'Drogasil', status: 'generic_reference_unavailable' });
  if (includeGenerics && hit) try {
    const result = await compareProducts(String(hit.sku),{ resolveNames:true });
    for (const product of result.products ?? []) {
      const option = reference(product);
      if (option.type === 'Genérico' && option.sku !== String(hit.sku)) genericOptions.push(option);
    }
  } catch { issues.push({ retailer: 'Drogasil', status: 'generic_lookup_failed' }); }
  return { status:'matched', reference:anchor, verifiedOffers, onlineOffers, genericOptions, checkedRetailers:checked, issues,
    conditions:'Online prices were observed for one pack without a selected location. A storefront with a saved postcode can display a different price. Delivery fees and personalized discounts are excluded.' };
}
