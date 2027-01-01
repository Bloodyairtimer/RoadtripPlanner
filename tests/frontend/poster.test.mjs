import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildTripPoster,wrapPosterText,posterFormats} from '../../src/RoadtripPlanner/wwwroot/poster.mjs';
const home={name:'Ermelo',latitude:52.3,longitude:5.6};
const trip={id:'trip',name:'Zomer tussen de bergen',startDate:'2027-07-10',endDate:'2027-07-30',startLocation:home,endLocation:home,stops:[
  {id:'a',name:'Camping Steinplatte',latitude:47.59,longitude:12.57,nights:4},
  {id:'b',name:'Camping Mayrhofen',latitude:47.16,longitude:11.86,nights:5},
  {id:'idea',name:'Unchosen',latitude:47,longitude:11,nights:20,isTentative:true}
]};
const route={legs:[
  {distanceKm:894,durationHours:10,coordinates:[[52.3,5.6],[50,8],[47.59,12.57]]},
  {distanceKm:128,durationHours:2,coordinates:[[47.59,12.57],[47.16,11.86]]},
  {distanceKm:1001,durationHours:11,coordinates:[[47.16,11.86],[50,9],[52.3,5.6]]}
]};
test('poster includes the return road leg, callouts, nights and current route distances',()=>{
  const model=buildTripPoster(trip,route);
  assert.equal(model.pages.length,1);assert.equal(model.roadKm,2023);assert.equal(model.locationCount,3);
  const svg=model.pages[0].svg;
  for(const name of ['Camping Steinplatte','Camping Mayrhofen','Ermelo'])assert.ok(svg.includes(name));
  assert.ok(svg.includes('894 km'));assert.ok(svg.includes('128 km'));assert.ok(svg.includes('1.001 km'));
  assert.ok(svg.includes('S/F'));assert.ok(svg.includes('9 nachten op avontuur'));assert.ok(!svg.includes('Unchosen'));
  assert.equal((svg.match(/data-poster-leg=/g)||[]).length,3);
  assert.ok(svg.includes('https://www.openstreetmap.org/copyright'));
});
test('all supported paper layouts keep every callout inside its poster without overlap',()=>{
  for(const format of Object.keys(posterFormats)) {
    const model=buildTripPoster(trip,route,{format});
    for(const page of model.pages)for(const card of page.cards) {
      assert.ok(card.x>=0 && card.y>0);assert.ok(card.y+card.height<model.format.height-75);
      for(const other of page.cards)if(card!==other && card.side===other.side)assert.ok(card.y+card.height<=other.y || other.y+other.height<=card.y);
    }
  }
});
test('long location lists paginate without dropping names or outgoing distances',()=>{
  const many={...trip,stops:Array.from({length:60},(_,i)=>({id:String(i),name:`Camping ${i} `+'A very long location name '.repeat(5),latitude:44+i*.1,longitude:7+i*.1,nights:1}))};
  const model=buildTripPoster(many,null,{title:'A long title '.repeat(10),subtitle:'Anticipation '.repeat(10),format:'a4-portrait'});
  assert.ok(model.pages.length>1);assert.equal(model.pages.flatMap(p=>p.cards).length,61);
  assert.equal(new Set(model.pages.flatMap(p=>p.cards.flatMap(c=>c.visits.map(v=>v.key)))).size,62);
  for(const page of model.pages)for(const c of page.cards)assert.ok(c.y+c.height<model.format.height-75);
});
test('missing or stale routes never advertise straight line distances as driving kilometres',()=>{
  for(const road of [null,{legs:route.legs.slice(1)}]) {
    const model=buildTripPoster(trip,road);assert.equal(model.roadKm,null);assert.equal(model.missingDistances,3);
    assert.ok(model.pages[0].svg.includes('afstand volgt'));assert.ok(!model.pages[0].svg.includes('894 km'));
  }
});
test('ferry crossings keep their mode and do not invent sailing kilometres',()=>{
  const boatTrip={name:'Kiel naar Oslo',stops:[{id:'k',name:'Kiel',latitude:54.3,longitude:10.1,nights:0},{id:'o',name:'Oslo',latitude:59.9,longitude:10.7,nights:2}],ferries:[{fromKey:'k',toKey:'o',departure:'2027-07-10T14:00:00+02:00',arrival:'2027-07-11T10:00:00+02:00',checkInMinutes:60}]};
  const model=buildTripPoster(boatTrip,{legs:[{mode:'ferry',distanceKm:0,durationHours:20,coordinates:[[54.3,10.1],[59.9,10.7]]}]});
  assert.equal(model.missingDistances,0);assert.equal(model.legs[0].label,'Boot · 20h');
  assert.ok(model.pages[0].svg.includes('3 nachten op avontuur'));assert.equal(model.roadKm,0);
});
test('unlocated and tentative ideas stay out; text is escaped and geographic wrap is bounded',()=>{
  assert.equal(buildTripPoster({name:'Ideas',stops:[{id:'x',isTentative:true,latitude:null,longitude:null}]}).pages.length,0);
  const model=buildTripPoster({name:'<script>alert(1)</script>',stops:[{id:'x',name:'A & B <img onerror=alert(1)>',latitude:60,longitude:179.8},{id:'y',name:'Across',latitude:60,longitude:-179.8}]},null,{format:'bad',background:false});
  assert.equal(model.formatKey,'a3-landscape');assert.ok(model.pages[0].svg.includes('&lt;script&gt;'));assert.ok(!model.pages[0].svg.includes('<script>'));
  assert.ok(!model.pages[0].svg.includes('class="poster-tile"'));assert.ok(model.pages[0].cards.every(c=>c.anchor.every(Number.isFinite)));
  assert.deepEqual(wrapPosterText('ABCDEFGHIJKLMNOP',5),['ABCDE','FGHIJ','KLMNO','P']);
});
test('nearby numbered pins separate while retaining connectors to their true location',()=>{
  const close={name:'One valley',stops:Array.from({length:6},(_,i)=>({id:String(i),name:`Place ${i}`,latitude:47+i*.00001,longitude:11+i*.00001}))};
  const model=buildTripPoster(close,null,{background:false});
  for(const page of model.pages)for(const a of page.pins)for(const b of page.pins)if(a!==b)assert.ok(Math.hypot(a.position[0]-b.position[0],a.position[1]-b.position[1])>=33.9);
});
