// Route endpoints are separate from itinerary stops, so reordering never moves home.
export function routeNodes(trip, includeTentative = false) {
  if (!trip) return [];
  const nodes = [];
  if (trip.startLocation) nodes.push({...trip.startLocation, key:'start', kind:'start', stopIndex:-1});
  for (const [i, stop] of trip.stops.entries())
    if (includeTentative || !stop.isTentative) nodes.push({...stop, key:stop.id, kind:'stop', stopIndex:i});
  if (trip.endLocation) nodes.push({...trip.endLocation, key:'end', kind:'end', stopIndex:trip.stops.length});
  return nodes;
}
export function routeSignature(trip) {
  return JSON.stringify({points:routeNodes(trip).map(p => [p.latitude,p.longitude]),camper:trip?.camper ?? null,ferries:ferryRouteLegs(trip),choices:routeChoiceRequests(trip)});
}
export function insertionIndex(trip, legIndex) {
  const nodes = routeNodes(trip);
  if (!Number.isInteger(legIndex) || legIndex < 0 || legIndex >= nodes.length-1) throw new RangeError('Choose an existing route leg.');
  return Math.min(trip.stops.length, Math.max(0, nodes[legIndex+1].stopIndex));
}
export function formatDriving(hours) {
  const minutes = Math.round(hours * 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes/60)}h ${minutes%60 ? `${minutes%60}m` : ''}`.trim();
}

export function campsiteSources(camp) {
  const source = camp.source ?? 'OpenStreetMap';
  const fallback = source === 'Park4Night' && /^park4night\/[1-9]\d*$/.test(camp.id)
    ? `https://park4night.com/en/place/${camp.id.split('/')[1]}`
    : source === 'OpenStreetMap' && /^(node|way|relation)\/[1-9]\d*$/.test(camp.id)
      ? `https://www.openstreetmap.org/${camp.id}` : null;
  const links = [{name:source,url:camp.sourceUrl ?? fallback},...(camp.otherSources ?? [])];
  const seen = new Set();
  return links.filter(link => {
    if (!['Park4Night','OpenStreetMap'].includes(link.name)) return false;
    try {
      const url = new URL(link.url);
      if (!['https:','http:'].includes(url.protocol) || seen.has(url.href)) return false;
      seen.add(url.href);return true;
    } catch { return false; }
  });
}
export function campsiteType(camp) {
  return camp.category ?? ({camp_site:'Camping',caravan_site:'Camper / caravan site',overnight_parking:'Parking day/night',nature_spot:'Surrounded by nature'}[camp.type] ?? 'Place to stay');
}
export function matchesCampsite(camp,type = 'all',source = 'all',query = '') {
  const typeMatches = type === 'all' ? ['camp_site','caravan_site'].includes(camp.type)
    : type === 'any' ? true : type === 'other' ? ['overnight_parking','nature_spot'].includes(camp.type) : camp.type === type;
  return typeMatches && (source === 'all' || (camp.source ?? 'OpenStreetMap') === source || campsiteSources(camp).some(s => s.name === source))
    && [camp.name,...(camp.aliases ?? [])].some(name=>campNameKey(name).includes(campNameKey(query)));
}

export function defaultCamperProfile() {
  return {lengthM:7.48,widthM:2.30,heightM:2.98,weightKg:3500,maxSpeedKmh:120};
}

// Locate a fraction of a leg along its full road geometry, never between cities directly.
// Provider kilometres are mapped proportionally onto the geometry's cumulative length.
export function pointAlongLeg(leg, amount, unit = 'percent') {
  if (!leg || leg.mode === 'ferry' || !Number.isFinite(leg.distanceKm) || leg.distanceKm <= 0
      || !Array.isArray(leg.coordinates) || leg.coordinates.length < 2
      || leg.coordinates.some(p => !Array.isArray(p) || p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || Math.abs(p[0]) > 90 || Math.abs(p[1]) > 180))
    throw new RangeError('Update the driving route first to choose a point along this leg.');
  if (!['percent','km'].includes(unit)) throw new RangeError('Choose kilometres or a percentage.');
  const fraction = unit === 'percent' ? amount / 100 : amount / leg.distanceKm;
  if (!Number.isFinite(amount) || !Number.isFinite(fraction) || fraction <= 0 || fraction >= 1)
    throw new RangeError(unit === 'percent' ? 'Enter a percentage greater than 0 and less than 100.' : `Enter a distance greater than 0 and less than ${leg.distanceKm} km.`);
  const radians = degrees => degrees * Math.PI / 180;
  const deltaLongitude = (a,b) => ((b-a+540)%360)-180;
  const segments = leg.coordinates.slice(1).map((b,i) => {
    const a = leg.coordinates[i], dlat = radians(b[0]-a[0]), dlon = radians(deltaLongitude(a[1],b[1]));
    const h = Math.sin(dlat/2)**2 + Math.cos(radians(a[0]))*Math.cos(radians(b[0]))*Math.sin(dlon/2)**2;
    return 2 * 6371.0088 * Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));
  });
  const total = segments.reduce((sum,d) => sum+d,0);
  if (total <= 0) throw new RangeError('This leg has no usable road geometry. Choose another leg.');
  let remaining = total * fraction;
  for (const [i,length] of segments.entries()) {
    if (length === 0) continue;
    if (remaining <= length || i === segments.length-1) {
      const a = leg.coordinates[i], b = leg.coordinates[i+1], t = Math.min(1,remaining/length);
      const longitude = a[1] + deltaLongitude(a[1],b[1])*t;
      return {latitude:a[0]+(b[0]-a[0])*t,longitude:((longitude+540)%360)-180,distanceKm:leg.distanceKm*fraction,percentage:fraction*100};
    }
    remaining -= length;
  }
  throw new RangeError('Could not locate this point on the driving route.');
}

