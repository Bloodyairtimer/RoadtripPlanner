import test from 'node:test';
import assert from 'node:assert/strict';
import {ferryForLeg,ferryRouteLegs,routeSignature,pruneFerries,itineraryPlan,pointAlongLeg} from '../../src/RoadtripPlanner/wwwroot/planner.mjs';
const trip = () => ({startDate:'2027-06-01',startLocation:{name:'Home'},stops:[{id:'kiel',name:'Kiel',nights:0},{id:'oslo',name:'Oslo',nights:0}],endLocation:{name:'Home'},ferries:[{fromKey:'kiel',toKey:'oslo',departure:'2027-06-01T14:00:00Z',arrival:'2027-06-02T10:00:00Z',checkInMinutes:60,bookingReference:'123'}]});
test('ferry connects stable port IDs and invalidates route only for routing fields',() => {
  const t=trip(); assert.equal(ferryForLeg(t,1).bookingReference,'123'); assert.equal(ferryForLeg(t,0),undefined);
  assert.deepEqual(ferryRouteLegs(t).map(f => f.index),[1]);
  const before=routeSignature(t); t.ferries[0].bookingReference='ABC'; assert.equal(routeSignature(t),before);
  t.ferries[0].checkInMinutes=90; assert.notEqual(routeSignature(t),before);
});
test('inserting or reordering ports removes disconnected ferries without moving them to another leg',() => {
  const t=trip(); t.stops.splice(1,0,{id:'x'}); assert.equal(pruneFerries(t),1); assert.deepEqual(t.ferries,[]);
  const other=trip(); other.stops.reverse(); assert.equal(pruneFerries(other),1);
  const retained=trip(); retained.stops.push({id:'extra'}); assert.equal(pruneFerries(retained),0);
});
test('overnight ferry advances stop dates and counts the night on board',() => {
  const plan=itineraryPlan(trip());
  assert.equal(plan.arrivals.oslo.getDate(),2); assert.equal(plan.finish.getDate(),2); assert.equal(plan.overnight,1); assert.deepEqual(plan.warnings,[]);
});
test('ferry dates work without trip start and do not demand a campsite',() => {
  const t=trip(); delete t.startDate; const plan=itineraryPlan(t);
  assert.equal(plan.arrivals.oslo.getDate(),2); assert.equal(t.stops[1].nights,0);
});
test('driving and nights before a fixed ferry can warn of missed check-in',() => {
  const t=trip(); t.stops[0].nights=2;
  const plan=itineraryPlan(t,{legs:[{durationHours:2},{mode:'ferry',durationHours:20},{durationHours:1}]});
  assert.match(plan.warnings.join(' '),/too little time/);
});
test('ferry arrival after trip end warns, and unscheduled ferry stays undated',() => {
  const t=trip(); t.endDate='2027-06-01'; assert.match(itineraryPlan(t).warnings.join(' '),/end date/);
  t.ferries[0].departure=null; t.ferries[0].arrival=null; assert.equal(itineraryPlan(t).overnight,0);
});
test('midpoint search is unavailable on a ferry',() => {
  assert.throws(() => pointAlongLeg({mode:'ferry',distanceKm:500,coordinates:[[54,10],[60,11]]},50),RangeError);
});
