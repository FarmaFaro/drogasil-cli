import test from 'node:test';
import assert from 'node:assert/strict';
import { nameIndex, queryNameIndex, resolveName } from '../src/api/medications.js';
import { medicationIntent, nameChoices } from '../src/api/medication-catalog.js';

const index = nameIndex([
  ['Sulfato de Morfina Pentaidratado', 'Clonazepam', 'Cloridrato de Metformina', 'Paracetamol', 'Dipirona Sódica'],
  ['Frontal', 'Mounjaro', 'Tylenol'],
]);

test('a brand absent from a saturated index is verified before shopping with its presentation intact', async () => {
  const seen = [];
  const namesFor = queryNameIndex(index, async word => {
    seen.push(word);
    return ['Veltrona Plus', 'Marca do anúncio'];
  });
  const query = 'Veltrona Plus 2 mg 30 comprimidos';
  const [intent, names] = await Promise.all([medicationIntent(query, namesFor), namesFor(query)]);
  assert.deepEqual(intent, {kind:'brand', name:'veltrona plus', suffix:'2 mg 30 comprimidos', suggestions:[]});
  assert.match(resolveName(query, names).filters, /filters\.Marca:"Veltrona Plus"/);
  assert.equal(names.brand.has('marca do anuncio'), false);
  assert.equal(index.brand.has('veltrona plus'), false);
  assert.deepEqual(seen, ['veltrona']);
  assert.equal((await medicationIntent('morfi', namesFor)).kind, 'text');
  await namesFor('paracetamol 750 mg');
  await namesFor('acetaminophen');
  assert.deepEqual(seen, ['veltrona', 'morfi']);
});

test('scoped brand lookup retries a failed request and a spelling remains a suggestion', async () => {
  let calls = 0;
  const namesFor = queryNameIndex(index, async () => {
    if (++calls === 1) throw Error('temporary outage');
    return ['Rivotril'];
  });
  assert.equal((await namesFor('rivtoril')).brand.has('rivotril'), false);
  const intent = await medicationIntent('rivtoril 2 mg', namesFor);
  assert.equal(intent.kind, 'text');
  assert.ok(intent.suggestions.includes('rivotril 2 mg'));
  assert.equal(calls, 2);
});

test('translations and spelling corrections resolve to the same structured catalog filter', () => {
  for (const [query, expected] of [
    ['MÓRPHINE', 'morfina'], ['morphina', 'morfina'], ['clonazepan', 'clonazepam'],
    ['acetaminophen', 'paracetamol'], ['metamizole sodium', 'dipirona'],
    ['frantal', 'frontal'], ['monjauro', 'mounjaro'], ['frontol', 'frontal'],
    ['fronatl', 'frontal'], ['tilenol', 'tylenol'],
  ]) {
    const corrected = resolveName(query + ' 2mg', index);
    assert.equal(corrected.filters, resolveName(expected, index).filters);
    assert.equal(corrected.suffix, '2mg');
    assert.equal(corrected.interpretation.interpreted, expected + ' 2mg');
  }
});

test('longer errors and incomplete endings produce evidence-based choices only', async () => {
  assert.deepEqual(resolveName('metimorfina', index).nameCandidates, ['metformina']);
  const names = nameIndex([['Cloridrato de Amitriptilina', 'Cloridrato de Nortriptilina'], []]);
  const choices = await nameChoices('tiptilina', {intentFor:q=>medicationIntent(q,async()=>names)});
  for (const name of ['setiptilina','amitriptilina','nortriptilina']) assert.ok(choices.includes(name));
  assert.equal(resolveName('tiptilina', names).filters, undefined);
});

