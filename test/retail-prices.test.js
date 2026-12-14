import test from 'node:test';
import assert from 'node:assert/strict';
import { samePack, compareRetailPrices } from 'drogasil-cli';

test('exact-pack quotes require a valid shared barcode and consistent presentation evidence', () => {
  const item = name => ({gtin:'7899547543766',name});
  const tablet = item('Exemplo 750 mg 20 comprimidos');
  assert.ok(samePack(tablet,item('Exemplo Genérico 750mg 20 comprimidos revestidos')));
  for (const name of ['Exemplo 750mg 30 comprimidos','Exemplo 500mg 20 comprimidos',
    'Exemplo XR 750mg 20 comprimidos','Exemplo 750mg 20 cápsulas','Exemplo sublingual 750mg 20 comprimidos',
    'Exemplo com 20 comprimidos','Exemplo 750mg 2 x 20 comprimidos']) assert.equal(samePack(tablet,item(name)),false,name);
  assert.equal(samePack(tablet,{...tablet,gtin:'7899547543767'}),false);
  assert.equal(samePack(item('Exemplo 2mg/ml gotas 20ml'),item('Exemplo 2mg/5ml gotas 20ml')),false);
});

test('a GTIN resolves independently when the Drogasil catalog fails and skips retailers outside the area', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('unavailable', { status: 503 }));
  const row = { gtin: '7899547543766', name: 'Exemplo 750 mg 20 comprimidos', sku: '10' };
  const result = await compareRetailPrices(row.gtin, {
    zipcode: '01001000', includeGenerics: true, retailers: [
      { name: 'Outside', serves: async () => false, byGtin: () => assert.fail('outside the area') },
      { name: 'Available', byGtin: async () => [row], local: async () => ({
        ...row, retailer: 'Available', currentPrice: 7, methods: [
          { channel:'pickup-in-point', service:'Retirada', feeBRL:0, pickupPointId:'1_7', branch:'Centro', address:{city:'São Paulo'} },
          { channel:'delivery', service:'Entrega', feeBRL:8, address:{postalCode:'redacted-delivery-address'} },
        ], priceScope: 'verified_for_cep'
      }) }
    ]
  });
  const [offer] = result.verifiedOffers;
  assert.equal(offer.fulfillmentOptions[0].pickupPointId, '1_7');
  assert.equal(offer.fulfillmentOptions[0].feeBRL, 0);
  assert.equal(offer.fulfillmentOptions[1].address, undefined);
  assert.equal(result.reference.retailer, 'Available');
  assert.deepEqual(result.verifiedOffers.map(offer => offer.sku), ['10']);
  assert.deepEqual(result.checkedRetailers.map(chain => chain.status), ['source_failed','outside_local_directory','verified']);
  assert.equal(result.issues[0].status, 'generic_reference_unavailable');
});


test('a promotional extra in the storefront title cannot inherit exact-pack coverage from the base item', () => {
  const reference={gtin:'7899547543766',name:'Exemplo 2mg 30 comprimidos'};
  const bundle={...reference,itemName:reference.name,name:reference.name+' + 1 Porta-Comprimidos'};
  assert.equal(samePack(reference,bundle),false);
  assert.equal(samePack(bundle,reference),false);
});

test('Drogasil can establish identity without collecting a Drogasil offer', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(String(url));
    assert.match(String(url), /queries/);
    return Response.json({results:[{hits:[{sku:'88',eanCode:'7899547543766',name:'Exemplo 750 mg 20 comprimidos'}]}]});
  });
  const result = await compareRetailPrices('7899547543766', { zipcode:'01001000', includeDrogasil:false, retailers:[
    {name:'Partner', byGtin:async () => []},
  ]});
  assert.equal(calls.length,1);
  assert.deepEqual(result.checkedRetailers,[{retailer:'Partner',status:'no_exact_match'}]);
  assert.deepEqual(result.onlineOffers,[]);
});

test('shared coordinates rank only prices verified for that origin', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({results:[{hits:[]}]}));
  const coordinates = {latitude:0, longitude:-44};
  const row = {gtin:'7899547543766', sku:'2', name:'Exemplo 750 mg 20 comprimidos',
    priceScope:'anonymous_online', currentPrice:15};
  function provider(name, scope, price) {
    return {name, serves:async origin => { assert.deepEqual(origin, coordinates); return true; },
      byGtin:async () => [{...row, retailer:name}], local:async (offer, origin) => {
        assert.deepEqual(origin, coordinates);
        return {...offer, currentPrice:price, priceScope:scope};
      }};
  }
  const result = await compareRetailPrices(row.gtin, {coordinates, includeDrogasil:false,
    retailers:[provider('A','verified_for_coordinates',7), provider('B','verified_for_coordinates',5),
      provider('C','verified_for_cep',1)]});
  assert.deepEqual(result.verifiedOffers.map(offer => offer.retailer), ['B','A']);
  assert.deepEqual(result.onlineOffers.map(offer => [offer.currentPrice, offer.priceScope]), [[15,'anonymous_online']]);
  assert.equal(result.issues[0].status, 'location_scope_mismatch');
  for (const invalid of [{zipcode:'01001000',coordinates}, {coordinates:{}}, {coordinates:{latitude:3}},
    {coordinates:{latitude:-91,longitude:0}}]) {
    await assert.rejects(compareRetailPrices(row.gtin,{...invalid,retailers:[]}));
  }
});

