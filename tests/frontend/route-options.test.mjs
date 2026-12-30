import test from 'node:test';
import assert from 'node:assert/strict';
import {routeChoiceForLeg,routeChoiceRequests,pruneRouteChoices,routeSignature,routeEvidence} from '../../src/RoadtripPlanner/wwwroot/planner.mjs';
const trip=()=>({stops:[{id:'a',latitude:52,longitude:5},{id:'b',latitude:48,longitude:8}],legRoutes:[{fromKey:'a',toKey:'b',preferences:{optimization:'shortest',avoidTolls:true,alternative:1}}]});
test('choice belongs to ordered port IDs, affects signature and never follows a positional leg index',()=>{
 const t=trip(), signature=routeSignature(t);assert.equal(routeChoiceForLeg(t,0).preferences.alternative,1);assert.equal(routeChoiceRequests(t)[0].index,0);
 t.legRoutes[0].preferences.alternative=2;assert.notEqual(routeSignature(t),signature);
 t.stops.reverse();assert.equal(pruneRouteChoices(t),1);assert.deepEqual(t.legRoutes,[]);
});
test('ferry conversion and intermediate insertion remove driving choices',()=>{
 const t=trip();t.ferries=[{fromKey:'a',toKey:'b'}];assert.equal(pruneRouteChoices(t),1);
 const other=trip();other.stops.splice(1,0,{id:'x'});assert.equal(pruneRouteChoices(other),1);
});
test('vignette and toll evidence never inferred from country presence or missing data',()=>{
 assert.equal(routeEvidence({}).known,false);const e=routeEvidence({sections:[{type:'COUNTRY',countryCode:'AUT'},{type:'COUNTRY',countryCode:'AUT'},{type:'COUNTRY',countryCode:'DEU'},{type:'TOLL_VIGNETTE',countryCode:'AUT'},{type:'TOLL'},{type:'LOW_EMISSION_ZONE'}]});
 assert.deepEqual(e.countries,['AUT','DEU']);assert.deepEqual(e.vignettes,['AUT']);assert.equal(e.toll,true);assert.equal(e.emission,true);
 assert.deepEqual(routeEvidence({sections:[{type:'COUNTRY',countryCode:'CHE'}]}).vignettes,[]);
});
