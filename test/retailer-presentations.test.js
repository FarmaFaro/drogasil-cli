import assert from 'node:assert/strict';
import test from 'node:test';
import { literalBrandPack } from '../src/api/compare.js';
import { catalogQuery, matchesRequest, unitPackRequest } from '../src/api/presentation-label.js';
import { samePack } from '../src/api/retail-prices.js';
import { medicationCard } from '../src/retailers/catalog.js';
import { brandPacks, withBrandPacks } from '../src/retailers/presentation-search.js';
import { retailerComparison } from '../src/retailers/shopping.js';
import { verifiedRow } from '../src/api/medication-catalog.js';

const gtin = '7894916513005';
const bottle = { name: 'Patz Hemitartarato de Zolpidem 10mg/ml 20ml Solução Gotas', gtin, sku: 'local', sellerId: '1' };
const reference = { name: 'Patz GTS 10mg/ml gotas 20ml', sku: 'reference', eanCode: gtin };
const prose = 'Patz GTS em gotas, frasco de 20 mL';

test('a trade name after a pharmacy category survives a manufacturer-branded product lookup', async () => {
  const query = 'Loratamed 10 mg com 12 comprimidos';
  const row = {sku:'101', gtin:'7896523202822', sellerId:'1', brand:'Cimed',
    name:'Antialérgico Loratamed 10mg 12 Comprimidos'};
  const source = {search:async () => [row], product:async () => [row]};
  const adapter = withBrandPacks(source,async () => ({brand:'Loratamed',hits:[]}));
  const result = await retailerComparison({retailer:'drogariasaopaulo',query,includeGenerics:false},adapter,{});
  assert.deepEqual(result.products.map(p => [p.requestedTradeName,p.brand,p.role]),[['Loratamed','Cimed','requested']]);
  const singleName = {kind:'brand',name:'Loratamed',suffix:''};
  assert.equal(verifiedRow(row,singleName).requestedTradeName,'Loratamed');
  assert.equal(verifiedRow({...row,name:'Alternativa a Loratamed'},singleName),undefined);
  for (const name of [
    'Antialérgico Loratamed 10mg 6 comprimidos',
    'Antialérgico Loratamed 5mg 12 comprimidos',
    'Antialérgico Loratamed 1mg/ml xarope 100ml',
    'Antialérgico Loratamedina 10mg 12 comprimidos',
    'Antialérgico genérico equivalente a Loratamed 10mg 12 comprimidos',
    'Antialérgico sem Loratamed 10mg 12 comprimidos',
    'Kit Loratamed 10mg 12 comprimidos',
  ]) assert.equal(literalBrandPack({...row,name},query,'Loratamed'),false,name);
  assert.equal(literalBrandPack({brand:'Fabricante',name:'Analgésico e Antitérmico Tylenol 750mg 20 comprimidos'},
    'Tylenol 750 mg 20 comprimidos','Tylenol'),true);
});

test('sublingual matching uses each pack’s own evidence and preserves strength and count', () => {
  const name = 'Rivotril 0,25 mg 30 comprimidos';
  const structured = {name, filters:{'Forma farmacêutica':'Comprimido sublingual','Via de administração':'Uso oral'}};
  const plural = {name:name+' sublinguais'};
  const mixedRoutes = {'Via de Administração':['Sublingual','Via oral']};
  for (const row of [structured, plural]) {
    assert.ok(matchesRequest(row, catalogQuery('Rivotril em comprimidos sublinguais')));
    assert.ok(matchesRequest(row, '0,25 mg 30 comprimidos sublinguais'));
    assert.equal(matchesRequest(row, '2 mg sublingual'), false);
    assert.equal(matchesRequest(row, '60 comprimidos sublinguais'), false);
  }
  assert.equal(literalBrandPack({name, facts:mixedRoutes}, 'Rivotril sublingual', 'Rivotril'), false);
  assert.equal(literalBrandPack({name, facts:{'Via de Administração':['Via sublingual']}}, 'Rivotril sublingual', 'Rivotril'), true);
  assert.deepEqual(medicationCard({...plural,facts:mixedRoutes}).routes,['Sublingual']);
  assert.ok(samePack({...structured,gtin}, {...plural,gtin}));
  assert.equal(samePack({...plural,gtin}, {gtin,name,itemName:name,facts:mixedRoutes}), false);
});

test('a product detail listing the manufacturer preserves the verified trade name only for the same pack', async () => {
  const row={sku:'10',gtin,sellerId:'1',brand:'Fabricante',name:'Marca 0,25 mg 30 comprimidos sublinguais'};
  const source={search:async()=>[row],product:async()=>[row]};
  const adapter=withBrandPacks(source,async()=>({brand:'Marca',hits:[]}));
  const args={retailer:'partner',query:'Marca sublingual',includeGenerics:false};
  const result=await retailerComparison(args,adapter,{});
  assert.equal(result.products[0].requestedTradeName,'Marca');
  assert.equal(result.products[0].brand,'Fabricante');
  const changed=await retailerComparison(args,{...adapter,product:async()=>[{...row,gtin:'7899547543766'}]},{});
  assert.equal(changed.products[0].requestedTradeName,undefined);
});