export function ferryForLeg(trip, index) {
  const nodes = routeNodes(trip);
  return (trip?.ferries ?? []).find(f => f.fromKey === nodes[index]?.key && f.toKey === nodes[index+1]?.key);
}
export function ferryRouteLegs(trip) {
  return routeNodes(trip).slice(1).flatMap((_,index) => {
    const ferry = ferryForLeg(trip,index);
    return ferry ? [{index,departure:ferry.departure,arrival:ferry.arrival,checkInMinutes:ferry.checkInMinutes}] : [];
  });
}
export function pruneFerries(trip) {
  const pairs = connectionPairs(trip);
  const before = trip.ferries ?? [];
  trip.ferries = before.filter(f => pairs.has(`${f.fromKey}/${f.toKey}`));
  return before.length - trip.ferries.length;
}
// Tentative dates follow overnight stays, but a scheduled boat anchors the next arrival.
// Time comparisons are instants; display and calendar days use the user's device timezone.
export function itineraryPlan(trip, route = null) {
  const nodes = routeNodes(trip), arrivals = {}, warnings = [];
  let cursor = trip?.startDate ? new Date(`${trip.startDate}T00:00:00`) : null;
  let overnight = 0;
  for (let i=0; i<nodes.length; i++) {
    if (i > 0) {
      const ferry = ferryForLeg(trip,i-1), leg = route?.legs[i-1];
      if (ferry?.departure && ferry?.arrival) {
        const deadline = new Date(new Date(ferry.departure).getTime() - ferry.checkInMinutes*60000);
        if (cursor && cursor > deadline) warnings.push(`Check your ferry to ${nodes[i].name}: planned travel and nights leave too little time for check-in.`);
        const departure = new Date(ferry.departure), arrival = new Date(ferry.arrival);
        const dayNumber = d => Date.UTC(d.getFullYear(),d.getMonth(),d.getDate());
        overnight += Math.max(0,Math.round((dayNumber(arrival)-dayNumber(departure))/86400000));
        cursor = cursor && cursor > arrival ? cursor : arrival;
      } else if (leg && cursor) cursor = new Date(cursor.getTime()+leg.durationHours*3600000);
    }
    if (cursor) arrivals[nodes[i].key] = new Date(cursor);
    if (nodes[i].kind === 'stop' && cursor) cursor.setDate(cursor.getDate()+Number(nodes[i].nights || 0));
  }
  if (trip?.endDate && cursor && cursor > new Date(`${trip.endDate}T23:59:59`)) warnings.push('Your planned journey finishes after the trip end date.');
  return {arrivals,finish:cursor,overnight,warnings};
}

export function routeChoiceForLeg(trip,index) {
  const nodes=routeNodes(trip);
  return (trip?.legRoutes ?? []).find(c => c.fromKey===nodes[index]?.key && c.toKey===nodes[index+1]?.key);
}
export function routeChoiceRequests(trip) {
  return routeNodes(trip).slice(1).flatMap((_,index) => {
    const choice=routeChoiceForLeg(trip,index);
    return choice ? [{index,preferences:choice.preferences}] : [];
  });
}
export function pruneRouteChoices(trip) {
  const pairs=connectionPairs(trip);
  const before=trip.legRoutes ?? [];
  trip.legRoutes=before.filter(c => pairs.has(`${c.fromKey}/${c.toKey}`) && !(trip.ferries ?? []).some(f => f.fromKey===c.fromKey && f.toKey===c.toKey));
  return before.length-trip.legRoutes.length;
}
export function routeEvidence(route) {
  const sections=route?.sections;
  return {known:Array.isArray(sections),countries:[...new Set((sections ?? []).map(s => s.countryCode).filter(Boolean))],
    vignettes:[...new Set((sections ?? []).filter(s => s.type==='TOLL_VIGNETTE').map(s => s.countryCode).filter(Boolean))],
    toll:(sections ?? []).some(s => s.type==='TOLL' || s.type==='TOLL_ROAD'),
    emission:(sections ?? []).some(s => s.type==='LOW_EMISSION_ZONE'),
    ferry:(sections ?? []).some(s => s.type==='FERRY')};
}