test('foreign names from official identities preserve presentation, priority and salt information', async () => {
  const offline = async () => { throw Error('catalog unavailable'); };
  for (const [foreign, local] of [
    ['acetaminophen', 'paracetamol'], ['dimenhydrinate', 'dimenidrinato'], ['warfarin sodium', 'varfarina sodica'],
    ['metamizole sodium', 'dipirona'], ['dipyrone', 'dipirona monoidratada'],
  ]) {
    const intent = await medicationIntent(foreign + ' 2 mg', offline);
    assert.equal(intent.suggestionBasis, 'substance_identity');
    assert.deepEqual(intent.suggestions, [local + ' 2 mg']);
  }
  assert.ok(!(await medicationIntent('metamizole', offline)).suggestions.includes('dipirona'));
  const brand = nameIndex([[], ['Acetaminophen', 'Frantal', 'Frontal']]);
  for (const q of ['acetaminophen','frantal']) {
    assert.equal(resolveName(q,brand).kind, 'brand');
    assert.deepEqual((await medicationIntent(q,async()=>brand)).suggestions, []);
  }
  assert.equal(resolveName('acetaminophen',nameIndex([[],['Paracetamol']])).filters, undefined);
});

test('unlisted typos use the same edits for any catalog brand and retain ties', async () => {
  const brands = ['Belvona', 'Calpira', 'Zulfira', 'Delnixa', 'Veltrona', 'Kolmira', 'Welvixa', 'Jeltora'];
  const names = nameIndex([[], brands]);
  for (const brand of brands.map(s=>s.toLowerCase())) {
    for (const typo of [brand.slice(0,2) + brand[3] + brand[2] + brand.slice(4), brand.slice(0,3)+'q'+brand.slice(4)]) {
      const intent = await medicationIntent(typo+' 20 mg', async()=>names);
      assert.ok(intent.suggestions.includes(brand+' 20 mg'), typo);
    }
  }
  const twins = nameIndex([[], ['Celvona', 'Belvona']]);
  assert.deepEqual(await nameChoices('zelvona', {intentFor:q=>medicationIntent(q,async()=>twins)}), ['belvona','celvona']);
  assert.deepEqual((await medicationIntent('qqzxvvkkk',async()=>names)).suggestions, []);
});

test('documented base names select only their own catalog salts', async () => {
  const salts = ['Oxalato de Escitalopram', 'Bromidrato de Citalopram', 'Citalopram', 'Rosuvastatina Cálcica'];
  const names = nameIndex([salts, []]);
  assert.deepEqual([...names.ingredient.get('escitalopram')], [salts[0]]);
  assert.deepEqual([...names.ingredient.get('citalopram')], salts.slice(1, 3));
  assert.deepEqual([...names.ingredient.get('rosuvastatina')], [salts[3]]);
  assert.equal(names.ingredient.has('oxalato'), false);
  for (const [typo, identity] of [['escitlaopram','escitalopram'], ['rosuvastatnia','rosuvastatina']]) {
    const choices = await nameChoices(typo, {intentFor:term=>medicationIntent(term, async()=>names),
      resolve:async term=>resolveName(term,names)});
    assert.deepEqual(choices,[identity]);
    const exact = resolveName(identity + ' 10 mg', names);
    assert.equal(exact.interpretation, undefined);
    assert.equal(exact.suffix, '10 mg');
    assert.equal(exact.filters, resolveName([...names.ingredient.get(identity)][0], names).filters);
  }
});

test('a retailer carrying only citalopram cannot reinterpret an official escitalopram request', async () => {
  const names = nameIndex([['Citalopram'], []]);
  for (const name of ['escitalopram', 'oxalato de escitalopram']) {
    assert.deepEqual(resolveName(name + ' 10 mg', names), {kind:'text', suffix:name+' 10 mg'});
  }
  const uncertainty = resolveName('escitlaopram 10 mg', names);
  assert.equal(uncertainty.filters, undefined);
  assert.deepEqual(uncertainty.nameCandidates,['escitalopram']);
  const options = await nameChoices('escitlaopram 10 mg', {
    intentFor:term=>medicationIntent(term, async()=>names), resolve:async term=>resolveName(term,names),
  });
  assert.deepEqual(options,['escitalopram 10 mg']);
});