test('a local pack can omit the brand suffix and still corroborate drops and the bottle volume', async () => {
  const source = { search: async () => [bottle], byGtin: async () => [bottle, { ...bottle, sku: 'kit', name: bottle.name + ' + porta-comprimidos' }] };
  const search = withBrandPacks(source, async query => ({ brand: 'Patz', hits: query.includes('30') ? [] : [reference] })).search;
  for (const query of ['Patz GTS', prose]) {
    const rows = await search(query);
    assert.deepEqual(rows.map(row => row.sku), ['local']);
    assert.equal(rows[0].presentationEvidence, 'verified_reference_barcode_and_pack');
  }
  assert.deepEqual(await search(prose.replace('20','30')), []);
  assert.equal(literalBrandPack(bottle, 'Patz GTS 5mg/ml', 'Patz'), false);
});

test('release evidence, pack count and brand constrain the literal retailer fallback', () => {
  const query = 'Frontal 2 mg 30 comprimidos de liberação imediata';
  const name = 'Frontal 2 mg 30 comprimidos';
  assert.equal(literalBrandPack({name},query,'Frontal'), false);
  assert.equal(literalBrandPack({name: name+' Liberação Imediata'},query,'Frontal'), true);
  assert.equal(literalBrandPack({name: name+' XR'},query,'Frontal'), false);
  assert.equal(literalBrandPack({name: name+' XR'},query.replace('imediata','prolongada'),'Frontal'), true);
  assert.equal(literalBrandPack({name: name+' XR'},query.replace('30','60').replace('imediata','prolongada'),'Frontal'), false);
});

test('spelling suggestions still need confirmation, and an unavailable source is an error', async () => {
  const resolve = async () => ({kind:'brand',name:'Frontal'});
  const compare = async () => { throw new Error('outage'); };
  assert.equal(await brandPacks('Frntal 2 mg',{resolve,compare}),null);
  await assert.rejects(brandPacks('Frontal 2 mg',{resolve,compare}),/outage/);
});

test('a retailer that repeats its final full page terminates', async () => {
  let calls = 0;
  const source = {search:async () => { calls++; return Array(50).fill(bottle); }};
  assert.deepEqual(await withBrandPacks(source,async () => ({brand:'Patz',hits:[]})).search('Patz GTS 30ml'),[]);
  assert.equal(calls,2);
});

test('mixed route facets require a pack-specific statement about the named presentation', () => {
  const name = 'Marca Exemplo 0,5 mg 20 comprimidos';
  const source = 'https://example.test/apresentacao';
  const header = '<h2>Marca Exemplo 0,5mg — informações</h2>';
  const statement = 'Esta apresentação traz comprimidos de 0,5 mg em embalagem com 20 unidades, para uso por <a>via oral</a>.';
  const declaredRoutes = ['Sublingual', 'Via Oral'];
  const card = (html, changes, fields) => medicationCard({name,productUrl:source,...changes,
    facts:{'Forma de Administração':declaredRoutes,'Descrição PDP':[html],...fields}});
  const body = header + '<p>' + statement + '</p>';
  const verified = card(body);
  assert.deepEqual(verified.routes, ['Oral']);
  assert.deepEqual(verified.routeEvidence,{route:'Oral',source:'retailer_pack_description',url:source,declaredRoutes});
  assert.equal(verified.routeStatus,undefined);
  for (const conflict of [body.replace('Exemplo','Errada'), body.replace('0,5mg','0,25mg'),
      body.replace('0,5 mg','5 mg'), body.replace('20 unidades','30 unidades'),
      body.replace('traz comprimidos','traz cápsulas'), body.replace('Esta apresentação','Outra apresentação'),
      body.replace('por <a>via oral','por <a>via oral ou sublingual'),
      body.replace('<p>','<h3>Outros produtos</h3><p>'),
      body + '<p>' + statement.replace('via oral','via sublingual') + '</p>']) {
    const result = card(conflict);
    assert.deepEqual(result.routes,declaredRoutes);
    assert.equal(result.routeStatus,'conflicting_evidence');
    assert.equal(result.routeEvidence,undefined);
  }
  assert.equal(card(body,{itemName:'Outra marca 0,5mg 20 comprimidos'}).routeEvidence,undefined);
  assert.equal(card(body,{productUrl:null}).routeEvidence,undefined);
  assert.equal(card(body,{},{Dosagem:['2 mg']}).routeEvidence,undefined);
  assert.equal(card(body,{},{Quantidade:['10 comprimidos']}).routeEvidence,undefined);
});

