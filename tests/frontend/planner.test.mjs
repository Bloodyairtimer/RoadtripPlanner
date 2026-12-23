import {test} from 'node:test';
import assert from 'node:assert/strict';
import {routeNodes,routeSignature,insertionIndex,formatDriving,campsiteSources,campsiteType,matchesCampsite} from '../../src/RoadtripPlanner/wwwroot/planner.mjs';
const home = {name:'Home',latitude:52.3,longitude:5.6};
const finish = {name:'Finish',latitude:51,longitude:4};
const stops = [{id:'a',name:'Milan',latitude:45.4,longitude:9.1,nights:2},{id:'b',name:'Nice',latitude:43.7,longitude:7.2,nights:3}];
test('start and finish surround highlights in their planned order', () => {
  assert.deepEqual(routeNodes({startLocation:home,endLocation:finish,stops}).map(n => n.name),['Home','Milan','Nice','Finish']);
});
test('round trips retain both home endpoints when highlights are reordered', () => {
  assert.deepEqual(routeNodes({startLocation:home,endLocation:home,stops:[...stops].reverse()}).map(n => n.key),['start','b','a','end']);
});
test('insert before first highlight, between highlights, and before finish', () => {
  const trip = {startLocation:home,endLocation:finish,stops};
  assert.deepEqual([0,1,2].map(i => insertionIndex(trip,i)),[0,1,2]);
});
test('a direct start-to-finish route accepts the first intermediate stop', () => {
  assert.equal(insertionIndex({startLocation:home,endLocation:finish,stops:[]},0),0);
});
test('older trips without endpoint fields preserve their stops', () => {
  assert.deepEqual(routeNodes({stops}).map(n => n.name),['Milan','Nice']);
  assert.equal(insertionIndex({stops},0),1);
});
test('coordinates and order invalidate routing; notes and nights do not', () => {
  const trip = {startLocation:home,endLocation:finish,stops};
  const original = routeSignature(trip);
  assert.equal(routeSignature({...trip,notes:'New',stops:stops.map(s => ({...s,nights:5,notes:'Ideas'}))}),original);
  assert.notEqual(routeSignature({...trip,stops:[...stops].reverse()}),original);
  assert.notEqual(routeSignature({...trip,endLocation:home}),original);
});
test('invalid insertion positions cannot move a stop outside the itinerary', () => {
  for (const i of [-1,2,1.2,NaN]) assert.throws(() => insertionIndex({stops},i),RangeError);
});
test('driving duration rounds minutes before formatting', () => {
  assert.equal(formatDriving(1.999),'2h');
  assert.equal(formatDriving(.5),'30 min');
  assert.equal(formatDriving(5.25),'5h 15m');
});

test('source links support Park4Night, merged sources and older OSM saves', () => {
  assert.equal(campsiteSources({id:'way/123'})[0].url,'https://www.openstreetmap.org/way/123');
  const camp = {id:'park4night/55',source:'Park4Night',otherSources:[{name:'OpenStreetMap',url:'https://www.openstreetmap.org/way/123'}]};
  assert.deepEqual(campsiteSources(camp).map(s => s.name),['Park4Night','OpenStreetMap']);
  assert.equal(campsiteSources(camp)[0].url,'https://park4night.com/en/place/55');
  assert.deepEqual(campsiteSources({...camp,sourceUrl:'javascript:alert(1)',otherSources:[]}),[]);
  assert.deepEqual(campsiteSources({id:'park4night/55',source:'OpenStreetMap'}),[]);
});
test('default camping filter does not disguise parking or nature spots as a camping', () => {
  const camp = {id:'park4night/55',name:'Sun camp',source:'Park4Night',type:'camp_site'};
  assert.equal(matchesCampsite(camp),true);
  assert.equal(matchesCampsite({...camp,type:'overnight_parking'}),false);
  assert.equal(matchesCampsite({...camp,type:'nature_spot'},'other'),true);
  assert.equal(matchesCampsite(camp,'all','OpenStreetMap'),false);
  assert.equal(matchesCampsite({...camp,otherSources:[{name:'OpenStreetMap',url:'https://www.openstreetmap.org/way/1'}]},'all','OpenStreetMap'),true);
  assert.equal(campsiteType({...camp,category:'Farm stay'}),'Farm stay');
});

test('camper dimensions and speed invalidate routing without modifying stop order', () => {
  const trip = {startLocation:home,endLocation:finish,stops,camper:{lengthM:7.48,widthM:2.3,heightM:2.98,weightKg:3500,maxSpeedKmh:120}};
  assert.notEqual(routeSignature(trip),routeSignature({...trip,camper:{...trip.camper,maxSpeedKmh:100}}));
  assert.notEqual(routeSignature(trip),routeSignature({...trip,camper:{...trip.camper,heightM:3.1}}));
  assert.notEqual(routeSignature(trip),routeSignature({...trip,camper:null}));
  assert.equal(routeSignature(trip),routeSignature({...trip,notes:'Coffee stop'}));
});

test('camping filters match accents and verified former names',()=>{
  const camp={name:'Falkensteiner Camping Wörthersee',type:'camp_site',aliases:['Campingplatz Klagenfurt am Wörthersee','Falkensteiner Camping Woerthersee']};
  assert.equal(matchesCampsite(camp,'all','all','worthersee'),true);
  assert.equal(matchesCampsite(camp,'all','all','Klagenfurt'),true);
  assert.equal(matchesCampsite(camp,'all','all','Woerthersee'),true);
  assert.equal(matchesCampsite(camp,'all','all','Zadar'),false);
  assert.equal(matchesCampsite({...camp,type:'overnight_parking'},'all','all','worthersee'),false);
});
