import test from 'node:test';
import assert from 'node:assert/strict';
import {routeNodes,routeSignature,insertionIndex,itineraryPlan,plannedStops,ferryRouteLegs,routeChoiceRequests,pruneFerries,pruneRouteChoices} from '../../src/RoadtripPlanner/wwwroot/planner.mjs';
const trip=()=>({startDate:'2027-06-01',startLocation:{name:'Home'},endLocation:{name:'Finish'},stops:[{id:'a',nights:1},{id:'b',nights:5,isTentative:true},{id:'c',nights:2}]});
test('tentative places stay in display order but are absent from routing and nights',()=>{
 const t=trip();assert.deepEqual(routeNodes(t).map(p=>p.key),['start','a','c','end']);assert.equal(routeNodes(t,true).length,5);
 assert.deepEqual(plannedStops(t).map(p=>p.id),['a','c']);assert.equal(itineraryPlan(t).arrivals.b,undefined);assert.equal(itineraryPlan(t).finish.getDate(),4);
 const key=routeSignature(t);t.stops[1].latitude=30;assert.equal(routeSignature(t),key);t.stops[1].isTentative=false;assert.notEqual(routeSignature(t),key);
});
test('insertions use the real stop index after skipping tentative suggestions',()=>{
 const t=trip();assert.equal(insertionIndex(t,1),2);assert.equal(insertionIndex(t,2),3);
});
test('dormant ferry and route choices survive a tentative toggle without being requested',()=>{
 const t=trip();t.ferries=[{fromKey:'a',toKey:'b',bookingReference:'keep'}];t.legRoutes=[{fromKey:'b',toKey:'c',preferences:{alternative:1}}];
 assert.equal(pruneFerries(t),0);assert.equal(pruneRouteChoices(t),0);assert.deepEqual(ferryRouteLegs(t),[]);assert.deepEqual(routeChoiceRequests(t),[]);
 t.stops[1].isTentative=false;assert.equal(ferryRouteLegs(t)[0].index,1);assert.equal(routeChoiceRequests(t)[0].index,2);
});
test('active connections can span suggestions; activating that suggestion splits the leg',()=>{
 const t=trip();t.ferries=[{fromKey:'a',toKey:'c'}];assert.equal(pruneFerries(t),0);assert.equal(ferryRouteLegs(t)[0].index,1);
 t.stops[1].isTentative=false;assert.equal(pruneFerries(t),1);
 const empty={stops:[{id:'x',isTentative:true}]};assert.equal(routeNodes(empty).length,0);assert.equal(routeNodes(empty,true).length,1);
});