test('an implicit unit in a box count matches documented pieces without guessing the form', () => {
  const suffix = 'sublingual 0,25 mg, caixa com 30';
  const row = {name:'Marca 0,25 mg 30 comprimidos sublinguais', brand:'Marca'};
  const intent = {kind:'brand', name:'Marca', suffix};
  assert.ok(matchesRequest(row, suffix));
  assert.ok(matchesRequest(row, '0,25 mg, caixa com 30, sublingual'));
  assert.ok(literalBrandPack(row, 'Marca ' + suffix, 'Marca'));
  assert.ok(verifiedRow(row, intent));
  assert.ok(matchesRequest({name:'Outra marca 2 mg 30 cápsulas'}, '2 mg, embalagem de 30 unidades'));
  assert.ok(matchesRequest({name:'Marca 2 mg', details:{quantidade:'30 UN'}}, '2 mg, caixa com 30'));
  for (const other of [
    {name:'Marca sublingual 30 mg 60 comprimidos'},
    {name:'Marca sublingual 0,25 mg solução 30 mL'},
    {name:'Marca sublingual 0,25 mg 60 comprimidos'},
    {name:'Marca 0,25 mg 30 comprimidos'},
    {...row,details:{quantidade:'60 comprimidos'}},
    {...row,itemName:'Marca 0,25 mg 60 comprimidos sublinguais'},
    {...row,name:'Kit 2 x ' + row.name},
  ]) assert.equal(matchesRequest(other, suffix), false, other.name);
  assert.equal(literalBrandPack({...row,facts:{Quantidade:'60'}}, 'Marca ' + suffix, 'Marca'),false);
  assert.equal(verifiedRow({...row,facts:{Quantidade:'60'}}, intent),undefined);
  assert.equal(matchesRequest({name:'30 mg'}, 'caixa com 30'),false);
  assert.equal(matchesRequest({name:'Marca 2 mg 30 cápsulas'}, '2 mg caixa com 30 comprimidos'),false);
});

test('a count expressed as “com 60 unidades” keeps the dose and verifies each local pack independently', () => {
  const suffix = '30 mg com 60 unidades';
  const intent = {kind:'brand', name:'Exemplo', suffix};
  for (const form of ['cápsulas de liberação prolongada','comprimidos']) {
    const row = {name:'Exemplo 30 mg 60 '+form,brand:'Exemplo'};
    assert.ok(matchesRequest(row, suffix));
    assert.ok(verifiedRow(row, intent));
    for (const other of [{...row,name:'Exemplo 30 mg 50 '+form}, {...row,name:'Exemplo 10 mg 60 '+form},
      {...row,name:'Exemplo 30 mg 60 mL'}, {...row,facts:{Quantidade:'50'}}]) {
      assert.equal(matchesRequest(other,suffix),false);
      assert.equal(verifiedRow(other,intent),undefined);
    }
  }
  for (const strength of ['com 60 unidades/mL', 'com 60 unidades internacionais', 'com 60 mg', 'com 60 mL']) {
    assert.equal(unitPackRequest(strength),null);
  }
  for (const suffix of ['de 30 mg com 60 unidades','de 30 mg, 60 unidades','30mg 60 unidades']) {
    const intent = {kind:'brand',name:'exemplo',suffix};
    const row = {brand:'Exemplo',name:'Exemplo 30 mg 60 cápsulas'};
    assert.ok(verifiedRow(row,intent),suffix);
    assert.equal(verifiedRow({...row,name:'Exemplo 30 mg 50 cápsulas'},intent),undefined);
    assert.equal(verifiedRow({...row,name:'Exemplo 10 mg 60 cápsulas'},intent),undefined);
  }
  for (const dose of ['60 unidades','insulina 60 unidades/mL','30 mg 60 unidades internacionais','30 mg 60 unidades/mL']) {
    assert.equal(unitPackRequest(dose),null);
  }
});