// Keep connections between original neighbours dormant when a suggestion is skipped.
function connectionPairs(trip) {
  return new Set([false,true].flatMap(includeTentative => {
    const nodes=routeNodes(trip,includeTentative);
    return nodes.slice(1).map((n,i)=>`${nodes[i].key}/${n.key}`);
  }));
}
export function plannedStops(trip) { return (trip?.stops ?? []).filter(s => !s.isTentative); }

export function campNameKey(value) {return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replaceAll('ß','ss').trim();}

export const conceptImportExample = JSON.stringify({concepts:[{name:'Campingnaam, plaats, land',website:'https://example.com',notes:'Korte toelichting'}]},null,2);
export const conceptImportPrompt = 'Geef de onderstaande locaties als uitsluitend geldige JSON voor Roam (geen Markdown): '+conceptImportExample+'. Maximaal 50 concepten. name is verplicht. website en notes zijn optioneel. Voeg alleen betrouwbare latitude en longitude als decimale getallen toe; laat beide weg als ze onbekend zijn. Verzin geen coördinaten of websites. Voeg geen trip-ID, route, isTentative of andere velden toe.';
export function parseConceptImport(text) {
  if(typeof text!=='string' || text.length>200000) throw new RangeError('Gebruik maximaal 200.000 tekens.');
  const clean=text.replace(/^\uFEFF/,'').trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i,'$1').trim();
  let records;
  if(clean.startsWith('{') || clean.startsWith('[')) {
    let data;try {data=JSON.parse(clean);} catch {throw new RangeError('Ongeldige JSON. Controleer komma’s, haakjes en dubbele aanhalingstekens.');}
    records=Array.isArray(data) ? data : data?.concepts;
    if(!Array.isArray(records)) throw new RangeError('Gebruik {"concepts":[...]} of een JSON-lijst.');
  } else records=clean.split(/\r?\n/).map(name=>name.trim()).filter(Boolean).map(name=>({name}));
  if(records.length<1 || records.length>50) throw new RangeError('Voeg 1–50 concepten per keer toe.');
  return records.map((row,index)=>{
    const fail=message=>{throw new RangeError(`Regel ${index+1}: ${message}`);};
    if(!row || typeof row!=='object' || Array.isArray(row) || typeof row.name!=='string' || !row.name.trim() || row.name.trim().length>200) fail('name moet 1–200 tekens bevatten.');
    const hasLat=row.latitude!==undefined && row.latitude!==null, hasLon=row.longitude!==undefined && row.longitude!==null;
    if(hasLat!==hasLon || hasLat && (!Number.isFinite(row.latitude) || !Number.isFinite(row.longitude) || Math.abs(row.latitude)>90 || Math.abs(row.longitude)>180)) fail('geef beide coördinaten als geldige getallen, of laat ze allebei weg.');
    if(row.notes!==undefined && row.notes!==null && (typeof row.notes!=='string' || row.notes.length>5000)) fail('notes mag maximaal 5.000 tekens bevatten.');
    const website=row.website ?? null;
    if(website!==null && (typeof website!=='string' || website.length>2000)) fail('website is een optionele http(s)-URL van maximaal 2.000 tekens.');
    if(website?.trim()) {try {if(!['http:','https:'].includes(new URL(website.trim()).protocol)) fail('gebruik een http(s)-website.');} catch {fail('gebruik een geldige http(s)-website.');}}
    return {name:row.name.trim(),latitude:hasLat ? row.latitude : null,longitude:hasLon ? row.longitude : null,website:website?.trim() || null,notes:row.notes ?? ''};
  });
}
export function prepareConceptStops(concepts,existing,makeId) {
  const key=s=>`${campNameKey(s.name).replace(/\s+/g,' ')}|${s.latitude.toFixed(5)}|${s.longitude.toFixed(5)}`;
  const seen=new Set(existing.map(key));const stops=[];let duplicates=0;
  for(const entry of concepts) {
    const item=parseConceptImport(JSON.stringify([entry]))[0];
    if(item.latitude===null) throw new RangeError(`Kies eerst een locatie voor ${item.name}.`);
    if(seen.has(key(item))) {duplicates++;continue;}seen.add(key(item));
    stops.push({id:makeId(),...item,nights:0,isTentative:true,campsite:null});
  }
  if(existing.length+stops.length>100) throw new RangeError(`Deze trip heeft ruimte voor ${100-existing.length} extra plaatsen. Selecteer minder concepten.`);
  return {stops,duplicates};
}