test('price-only comparisons rank exact online packs without calling a local service', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({results:[{hits:[]}]}));
  const gtin = '7899547543766';
  const name = 'Exemplo 750 mg 20 comprimidos';
  const localCalls = [];
  function provider(retailer, currentPrice) {
    return {name:retailer, serves:() => localCalls.push('directory'), local:() => localCalls.push('checkout'),
      byGtin:async () => [
        {retailer, gtin, name, sku:'2', priceScope:'anonymous_online', currentPrice},
        {retailer, gtin, name:'Exemplo 750 mg 10 comprimidos', sku:'3', currentPrice:1},
      ]};
  }
  const result = await compareRetailPrices(gtin, {includeDrogasil:false, referenceProduct:{gtin,name,retailer:'B',sku:'2'},
    retailers:[provider('B',14), provider('C',null), provider('A',8)]});
  assert.deepEqual(localCalls,[]);
  assert.deepEqual(result.verifiedOffers,[]);
  assert.deepEqual(result.onlineOffers.map(o => [o.retailer,o.currentPrice,o.fulfillment]),[
    ['A',8,[]], ['B',14,[]], ['C',null,[]],
  ]);
  assert.ok(result.checkedRetailers.every(r => r.status === 'online_only'));
});

const code = '4006381333931';
const pack = (retailer, count) => ({retailer, gtin:code, sku:String(count), name:'Exemplo 2 mg '+count+' comprimidos',
  priceScope:'anonymous_online', currentPrice:count});

test('a barcode shared by disagreeing catalogs cannot select a pack by retailer order', async t => {
  t.mock.method(globalThis,'fetch',async () => Response.json({results:[{hits:[]}]}));
  let quotes = 0;
  const providers = [pack('A',20),pack('B',30)].map(row=>({name:row.retailer,byGtin:async()=>[row],
    local:async()=>{quotes++;return row;}}));
  for (const retailers of [providers,[...providers].reverse()]) {
    const result = await compareRetailPrices(code,{zipcode:'01001000',includeDrogasil:false,retailers});
    assert.equal(result.status,'presentation_unconfirmed');
    assert.deepEqual(result.candidates.map(row=>row.name).sort(),providers.map((_,i)=>pack('',i ? 30 : 20).name));
    assert.deepEqual(result.onlineOffers,[]);
    assert.deepEqual(result.verifiedOffers,[]);
  }
  assert.equal(quotes,0);
});

test('an explicitly selected pack survives a contradictory Drogasil reference and quotes only agreeing retailers', async t => {
  const owner = pack('Owner',20), wrong = pack('Other',30);
  const requests=[];
  t.mock.method(globalThis,'fetch',async url=>{
    requests.push(String(url));
    return Response.json({results:[{hits:[{sku:'8',eanCode:code,name:wrong.name}]}]});
  });
  const quotes=[];
  const retailers=[owner,wrong].map(row=>({name:row.retailer, byGtin:async()=>[row],
    local:async()=>{quotes.push(row.retailer);return {...row,priceScope:'verified_for_cep'};}}));
  const result=await compareRetailPrices(code,{zipcode:'01001000',retailers,referenceProduct:owner,includeGenerics:true});
  assert.equal(result.reference.name,owner.name);
  assert.deepEqual(quotes,['Owner']);
  assert.deepEqual(result.verifiedOffers.map(row=>row.retailer),['Owner']);
  assert.deepEqual(result.genericOptions,[]);
  assert.deepEqual(result.checkedRetailers.map(r=>r.status),['presentation_unconfirmed','verified','presentation_unconfirmed']);
  assert.equal(requests.length,1);
});

test('documented ingredients can contradict an otherwise identical barcode and tablet count', () => {
  const first = {...pack('A',20),details:{activeIngredients:[{description:'Ingrediente A'}]}};
  const second = {...pack('B',20),facts:{'Princípio Ativo':['Ingrediente B']}};
  assert.equal(samePack(first,second),false);
  assert.ok(samePack(first,{...second,facts:{'Princípio Ativo':['ingrediente a']}}));
});