test('one requested strength cannot select a combination by brand, local title or reference barcode', async () => {
  const query = 'Buscopan 10 mg 20 comprimidos';
  const compound = 'Buscopan Composto Butilbrometo de Escopolamina 10 mg + Dipirona Sódica 250 mg 20 comprimidos';
  const combinedQuery = 'Buscopan Composto 10 mg + 250 mg 20 comprimidos';
  const row = {sku:'combined', sellerId:'1', name:compound, gtin};
  const ref = {name:compound, eanCode:gtin};
  const source = {byGtin:async () => [row], search:async () => [row]};
  const search = withBrandPacks(source, async () => ({brand:'Buscopan', hits:[ref]})).search;
  assert.equal(matchesRequest(row, query), false);
  assert.equal(literalBrandPack(row, query, 'Buscopan'), false);
  assert.equal(verifiedRow(row, {kind:'brand',name:'Buscopan',suffix:'10 mg 20 comprimidos'}), undefined);
  assert.deepEqual(await search(query), []);
  assert.deepEqual((await search(combinedQuery)).map(p => p.sku), ['combined']);
  assert.ok(verifiedRow(row,{kind:'brand',name:'Buscopan Composto',suffix:'10 mg + 250 mg 20 comprimidos'}));
  assert.equal(verifiedRow({name:'Marca 5 mg'},{kind:'brand',name:'Marca',suffix:'5 mg'},
    {ingredients:['Componente A','Componente B']}),undefined);
  const abbreviated = {...row, name:'Buscopan 10 mg 20 comprimidos', itemName:compound};
  assert.equal(literalBrandPack(abbreviated,query,'Buscopan'),false);
});

test('strength evidence handles common units, repeated labels, combinations and package sizes', () => {
  const cases = [
    ['Marca 5 + 10 mg 20 comprimidos','10 mg',false],
    ['Marca 5 + 10 mg 20 comprimidos','5 mg + 10 mg',true],
    ['Marca 5 mg + 5 mg 20 comprimidos','5 mg',false],
    ['Marca 5 mg + 5 mg 20 comprimidos','5 mg + 5 mg',true],
    ['Marca 5 mg 20 comprimidos','5 mg + 5 mg',false],
    ['Marca 5 mg + 10 mg 20 comprimidos','5 mg + 5 mg',false],
    ['Marca 5 mg 20 comprimidos — Marca 5 mg','5 mg',true],
    ['Marca 500 mg/5 mL frasco 60 mL','500 mg/5 mL',true],
    ['Marca 500 mg/5 mL suspensão oral','500 mg',false],
    ['Marca 500 mg por 5 mL suspensão oral','500 mg',false],
    ['Marca 500 mg/5 mL suspensão oral','500 mg/mL',false],
    ['Marca creme 10 mg/g bisnaga 30 g','10 mg/g',true],
    ['Marca 5 mg e 10 mg 20 comprimidos','5 mg',false]
  ];
  for (const [name, query, expected] of cases) assert.equal(matchesRequest({name},query),expected, name + ' / ' + query);
  assert.equal(matchesRequest({name:'Marca 10 mg',details:{activeNumberIngredient:2}},'10 mg'),false);
  const suspension = {name:'Marca 500 mg/5 mL suspensão oral', details:{dosageList:['500 mg']}};
  assert.equal(matchesRequest(suspension,'500 mg'),false);
  assert.ok(matchesRequest(suspension,'500 mg/5 mL'));
});

test('a trailing “com 10” describes a count only when the listing documents ten pieces', () => {
  for (const query of ['Allegra 120 mg com 10','Dorflex com 36','Imosec 2 mg com 12']) {
    const [terms,number] = query.split(' com ');
    const count = Number(number);
    assert.deepEqual(unitPackRequest(query),{terms,count});
    for (const form of ['cápsulas','comprimidos']) {
      const pack = {name:terms+' '+count+' '+form};
      assert.ok(matchesRequest(pack,query.slice(query.indexOf(' ')+1)),query);
      assert.equal(matchesRequest({...pack,itemName:terms+' '+(count+1)+' '+form},query.slice(query.indexOf(' ')+1)),false);
    }
    assert.equal(matchesRequest({name:terms+' '+count+' mL'},query.slice(query.indexOf(' ')+1)),false);
  }
  for (const query of ['Marca com 10 mg','Marca com 2,5 mg/mL','Marca com 10 mL','Marca com 100 unidades/mL',
    'Marca com 10 + 5 mg','Marca com 10 mg e 2 comprimidos']) assert.equal(unitPackRequest(query),null,query);
});

test('brand with a bare pack count retains its trade name when the retailer lists the manufacturer', async () => {
  const row = {sku:'local',gtin,sellerId:'1',brand:'Fabricante',name:'Marca 36 comprimidos'};
  const other = {...row,sku:'other',name:'Marca 12 comprimidos'};
  const source = {search:async()=>[row,other],product:async()=>[row]};
  const lookup = query => brandPacks(query,{
    resolve:async()=>({kind:'brand',name:'Marca'}),
    compare:async()=>({products:[]}),
  });
  const adapter = withBrandPacks(source,lookup);
  const selection = await retailerComparison({retailer:'partner',query:'Marca com 36',includeGenerics:false},adapter,{});
  assert.equal(selection.status,'matches');
  assert.deepEqual(selection.products.map(p=>[p.sku,p.requestedTradeName,p.brand]),[['local','Marca','Fabricante']]);
});
