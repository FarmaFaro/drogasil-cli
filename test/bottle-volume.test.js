import test from 'node:test';
import assert from 'node:assert/strict';
import { compareRetailPrices, samePack } from '../src/api/retail-prices.js';
import { bottleVolumeConflict, matchesLabeledDropRequest, matchesRequest } from '../src/api/presentation-label.js';

const gtin = '4006381333931';
const title = 'Exemplo 140 mg/mL gotas 15 mL';
const pack = {gtin, name:title, sku:'pkg', priceScope:'anonymous_online', currentPrice:40};
const conflicting = {...pack, facts:{Quantidade:['1,5ml']}, currentPrice:30};

test('a bottle with conflicting volumes is excluded from direct drops and exact-pack shopping', () => {
  assert.deepEqual(bottleVolumeConflict(conflicting), {labelMl:[15], quantityMl:[1.5]});
  assert.equal(samePack(pack, conflicting), false);
  assert.equal(samePack(conflicting, pack), false);
  assert.equal(matchesLabeledDropRequest(conflicting, title), false);
  assert.equal(matchesRequest({...pack, details:{quantidade:'1,5 mL'}}, title), false);
  for (const name of ['Exemplo 10 mg/5 mL gotas 15 mL','Exemplo 10 mg por 5 mL gotas 15,0 mL']) {
    assert.equal(bottleVolumeConflict({name, facts:{Quantidade:['15 mL']}}), null);
  }
  for (const name of ['Exemplo 10 mg/5 mL','Exemplo 10 mg gotas 2 × 15 mL']) {
    assert.equal(bottleVolumeConflict({name, facts:{Quantidade:['30 mL']}}), null);
  }
  assert.equal(bottleVolumeConflict({...pack, facts:{Quantidade:['1 unidade']}}), null);
  assert.ok(samePack(pack, {...pack, facts:{Quantidade:['15,0 mL']}}));
});

test('price comparisons explain a conflicting bottle once, while ranking verified packs and skipping its checkout', async t => {
  t.mock.method(globalThis,'fetch',async () => Response.json({results:[{hits:[]}]}));
  const partner = (name, rows) => ({name, byGtin:async () => rows, local:assert.fail});
  const problem = partner('A',[conflicting,{...conflicting, sellerId:'other'}]);
  const result = await compareRetailPrices(gtin,{includeDrogasil:false, retailers:[problem,partner('B',[pack])]});
  assert.deepEqual(result.onlineOffers.map(row => row.currentPrice),[40]);
  assert.deepEqual(result.issues.map(({retailer,status,labelMl,quantityMl}) => ({retailer,status,labelMl,quantityMl})),
    [{retailer:'A',status:'conflicting_bottle_volume',labelMl:[15],quantityMl:[1.5]}]);
  assert.deepEqual(result.checkedRetailers.map(row => row.status),['presentation_unconfirmed','online_only']);
  const local = await compareRetailPrices(gtin,{zipcode:'01001000',includeDrogasil:false,retailers:[problem]});
  assert.equal(local.status,'presentation_unconfirmed');
  assert.deepEqual(local.verifiedOffers,[]);
  assert.deepEqual(local.onlineOffers,[]);
});
