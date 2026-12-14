import { normalize } from '../api/presentation-label.js';

const plainText = html => normalize(html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' '));
const countedTitle = /^([\p{L}][\p{L} -]+?) (\d+(?:\.\d+)?(?:mcg|mg|g)) ([1-9]\d*) (comprimidos?|capsulas?)$/u;
// Accept a statement about this exact pack. A reference to another tablet or
// its instructions elsewhere in the description cannot establish a route.
const packStatement = /(?:^|[.!?]\s+)(?:esta|essa) apresentacao (?:traz|contem) (comprimidos?|capsulas?) de (\d+(?:\.\d+)?(?:mcg|mg|g)) em (?:embalagem|caixa) com ([1-9]\d*) unidades?, para (?:uso|administracao) por via (oral|sublingual)(?=\s*[.!?](?:\s|$)|$)/g;

export function packRouteEvidence(row, declaredRoutes) {
  if (!row.productUrl || declaredRoutes.length < 2) return;
  const title = normalize(row.name);
  const pack = countedTitle.exec(title);
  if (!pack || (row.itemName && normalize(row.itemName) !== title)) return;
  const [, name, strength, count, form] = pack;
  const fields = row.facts ?? {};
  const labels = field => [fields[field]].flat().filter(Boolean).map(normalize);
  if (labels('Dosagem').some(value => value !== strength) ||
      labels('Quantidade').some(value => ![count, count + ' unidades', count + ' ' + form].includes(value))) return;
  const routes = new Set();
  for (const html of [fields['Descrição PDP']].flat()) {
    if (typeof html !== 'string') continue;
    for (const section of html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>([\s\S]*?)(?=<h[1-6]\b|$)/gi)) {
      const heading = plainText(section[1]).split(/\s+[–—-]\s+/)[0];
      if (![name + ' ' + strength, title].includes(heading)) continue;
      for (const paragraph of section[2].matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
        for (const [, label, dose, units, route] of plainText(paragraph[1]).matchAll(packStatement)) {
          if (dose === strength && units === count && label.replace(/s$/, '') === form.replace(/s$/, '')) routes.add(route);
        }
      }
    }
  }
  const [route] = routes;
  if (routes.size !== 1 || !declaredRoutes.some(r => normalize(r).replace(/^(?:via|uso) /, '') === route)) return;
  return {route:route === 'oral' ? 'Oral' : 'Sublingual', source:'retailer_pack_description',
    url:row.productUrl, declaredRoutes};
}
