import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseConceptImport,prepareConceptStops,routeSignature,routeNodes,conceptImportExample} from '../../src/RoadtripPlanner/wwwroot/planner.mjs';
const location={name:'Annecy',latitude:45.9,longitude:6.13,website:'https://example.com',notes:'Lake'};
test('AI JSON, fenced JSON, arrays and plain names share one normalized format',()=>{
  const expected=[location];
  for(const text of [JSON.stringify({concepts:expected}),JSON.stringify(expected),'```json\n'+JSON.stringify(expected)+'\n```'])assert.deepEqual(parseConceptImport(text),expected);
  assert.deepEqual(parseConceptImport('\uFEFF Annecy\n\n Nice '),['Annecy','Nice'].map(name=>({name,latitude:null,longitude:null,website:null,notes:''})));
  assert.equal(parseConceptImport(conceptImportExample)[0].latitude,null);
});
test('invalid imports fail before any stops can be added',()=>{
  const invalid=['','{bad}',JSON.stringify({stops:[]}),JSON.stringify(Array(51).fill(location)),JSON.stringify([{name:' '}]),JSON.stringify([{...location,latitude:'45.9'}]),JSON.stringify([{...location,longitude:null}]),JSON.stringify([{...location,latitude:91}]),JSON.stringify([{...location,longitude:181}]),JSON.stringify([{...location,website:'javascript:alert(1)'}]),JSON.stringify([{...location,website:'ftp://example.com'}]),JSON.stringify([{...location,notes:'x'.repeat(5001)}])];
  for(const text of invalid)assert.throws(()=>parseConceptImport(text),RangeError);
});
test('imports create fresh tentative stops, retain websites and leave routing unchanged',()=>{
  const trip={stops:[],startLocation:{name:'Home',latitude:52,longitude:5},endLocation:{name:'Finish',latitude:48,longitude:4}};
  const before=routeSignature(trip);
  const {stops}=prepareConceptStops([{...location,id:'untrusted',isTentative:false,nights:10,campsite:{name:'fake'}}],[],()=> 'fresh');
  assert.deepEqual(stops,[{...location,id:'fresh',nights:0,isTentative:true,campsite:null}]);
  assert.equal(routeSignature({...trip,stops}),before);
});
test('deduplication keeps input order and respects trip capacity after duplicates',()=>{
  const existing=[location], next={...location,name:'Nice',latitude:43.7};
  const result=prepareConceptStops([{...location,name:'Ánnecy'},next,next],existing,()=> 'new');
  assert.equal(result.duplicates,2);assert.deepEqual(result.stops.map(s=>s.name),['Nice']);assert.equal(existing.length,1);
  assert.throws(()=>prepareConceptStops([next],Array(100).fill(location),()=> 'new'),/ruimte/);
  assert.equal(prepareConceptStops([location],Array(100).fill(location),()=> 'new').stops.length,0);
  assert.equal(prepareConceptStops([{name:'Missing'}],[],()=> 'new').stops[0].latitude,null);
});

test('unresolved concepts persist as ideas without phantom map nodes or lost connections',()=>{
  const {stops,duplicates}=prepareConceptStops([{name:'Unknown'},{name:'Unknown'}],[],()=> 'pending');
  assert.equal(stops.length,1);assert.equal(duplicates,1);assert.equal(stops[0].latitude,null);assert.equal(stops[0].longitude,null);
  const trip={startLocation:{name:'Home',latitude:52,longitude:5},endLocation:{name:'End',latitude:48,longitude:4},stops};
  assert.deepEqual(routeNodes(trip,true).map(n=>n.key),['start','end']);
  assert.equal(prepareConceptStops([{name:'Unknown'}],stops,()=> 'other').stops.length,0);
});
