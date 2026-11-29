// Route endpoints are separate from itinerary stops, so reordering never moves home.
export function routeNodes(trip) {
  if (!trip) return [];
  const nodes = [];
  if (trip.startLocation) nodes.push({...trip.startLocation, key:'start', kind:'start', stopIndex:-1});
  for (const [i, stop] of trip.stops.entries()) nodes.push({...stop, key:stop.id, kind:'stop', stopIndex:i});
  if (trip.endLocation) nodes.push({...trip.endLocation, key:'end', kind:'end', stopIndex:trip.stops.length});
  return nodes;
}
export function routeSignature(trip) {
  return JSON.stringify({points:routeNodes(trip).map(p => [p.latitude,p.longitude]),camper:trip?.camper ?? null});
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
    && camp.name.toLowerCase().includes(query.trim().toLowerCase());
}

export function defaultCamperProfile() {
  return {lengthM:7.48,widthM:2.30,heightM:2.98,weightKg:3500,maxSpeedKmh:120};
}

// Locate a fraction of a leg along its full road geometry, never between cities directly.
// Provider kilometres are mapped proportionally onto the geometry's cumulative length.
export function pointAlongLeg(leg, amount, unit = 'percent') {
  if (!leg || !Number.isFinite(leg.distanceKm) || leg.distanceKm <= 0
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
