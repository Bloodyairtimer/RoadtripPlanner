import {routeNodes, routeSignature, insertionIndex, formatDriving, campsiteSources, campsiteType, matchesCampsite, defaultCamperProfile, pointAlongLeg, ferryForLeg, ferryRouteLegs, pruneFerries, itineraryPlan, routeChoiceForLeg, routeChoiceRequests, pruneRouteChoices, routeEvidence, plannedStops, conceptImportExample, conceptImportPrompt, parseConceptImport, prepareConceptStops} from './planner.mjs?v=__ROAM_ASSET_VERSION__';
import {buildTripPoster} from './poster.mjs?v=__ROAM_ASSET_VERSION__';
const $ = id => document.getElementById(id);
const state = { trips: [], trip: null, selected: null, selectedLeg: null, dirty: false, busy: false, camps: [], campStop: null, route: null, routeKey: null, routing: false, routeError: null, campWarnings: [], campError: null, campLoading: false, placeTarget: null, insertLeg: null, insertUnit: 'percent', mapInsert: null };
let csrfToken, ferryIndex, choiceIndex, choiceRequest = 0, choiceController, choiceResults = [], choicePreferences, travelCatalog, manualCountry = '';
let map, stopLayer, campLayer, lineLayer, toastTimer, dragId, placeRequest = 0, campRequest = 0, routeTimer, routeRequest = 0, routeController, queuedRouteKey;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone = value => structuredClone(value);
const uid = () => globalThis.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.floor(Math.random()*16); return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
const safeUrl = value => { try { const u = new URL(value); return ['https:', 'http:'].includes(u.protocol) ? u.href : null; } catch { return null; } };
const dateAt = (date, days) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d; };
const dateLabel = date => new Intl.DateTimeFormat(undefined, {day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(date);
const pointKey = () => routeSignature(state.trip);
const validRoute = () => state.route && state.routeKey === pointKey() ? state.route : null;

async function api(path, options = {}) {
  // Reauthentication in another tab rotates the session and its antiforgery identity.
  // Fetch a current token before writes so the original tab can save its unsaved edits.
  if (options.method && options.method !== 'GET') {
    const check = await fetch('/api/auth/session',{cache:'no-store'});
    if (!check.ok) throw new Error('Could not verify your session. Try again shortly.');
    const session = await check.json();
    if (!session.authenticated) {
      $('session-expired').hidden = false;
      throw new Error('Your session expired. Sign in again to continue. Your unsaved edits remain in this tab.');
    }
    csrfToken = session.csrfToken;
  }
  const response = await fetch(path, { ...options, headers: { ...(options.body ? {'Content-Type':'application/json'} : {}), ...(options.method && options.method !== 'GET' ? {'X-CSRF-TOKEN':csrfToken ?? ''} : {}), ...options.headers } });
  if (response.status === 401) {
    $('session-expired').hidden = false;
    notify('Your session expired. Sign in again to continue. Unsaved changes remain in this tab.',true);
    throw new Error('Your session expired. Sign in again and reload this page.');
  }
  if (!response.ok) {
    let detail = response.status === 429 ? 'Too many searches. Please wait a minute and try again.' : `Request failed (${response.status}).`;
    try { const body = await response.json(); detail = body.detail || body.title || detail; } catch { /* Empty error response. */ }
    const error = new Error(detail); error.status = response.status; throw error;
  }
  $('session-expired').hidden = true;
  return response.status === 204 ? null : response.json();
}
function notify(message, error = false) {
  clearTimeout(toastTimer); $('toast').textContent = message; $('toast').classList.toggle('error', error); $('toast').hidden = false;
  toastTimer = setTimeout(() => $('toast').hidden = true, error ? 10000 : 4500);
}
function dirty() { if (state.trip && pruneRouteChoices(state.trip)) notify('Route choices were reset because the connected places changed.',true); if (state.trip && pruneFerries(state.trip)) notify('A ferry was removed because its ports are no longer consecutive. Add it again between the intended ports.',true); state.dirty = true; renderSave(); renderSummary(); scheduleRoute(); }
function renderSave() {
  $('save-state').textContent = state.busy ? 'Saving…' : state.dirty ? 'Unsaved changes' : 'All changes saved';
  $('save-state').classList.toggle('dirty', state.dirty);
  $('save-trip').disabled = !state.dirty || state.busy;
  for (const id of ['trip-settings','new-trip','first-trip','sign-out']) $(id).disabled = state.busy;
  $('trip-list').querySelectorAll('[data-delete-trip]').forEach(button => button.disabled = state.busy);
}
function canLeave() { return !state.dirty || confirm('You have unsaved changes. Discard them?'); }
async function busy(action) {
  if (state.busy) return;
  state.busy = true; renderSave();
  // Avoid editing while a server response could replace the current trip.
  $('workspace').inert = true; $('trip-form').inert = true; $('trip-list').inert = true;
  try { await action(); } catch (error) { notify(error.message, true); }
  finally { state.busy = false; $('workspace').inert = false; $('trip-form').inert = false; $('trip-list').inert = false; renderSave(); }
}
function renderSidebar() {
  $('trip-count').textContent = state.trips.length;
  $('trip-list').innerHTML = state.trips.map(t => `<div class="trip-row"><button class="trip-link ${t.id === state.trip?.id ? 'active' : ''}" data-trip="${t.id}" ${t.id === state.trip?.id ? 'aria-current="page"' : ''}><span class="trip-icon">⌁</span><span class="trip-copy"><strong>${esc(t.name)}</strong><small>${plannedStops(t).length} stops${t.stops.some(s=>s.isTentative) ? ` · ${t.stops.filter(s=>s.isTentative).length} tentative` : ''} · ${plannedStops(t).reduce((n,s) => n + s.nights, 0) + itineraryPlan(t).overnight} nights</small></span></button><button class="trip-delete" data-delete-trip="${t.id}" aria-label="Verwijder trip ${esc(t.name)}" title="Trip verwijderen" ${state.busy ? 'disabled' : ''}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg></button></div>`).join('');
  $('trip-list').querySelectorAll('[data-trip]').forEach(button => button.addEventListener('click', () => selectTrip(button.dataset.trip)));
  $('trip-list').querySelectorAll('[data-delete-trip]').forEach(button => button.addEventListener('click', () => deleteTrip(button.dataset.deleteTrip)));
}
function setTrip(trip) {
  clearTimeout(routeTimer); routeController?.abort(); queuedRouteKey = null; state.routing = false; state.routeError = null; state.mapInsert = null; state.selectedLeg = null;
  state.trip = trip ? {startLocation:null,endLocation:null,ferries:[],legRoutes:[],...clone(trip)} : null; state.dirty = false; state.route = null; state.routeKey = null; state.camps = []; state.selected = trip?.stops[0]?.id ?? null;
  render(); renderMap(true); scheduleRoute();
  try { if (trip) localStorage.setItem('roam-trip', trip.id); else localStorage.removeItem('roam-trip'); } catch { /* Browser storage is optional. */ }
}
async function selectTrip(id) {
  if (state.busy || state.trip?.id === id || !canLeave()) return;
  await busy(async () => setTrip(await api(`/api/trips/${id}`)));
}
function render() {
  const trip = state.trip;
  $('welcome').hidden = !!trip; $('workspace').hidden = !trip; $('header-actions').hidden = !trip;
  $('trip-title').textContent = trip?.name ?? 'Your next adventure';
  if (trip) { $('trip-notes').value = trip.notes; renderEndpoints(); renderStops(); renderSummary(); }
  renderSidebar(); renderSave();
  if (map) requestAnimationFrame(() => map.invalidateSize());
}
function renderEndpoints() {
  $('start-label').textContent = state.trip.startLocation?.name ?? 'Choose your starting point';
  $('end-label').textContent = state.trip.endLocation?.name ?? 'Choose your finish';
  for (const kind of ['start','end']) { const url=safeUrl(state.trip[kind+'Location']?.website); $(kind+'-website').hidden=!url; $(kind+'-website').href=url ?? '#'; }
  $('return-home').disabled = !state.trip.startLocation;
  $('clear-endpoints').disabled = !state.trip.startLocation && !state.trip.endLocation;
}
function renderSummary() {
  if (!state.trip) return;
  const t = state.trip, plan = itineraryPlan(t,validRoute()), nights = plannedStops(t).reduce((n,s) => n + Number(s.nights || 0), 0), count = routeNodes(t).length, route = validRoute();
  $('summary-stops').textContent = plannedStops(t).length;
  $('summary-stops-label').textContent = t.stops.some(s=>s.isTentative) ? `on route · ${t.stops.filter(s=>s.isTentative).length} tentative` : 'places to explore'; $('summary-nights').textContent = nights + plan.overnight;
  $('summary-date').textContent = t.startDate ? dateLabel(dateAt(t.startDate, 0)) : 'Start date to be decided';
  $('summary-end').textContent = t.endDate ? `Until ${dateLabel(dateAt(t.endDate, 0))}` : t.startDate ? `Estimated finish ${new Intl.DateTimeFormat(undefined,{dateStyle:'medium'}).format(plan.finish)}` : "Go whenever you're ready";
  $('calculate-route').disabled = count < 2 || state.routing;
  $('calculate-route').textContent = state.routing ? 'Routing…' : 'Update route';
  $('summary-distance').textContent = route ? `${Math.round(route.distanceKm).toLocaleString()} km` : state.routing ? 'Calculating…' : count < 2 ? 'Your route awaits' : state.routeError ? 'Route unavailable' : 'Ready to route';
  $('summary-duration').textContent = route ? `${formatDriving(route.durationHours)} driving${ferryRouteLegs(t).length ? ` · ${formatDriving(route.ferryHours ?? 0)} sailing · ${formatDriving(route.checkInHours ?? 0)} check-in${route.unscheduledFerries ? ' · ferry times missing' : ''}` : ` · ${route.legs.length} legs`}` : count < 2 ? 'Set start, finish or highlights' : state.routeError ? 'Tap Update route to retry' : 'Road distances between every stop';
  $('route-note').textContent = route ? `${route.legs.every(l => l.mode === 'ferry') ? 'Ferry itinerary.' : t.camper ? `TomTom camper route · speed ceiling ${t.camper.maxSpeedKmh} km/h. Dimensions and weight applied where restriction data is available.` : 'OSRM standard car route · camper dimensions and speed ceiling are not applied.'} Route preferences apply per driving leg; estimates exclude breaks and live traffic. Check current road signs and restrictions.${ferryRouteLegs(t).length ? ` Ferry lines are indicative; sailing distance is excluded from kilometres. Travel time incl. check-in: ${formatDriving(route.durationHours+(route.ferryHours ?? 0)+(route.checkInHours ?? 0))}${route.unscheduledFerries ? ' (incomplete: add ferry times)' : ''}. Stop dates include scheduled nights on board. Check your booking for port and check-in details.` : ''}` : state.routeError ?? 'Routes update automatically as you add or move places. Dotted lines are only a preview, not driving distances.';
  $('ferry-warnings').textContent = plan.warnings.join(' ');
  $('ferry-warnings').hidden = !plan.warnings.length;
  renderTravelInfo();
}
function legLabel(index, leg) {
  const ferry = ferryForLeg(state.trip,index);
  if (ferry) return `⛴ Ferry · ${ferry.departure && ferry.arrival ? formatDriving((new Date(ferry.arrival)-new Date(ferry.departure))/3600000) : 'Add times'}`;
  return leg ? `${Math.round(leg.distanceKm).toLocaleString()} km · ${formatDriving(leg.durationHours)}` : state.routing ? 'Calculating road distance…' : 'Road distance pending';
}
function legMarkup(index) {
  const nodes = routeNodes(state.trip), route = validRoute(), leg = route?.legs[index];
  return `<div class="drive-leg ${leg?.durationHours > 4 ? 'long-drive' : ''} ${state.selectedLeg === index ? 'selected-leg' : ''}" data-leg-index="${index}"><div class="leg-line"><span>⌁</span><button class="leg-focus" data-focus-leg="${index}" aria-pressed="${state.selectedLeg === index}" aria-label="Show ${esc(nodes[index].name)} to ${esc(nodes[index+1].name)} on map" ${!leg ? 'disabled' : ''}><strong class="leg-distance">${esc(legLabel(index,leg))}</strong><small>${esc(nodes[index].name)} → ${esc(nodes[index+1].name)}</small></button><button data-ferry-leg="${index}" class="leg-mode" aria-label="Travel mode from ${esc(nodes[index].name)} to ${esc(nodes[index+1].name)}">${ferryForLeg(state.trip,index) ? '⛴ Ferry' : 'Driving ▾'}</button><button data-route-choices="${index}" class="leg-mode" ${ferryForLeg(state.trip,index) ? 'hidden' : ''}>${routeChoiceForLeg(state.trip,index) ? 'Route chosen ▾' : 'Routes ▾'}</button><button ${ferryForLeg(state.trip,index) ? 'disabled' : ''} data-insert-leg="${index}" class="leg-insert" title="Add a stop between ${esc(nodes[index].name)} and ${esc(nodes[index+1].name)}">+ Add a stop</button></div></div>`;
}
function renderLegs() {
  $('stop-list').querySelectorAll('[data-leg-index]').forEach(row => {
    const index = Number(row.dataset.legIndex), leg = validRoute()?.legs[index];
    row.classList.toggle('selected-leg', state.selectedLeg === index);
    row.querySelector('[data-focus-leg]').setAttribute('aria-pressed', String(state.selectedLeg === index));
    row.querySelector('[data-focus-leg]').disabled = !leg;
    row.classList.toggle('long-drive', !!leg && leg.durationHours > 4);
    row.querySelector('.leg-distance').textContent = legLabel(index,leg);
  });
}
function renderStopDates() {
  const plan = itineraryPlan(state.trip,validRoute());
  for (const stop of state.trip.stops) {
    const date = plan.arrivals[stop.id];
    const row = [...$('stop-list').querySelectorAll('[data-stop]')].find(card => card.dataset.stop === stop.id);
    if (row) row.querySelector('.stop-date').textContent = stop.isTentative ? hasCoordinates(stop) ? 'Tentative · Not on route' : 'Voorlopig · Locatie nog bepalen' : `${date ? new Intl.DateTimeFormat(undefined,{dateStyle:'medium'}).format(date) : 'Date to be decided'} · ${stop.nights === 0 ? 'Day visit' : `${stop.nights} night${stop.nights === 1 ? '' : 's'}`}`;
  }
}
function focusLeg(index) {
  const leg = validRoute()?.legs[index];
  if (!leg || !map) return;
  state.selectedLeg = index;
  // Keep the complete journey in view while highlighting one leg.
  renderLegs(); renderMap(true);
  $('map').scrollIntoView({behavior:'smooth',block:'nearest'});
}
function clearLegSelection() {
  state.selectedLeg = null;
  renderLegs(); renderMap();
}
function renderStops() {
  const plan = itineraryPlan(state.trip,validRoute());
  const nodes = routeNodes(state.trip);
  let html = state.trip.startLocation ? `<div class="route-endpoint"><span class="endpoint-dot start-dot"></span><div><small>DEPARTURE</small><strong>${esc(state.trip.startLocation.name)}</strong></div></div>` : '';
  html += state.trip.stops.map((s,i) => {
    const arrival = plan.arrivals[s.id];
    const nodeIndex = nodes.findIndex(n => n.key === s.id);
    return (nodeIndex > 0 ? legMarkup(nodeIndex-1) : '') + `<article class="stop-card ${s.isTentative ? 'tentative-stop' : ''} ${s.id === state.selected ? 'selected' : ''}" data-stop="${s.id}"><span class="stop-number">${s.isTentative ? '?' : plannedStops(state.trip).findIndex(p=>p.id===s.id)+1}</span><div class="stop-top"><div><h3 tabindex="0" data-focus-stop="${s.id}">${esc(s.name)}</h3><div class="stop-date">${s.isTentative ? hasCoordinates(s) ? 'Tentative · Not on route' : 'Voorlopig · Locatie nog bepalen' : `${arrival ? esc(new Intl.DateTimeFormat(undefined,{dateStyle:'medium'}).format(arrival)) : 'Date to be decided'} · ${s.nights === 0 ? 'Day visit' : `${s.nights} night${s.nights === 1 ? '' : 's'}`}`}</div></div><div class="reorder"><span class="drag-handle" draggable="true" aria-hidden="true" title="Drag to reorder">⠿</span><button data-action="edit" aria-label="Change ${esc(s.name)} location" title="Change location">✎</button><button data-action="up" aria-label="Move ${esc(s.name)} earlier" ${i === 0 ? 'disabled' : ''}>↑</button><button data-action="down" aria-label="Move ${esc(s.name)} later" ${i === state.trip.stops.length-1 ? 'disabled' : ''}>↓</button><button data-action="remove" aria-label="Remove ${esc(s.name)}">×</button></div></div><div class="stop-website">${safeUrl(s.website) ? `<a href="${esc(safeUrl(s.website))}" target="_blank" rel="noopener noreferrer">Website ↗</a>` : ''}<button class="text-button" data-action="website">${s.website ? 'Website wijzigen' : '+ Website'}</button></div><div class="stop-status"><button class="tentative-toggle" data-action="tentative" aria-pressed="${!!s.isTentative}" aria-label="${!hasCoordinates(s) ? `Locatie bepalen voor ${esc(s.name)}` : `${s.isTentative ? 'Include' : 'Make'} ${esc(s.name)} ${s.isTentative ? 'in route' : 'tentative'}`}">${!hasCoordinates(s) ? '⌕ Locatie bepalen' : s.isTentative ? '+ Include in route' : '◇ Make tentative'}</button></div><div class="stop-fields"><label class="nights-control" style="margin:0">☾ <input type="number" min="0" max="365" value="${s.nights}" data-field="nights" aria-label="Nights in ${esc(s.name)}"> nights</label><button class="camp-button" data-action="camp">♧ ${s.campsite ? 'Change campsite' : 'Find campsites'}</button></div>${s.campsite ? `<div class="selected-camp"><div><strong>♧ ${esc(s.campsite.name)}</strong><small>${s.campsite.distanceKm} km from stop · ${esc(campsiteType(s.campsite))}</small></div><button data-action="clear-camp" aria-label="Remove campsite">×</button></div>` : ''}<textarea class="stop-notes" rows="1" maxlength="5000" data-field="notes" aria-label="Notes for ${esc(s.name)}" placeholder="A little note for this stop…">${esc(s.notes)}</textarea></article>`;
  }).join('');
  if (state.trip.endLocation) {
    if (nodes.length > 1) html += legMarkup(nodes.length-2);
    html += `<div class="route-endpoint"><span class="endpoint-dot end-dot"></span><div><small>FINISH LINE</small><strong>${esc(state.trip.endLocation.name)}</strong></div></div>`;
  }
  if (!state.trip.stops.length) html += '<div class="empty-stops">Start with the highlights.<br>Add the places you want to see, then refine the journey with stops between them.</div>';
  $('stop-list').innerHTML = html;
  $('stop-list').querySelectorAll('[data-focus-leg]').forEach(b => b.addEventListener('click', () => focusLeg(Number(b.dataset.focusLeg))));
  $('stop-list').querySelectorAll('[data-route-choices]').forEach(b => b.addEventListener('click', () => openRouteChoices(Number(b.dataset.routeChoices))));
  $('stop-list').querySelectorAll('[data-ferry-leg]').forEach(b => b.addEventListener('click', () => openFerry(Number(b.dataset.ferryLeg))));
  $('stop-list').querySelectorAll('[data-insert-leg]').forEach(b => b.addEventListener('click', () => openInsert(Number(b.dataset.insertLeg))));
  $('stop-list').querySelectorAll('[data-stop]').forEach(card => {
    const id = card.dataset.stop;
    card.querySelector('[data-focus-stop]').addEventListener('click', () => focusStop(id));
    card.querySelector('[data-focus-stop]').addEventListener('keydown', e => { if (e.key === 'Enter') focusStop(id); });
    card.querySelectorAll('[data-action]').forEach(b => b.addEventListener('click', () => stopAction(id, b.dataset.action)));
    card.querySelector('[data-field="notes"]').addEventListener('input', e => { state.trip.stops.find(s => s.id === id).notes = e.target.value; dirty(); });
    card.querySelector('[data-field="nights"]').addEventListener('change', e => {
      if (!e.target.checkValidity() || !Number.isInteger(e.target.valueAsNumber)) { e.target.reportValidity(); e.target.value = state.trip.stops.find(s => s.id === id).nights; return; }
      state.trip.stops.find(s => s.id === id).nights = e.target.valueAsNumber; dirty(); renderStops();
    });
    card.querySelector('.drag-handle').addEventListener('dragstart', e => { dragId = id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); });
    card.querySelector('.drag-handle').addEventListener('dragend', () => { dragId = null; document.querySelectorAll('.drag-over').forEach(c => c.classList.remove('drag-over')); });
    card.addEventListener('dragover', e => { if (!dragId) return; e.preventDefault(); card.classList.add('drag-over'); });
    card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
    card.addEventListener('drop', e => { e.preventDefault(); if (!dragId || dragId === id) return; const from = state.trip.stops.findIndex(s => s.id === dragId), to = state.trip.stops.findIndex(s => s.id === id); const [stop] = state.trip.stops.splice(from,1); state.trip.stops.splice(to,0,stop); dragId = null; dirty(); renderStops(); renderMap(); });
  });
}
function focusStop(id) {
  state.selected = id; renderStops(); renderMap();
  const s = state.trip.stops.find(s => s.id === id);
  if (s && !hasCoordinates(s)) {openPlaceDialog(id);return;}
  if (map && s) map.setView([s.latitude,s.longitude], 10);
}
function stopAction(id, action) {
  const index = state.trip.stops.findIndex(s => s.id === id), stop = state.trip.stops[index];
  if (action === 'camp') { openCampsites(id); return; }
  if (action === 'edit') { openPlaceDialog(id); return; }
  if (action === 'website') { openPlaceDialog(id); $('place-website').focus(); return; }
  if (action === 'remove') { if (!confirm(`Remove ${stop.name} from this trip?`)) return; state.trip.stops.splice(index,1); if (state.selected === id) state.selected = state.trip.stops[0]?.id; }
  if (action === 'up' && index > 0) [state.trip.stops[index-1],state.trip.stops[index]] = [stop,state.trip.stops[index-1]];
  if (action === 'down' && index < state.trip.stops.length-1) [state.trip.stops[index+1],state.trip.stops[index]] = [stop,state.trip.stops[index+1]];
  if (action === 'clear-camp') stop.campsite = null;
  if (action === 'tentative' && !hasCoordinates(stop)) {openPlaceDialog(id);return;}
  if (action === 'tentative') { stop.isTentative = !stop.isTentative; state.camps = []; state.campStop = null; }
  dirty(); renderStops(); renderMap();
}
function openPlaceDialog(id = '', target = null) {
  if (state.mapInsert) { state.mapInsert = null; renderMap(); }
  state.placeTarget = target;
  $('place-dialog').dataset.editStop = id;
  $('place-dialog-title').textContent = target?.endpoint === 'start' ? 'Where does your trip start?' : target?.endpoint === 'end' ? 'Where does your trip finish?' : target?.insertIndex != null ? 'A place along the way' : id ? 'Choose a new location' : 'Where do you want to go?';
  $('place-results').innerHTML = '';
  const endpoint = target?.endpoint ? state.trip[`${target.endpoint}Location`] : null;
  $('place-query').value = id ? state.trip.stops.find(s => s.id === id).name : endpoint?.name ?? '';
  $('place-website').value=id ? state.trip.stops.find(s=>s.id===id).website ?? '' : endpoint?.website ?? '';
  $('place-website').setCustomValidity(''); $('place-website-save').hidden=!id && !endpoint;
  $('place-dialog').showModal(); $('place-query').focus();
}
function readPlaceWebsite() {
  const input=$('place-website'), value=input.value.trim();
  input.setCustomValidity(value && (!safeUrl(value) || value.length>2000) ? 'Gebruik een geldige http(s)-website van maximaal 2.000 tekens.' : '');
  if(!input.reportValidity()) return undefined;
  return value || null;
}
$('place-website').addEventListener('input',()=> $('place-website').setCustomValidity(''));
$('place-website-save').addEventListener('click',()=>{
  if(state.busy)return;
  const website=readPlaceWebsite();if(website===undefined) return;
  const id=$('place-dialog').dataset.editStop;
  if(id) state.trip.stops.find(s=>s.id===id).website=website;
  else if(state.placeTarget?.endpoint) state.trip[state.placeTarget.endpoint+'Location'].website=website;
  dirty();renderStops();renderEndpoints();$('place-dialog').close();
});
function removePlaceConnections(key) {
  const routeCount = state.trip.legRoutes.length;
  state.trip.legRoutes = state.trip.legRoutes.filter(c => c.fromKey !== key && c.toKey !== key);
  const before = state.trip.ferries.length;
  state.trip.ferries = state.trip.ferries.filter(f => f.fromKey !== key && f.toKey !== key);
  return before !== state.trip.ferries.length || routeCount !== state.trip.legRoutes.length;
}
function addPlace(place) {
  const editing = $('place-dialog').dataset.editStop, target = state.placeTarget;
  const website=$('place-dialog').open ? readPlaceWebsite() : safeUrl(place.website);
  if (website===undefined) return;
  const placeWebsite=website || safeUrl(place.website);
  const replacedKey = editing || target?.endpoint;
  const previousPort = routeNodes(state.trip,true).find(n => n.key === replacedKey);
  const removedConnection = previousPort && (previousPort.latitude !== place.latitude || previousPort.longitude !== place.longitude) ? removePlaceConnections(replacedKey) : false;
  if (target?.endpoint) {
    state.trip[`${target.endpoint}Location`] = {name:place.name,description:place.description ?? place.name,latitude:place.latitude,longitude:place.longitude,website:placeWebsite};
    renderEndpoints();
  } else {
    if (!editing && state.trip.stops.length >= 100) { notify('A trip can have up to 100 stops.', true); return; }
    const stop = {id:uid(),name:place.name,latitude:place.latitude,longitude:place.longitude,nights:target?.insertIndex != null ? 0 : 1,notes:'',campsite:null,website:placeWebsite};
    if (editing) {
      const index = state.trip.stops.findIndex(s => s.id === editing);
      if (index < 0) return;
      state.trip.stops[index] = {...state.trip.stops[index],name:place.name,latitude:place.latitude,longitude:place.longitude,campsite:null,website:placeWebsite};
      state.selected = editing;
    } else {
      state.trip.stops.splice(target?.insertIndex ?? state.trip.stops.length, 0, stop); state.selected = stop.id;
    }
  }
  state.camps = []; dirty(); renderStops(); renderMap(true);
  if ($('place-dialog').open) $('place-dialog').close();
  notify(`${place.name} ${editing ? 'updated' : 'added'}. ${removedConnection ? 'Location changed: route and ferry choices for this place were reset.' : 'Your road distances will update.'}`,removedConnection);
  return state.selected;
}
// Import the complete list. A missing map location never discards an idea.
let conceptTripId = null, conceptController = null;
const hasCoordinates = place => Number.isFinite(place?.latitude) && Number.isFinite(place?.longitude);
function conceptError(message='') { $('concept-error').textContent=message; $('concept-error').hidden=!message; }
function cancelConceptSearch() { conceptController?.abort(); }
function lockConceptImport(locked) {
  for(const id of ['concept-input','concept-file','concept-add']) $(id).disabled=locked;
  $('concept-cancel-search').hidden=!locked;
  $('concept-add').textContent=locked ? 'Locaties opzoeken…' : 'Importeer als voorlopig';
}
$('import-concepts').addEventListener('click',()=>{
  if(conceptTripId!==state.trip.id) {conceptTripId=state.trip.id;$('concept-input').value='';$('concept-file').value='';}
  $('concept-example').textContent=conceptImportExample;$('concept-prompt').value=conceptImportPrompt;
  conceptError();$('concept-status').textContent='Alle plaatsen worden toegevoegd. Maximaal 50 concepten per import; 100 plaatsen per trip.';
  lockConceptImport(false);$('concept-dialog').showModal();
});
$('concept-copy').addEventListener('click',async()=>{
  try {await navigator.clipboard.writeText(conceptImportPrompt);$('concept-status').textContent='AI-instructie gekopieerd. Voeg je wensen of locaties toe in je AI-gesprek.';}
  catch {$('concept-prompt').focus();$('concept-prompt').select();$('concept-status').textContent='De instructie is geselecteerd. Kopieer met Ctrl+C of Cmd+C.';}
});
$('concept-file').addEventListener('change',async e=>{
  const file=e.target.files[0], tripId=conceptTripId;if(!file)return;
  try {
    if(file.size>200000)throw new Error('Gebruik een bestand van maximaal 200 kB.');
    const text=await file.text();
    if($('concept-dialog').open && tripId===conceptTripId && !state.busy) {$('concept-input').value=text;conceptError();}
  } catch(error){conceptError(error.message);}
});
$('concept-input').addEventListener('input',()=>conceptError());
$('concept-cancel-search').addEventListener('click',cancelConceptSearch);
$('concept-dialog').addEventListener('close',cancelConceptSearch);
$('concept-add').addEventListener('click',async()=>{
  if(state.busy || conceptController || conceptTripId!==state.trip?.id)return;
  let items, skipped=0;
  try {
    items=parseConceptImport($('concept-input').value);
    // Check capacity before any requests, without mutating the trip.
    const prepared=prepareConceptStops(items,state.trip.stops,()=> '');
    items=prepared.stops;skipped=prepared.duplicates;
    if(!items.length)throw new Error('Deze concepten staan al in de trip. Er is niets toegevoegd.');
  } catch(error){conceptError(error.message);return;}
  const controller=new AbortController(), trip=state.trip;conceptController=controller;
  let imported=0, duplicates=0, unresolved=0, lookupFailed=false;
  conceptError();lockConceptImport(true);
  await busy(async()=>{
    try {
      let searched=0;
      for(const item of items) {
        if(item.latitude!==null)continue;
        if(controller.signal.aborted)break;
        if(searched) await new Promise((resolve,reject)=>{
          const stop=()=>{clearTimeout(timer);reject(new DOMException('Aborted','AbortError'));};
          const timer=setTimeout(()=>{controller.signal.removeEventListener('abort',stop);resolve();},3200);
          controller.signal.addEventListener('abort',stop,{once:true});
        });
        if(controller.signal.aborted)break;
        $('concept-status').textContent=`Locatie opzoeken: ${item.name}. Je kunt ook direct toevoegen zonder verder te zoeken.`;
        searched++;
        const results=await api(`/api/places?q=${encodeURIComponent(item.name)}`,{signal:controller.signal});
        if(controller.signal.aborted)break;
        // Ambiguous names remain ideas to refine later instead of silently picking a different place.
        if(results.length===1 && hasCoordinates(results[0])) {
          item.latitude=results[0].latitude;item.longitude=results[0].longitude;
          item.website ||= safeUrl(results[0].website);
        }
      }
    } catch(error) {if(error.name!=='AbortError')lookupFailed=true;}
    if(!$('concept-dialog').open || state.trip!==trip)return;
    const result=prepareConceptStops(items,trip.stops,uid);duplicates=result.duplicates+skipped;
    if(!result.stops.length){conceptError('Deze concepten staan al in de trip. Er is niets toegevoegd.');return;}
    imported=result.stops.length;unresolved=result.stops.filter(s=>!hasCoordinates(s)).length;
    trip.stops.push(...result.stops);state.selected=result.stops[0].id;
    dirty();renderStops();renderSidebar();renderMap(true);
    conceptTripId=null;$('concept-dialog').close();
  });
  conceptController=null;lockConceptImport(false);
  if(imported) {
    await saveTrip();
    const summary=`${imported} voorlopige plaatsen toegevoegd.${unresolved ? ` ${unresolved} met ‘Locatie nog bepalen’.` : ''}${duplicates ? ` ${duplicates} dubbele overgeslagen.` : ''}${lookupFailed ? ' Locatiezoeken was niet beschikbaar; alle ideeën zijn behouden.' : ''}`;
    if(!state.dirty)notify(summary);
  }
});
const localInputTime = value => {
  if (!value) return '';
  const d = new Date(value), pad = n => String(n).padStart(2,'0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
function openFerry(index) {
  ferryIndex = index;
  const nodes = routeNodes(state.trip), ferry = ferryForLeg(state.trip,index);
  $('ferry-description').textContent = `${nodes[index].name} → ${nodes[index+1].name}`;
  $('ferry-mode').value = ferry ? 'ferry' : 'driving';
  $('ferry-departure').value = localInputTime(ferry?.departure);
  $('ferry-arrival').value = localInputTime(ferry?.arrival);
  $('ferry-checkin').value = ferry?.checkInMinutes ?? 60;
  $('ferry-booking').value = ferry?.bookingReference ?? '';
  $('ferry-timezone').textContent = `Times use your device timezone: ${Intl.DateTimeFormat().resolvedOptions().timeZone}. Convert port times if different.`;
  $('ferry-error').textContent = '';
  updateFerryFields(); $('ferry-dialog').showModal();
}
function updateFerryFields() {
  const enabled = $('ferry-mode').value === 'ferry';
  $('ferry-fields').hidden = !enabled;
  $('ferry-fields').disabled = !enabled;
}
$('ferry-mode').addEventListener('change',updateFerryFields);
$('ferry-form').addEventListener('submit',e => {
  e.preventDefault();
  const nodes = routeNodes(state.trip), fromKey = nodes[ferryIndex].key, toKey = nodes[ferryIndex+1].key;
  const departure = $('ferry-departure').value, arrival = $('ferry-arrival').value;
  if ($('ferry-mode').value === 'ferry' && (!!departure !== !!arrival || (departure && new Date(arrival) <= new Date(departure)))) {
    $('ferry-error').textContent = 'Set departure and arrival, with arrival after departure, or leave both empty.'; return;
  }
  state.trip.ferries = state.trip.ferries.filter(f => f.fromKey !== fromKey || f.toKey !== toKey);
  if ($('ferry-mode').value === 'ferry') state.trip.ferries.push({fromKey,toKey,departure:departure ? new Date(departure).toISOString() : null,arrival:arrival ? new Date(arrival).toISOString() : null,checkInMinutes:$('ferry-checkin').valueAsNumber,bookingReference:$('ferry-booking').value.trim()});
  $('ferry-dialog').close(); dirty(); renderStops(); renderMap();
});
function currentChoicePreferences() {
  return {optimization:$('route-optimization').value,avoidTolls:$('route-avoid-tolls').checked,avoidMotorways:$('route-avoid-motorways').checked,avoidFerries:$('route-avoid-ferries').checked,alternative:0};
}
function countryName(code) { return travelCatalog?.countries.find(c => c.code===code)?.name ?? code; }
function evidenceLabel(route) {
  const evidence=routeEvidence(route);
  return evidence.known ? `${evidence.countries.map(countryName).join(' → ') || 'Countries not reported'}${evidence.vignettes.length ? ` · Vignette roads: ${evidence.vignettes.map(countryName).join(', ')}` : ''}${evidence.toll ? ' · Toll roads reported' : ''}${evidence.emission ? ' · Low-emission zone reported' : ''}${evidence.ferry ? ' · Ferry reported' : ''}` : 'Toll, vignette and country data unavailable';
}
function openRouteChoices(index) {
  if (ferryForLeg(state.trip,index)) return;
  choiceIndex=index;
  const nodes=routeNodes(state.trip), preferences=routeChoiceForLeg(state.trip,index)?.preferences ?? {};
  $('route-choices-title').textContent=`${nodes[index].name} → ${nodes[index+1].name}`;
  $('route-optimization').value=preferences.optimization ?? 'fastest';
  for (const [id,key] of [['tolls','avoidTolls'],['motorways','avoidMotorways'],['ferries','avoidFerries']]) $('route-avoid-'+id).checked=!!preferences[key];
  $('route-preferences').disabled=!state.trip.camper;
  $('route-provider-help').textContent=state.trip.camper ? 'TomTom uses your camper dimensions and speed ceiling. Avoid options are preferences, not guarantees. Shortest routes can be slow to calculate over long distances.' : 'Standard car routing offers alternatives. Preference filters and country/toll evidence need TomTom camper routing in Trip settings.';
  $('route-results').innerHTML=''; $('route-choices-dialog').showModal(); compareRouteChoices();
}
async function compareRouteChoices() {
  choiceController?.abort(); choiceController=new AbortController();
  const token=++choiceRequest, tripId=state.trip.id, key=pointKey(), index=choiceIndex, preferences=currentChoicePreferences();
  const nodes=routeNodes(state.trip);
  choiceResults=[]; $('route-compare').disabled=true;
  $('route-results').textContent='Finding route options…';
  try {
    const results=await api('/api/route-options',{method:'POST',signal:choiceController.signal,body:JSON.stringify({points:nodes.slice(index,index+2).map(p => ({latitude:p.latitude,longitude:p.longitude})),camper:state.trip.camper ?? null,preferences})});
    if (token!==choiceRequest || state.trip?.id!==tripId || key!==pointKey() || !$('route-choices-dialog').open) return;
    choiceResults=results; choicePreferences=preferences;
    $('route-results').innerHTML=results.length ? results.map((route,i) => `<article class="route-option"><strong>${i ? `Alternative ${i}` : 'Recommended route'} · ${Math.round(route.distanceKm)} km · ${formatDriving(route.durationHours)}</strong><small>${esc(evidenceLabel(route))}</small><button class="secondary" data-use-route="${i}">Use this route</button></article>`).join('') : '<p>No routes found. Change your preferences and try again.</p>';
    $('route-results').querySelectorAll('[data-use-route]').forEach(b => b.addEventListener('click',()=>useRouteChoice(Number(b.dataset.useRoute))));
  } catch(e) { if(e.name!=='AbortError' && token===choiceRequest) $('route-results').textContent=e.message; }
  finally { if(token===choiceRequest) $('route-compare').disabled=false; }
}
function useRouteChoice(alternative) {
  if (!choiceResults[alternative]) return;
  const nodes=routeNodes(state.trip), fromKey=nodes[choiceIndex].key, toKey=nodes[choiceIndex+1].key;
  state.trip.legRoutes=state.trip.legRoutes.filter(c => c.fromKey!==fromKey || c.toKey!==toKey);
  state.trip.legRoutes.push({fromKey,toKey,preferences:{...choicePreferences,alternative}});
  $('route-choices-dialog').close(); dirty(); renderStops(); renderMap();
  notify('Route selected. Save changes to keep this choice.');
}
$('route-choice-form').addEventListener('submit',e => {e.preventDefault();compareRouteChoices();});
$('route-choice-form').addEventListener('change',() => { choiceController?.abort(); choiceRequest++; choiceResults=[]; $('route-results').textContent='Preferences changed. Choose Compare routes to update the options.'; $('route-compare').disabled=false; });
$('route-reset').addEventListener('click',() => {
  const nodes=routeNodes(state.trip);
  state.trip.legRoutes=state.trip.legRoutes.filter(c => c.fromKey!==nodes[choiceIndex].key || c.toKey!==nodes[choiceIndex+1].key);
  $('route-choices-dialog').close(); dirty(); renderStops(); renderMap();
});
$('route-choices-dialog').addEventListener('close',()=> { choiceController?.abort(); choiceRequest++; });
$('map-leg-routes').addEventListener('click',()=>openRouteChoices(state.selectedLeg));
function renderTravelInfo() {
  const route=validRoute(), evidence=routeEvidence(route);
  $('travel-evidence').textContent=!route ? 'Update your route to see reported countries and road charges.' : `${evidenceLabel(route)}. Missing flags do not prove that no charge or access restriction applies. No live prices or vignette validity check.`;
  if (!travelCatalog) { $('travel-countries').textContent='Official guides could not load. Reload to try again.'; return; }
  const countries=[...new Set([...evidence.countries,...(manualCountry ? [manualCountry] : [])])];
  $('travel-manual').innerHTML='<option value="">Check a country manually…</option>'+travelCatalog.countries.map(c => `<option value="${c.code}" ${c.code===manualCountry ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  $('travel-countries').innerHTML=countries.map(code => {
    const guide=travelCatalog.countries.find(c => c.code===code), detected=evidence.countries.includes(code);
    if (!guide) return `<article class="travel-card"><strong>${esc(code)}</strong><p>No country guide available. Check official road/toll and local access rules before travel.</p></article>`;
    return `<article class="travel-card"><strong>${esc(guide.name)} · ${esc(guide.title)}</strong><small>${detected ? 'Reported on the chosen driving route' : 'Manual country check; presence on route not verified'}${evidence.vignettes.includes(code) ? ' · Vignette road reported' : ''}</small><p>${esc(guide.description)}</p><p>${esc(guide.reminder)}</p><div>${guide.sources.filter(s => safeUrl(s.url)).map(s => `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.name)} ↗</a>`).join('')}</div></article>`;
  }).join('') || '<p class="muted">No countries reported yet. You can check one manually above.</p>';
  $('travel-scope').textContent=`Checked ${travelCatalog.checkedOn}. ${travelCatalog.scope}`;
}
$('travel-manual').addEventListener('change',e => { manualCountry=e.target.value;renderTravelInfo(); });
function openInsert(index) {
  if (ferryForLeg(state.trip,index)) return;
  state.insertLeg = index;
  const nodes = routeNodes(state.trip), leg = validRoute()?.legs[index];
  $('insert-description').textContent = `${nodes[index].name} → ${nodes[index+1].name}${leg ? ` · ${Math.round(leg.distanceKm)} km · ${formatDriving(leg.durationHours)}` : ''}`;
  $('insert-midpoint').disabled = !leg;
  $('insert-midpoint').title = leg ? 'Add a point halfway along this driving route' : 'Update the driving route first to find the halfway point';
  state.insertUnit = 'percent';
  $('insert-position-unit').value = 'percent';
  $('insert-position-value').value = '50';
  updateInsertPosition();
  $('insert-dialog').showModal();
}
function insertHalfway() {
  const leg = validRoute()?.legs[state.insertLeg]; if (!leg) return;
  const index = insertionIndex(state.trip,state.insertLeg);
  state.placeTarget = {insertIndex:index}; $('place-dialog').dataset.editStop = '';
  $('insert-dialog').close();
  addPlace({name:'Halfway stop',latitude:leg.midpoint.latitude,longitude:leg.midpoint.longitude});
  notify('Halfway stop added on the road. Refine its location or find a camping nearby.');
}
function insertPosition() {
  return pointAlongLeg(validRoute()?.legs[state.insertLeg], $('insert-position-value').valueAsNumber, $('insert-position-unit').value);
}
function updateInsertPosition() {
  const input = $('insert-position-value'), leg = validRoute()?.legs[state.insertLeg];
  input.max = $('insert-position-unit').value === 'percent' ? 100 : leg?.distanceKm ?? 0;
  input.setCustomValidity('');
  try {
    const point = insertPosition(), nodes = routeNodes(state.trip);
    const km = n => n.toLocaleString(undefined,{maximumFractionDigits:1});
    $('insert-position-summary').textContent = `${km(point.distanceKm)} km from ${nodes[state.insertLeg].name} (${km(point.percentage)}%) · ${km(leg.distanceKm-point.distanceKm)} km remaining to ${nodes[state.insertLeg+1].name}. Approximate position along the road.`;
    $('insert-position-summary').classList.remove('invalid');
  } catch (e) {
    input.setCustomValidity(e.message);
    $('insert-position-summary').textContent = e.message;
    $('insert-position-summary').classList.add('invalid');
  }
  const unavailable = !leg || leg.distanceKm <= 0 || state.trip.stops.length >= 100;
  if (state.trip.stops.length >= 100) $('insert-position-summary').textContent = 'A trip can have up to 100 stops. Remove a stop before adding another.';
  for (const id of ['insert-position-unit','insert-position-value','insert-position-add','insert-position-camps']) $(id).disabled = unavailable;
}
function changeInsertUnit() {
  const leg = validRoute()?.legs[state.insertLeg];
  let fraction = .5;
  try { fraction = pointAlongLeg(leg,$('insert-position-value').valueAsNumber,state.insertUnit).percentage / 100; } catch { /* Reset invalid input to the middle when changing units. */ }
  state.insertUnit = $('insert-position-unit').value;
  $('insert-position-value').value = Number((state.insertUnit === 'percent' ? fraction*100 : (leg?.distanceKm ?? 0)*fraction).toPrecision(12));
  updateInsertPosition();
}
async function insertAtPosition(searchCampsites) {
  updateInsertPosition();
  if (!$('insert-position-form').reportValidity()) return;
  let point;
  try { point = insertPosition(); } catch (e) { notify(e.message,true); return; }
  if (state.trip.stops.length >= 100) { notify('A trip can have up to 100 stops.',true); return; }
  const index = insertionIndex(state.trip,state.insertLeg);
  const label = $('insert-position-unit').value === 'percent' ? `${Number(point.percentage.toFixed(1))}%` : `${Number(point.distanceKm.toFixed(1))} km`;
  state.placeTarget = {insertIndex:index}; $('place-dialog').dataset.editStop = '';
  $('insert-dialog').close();
  const id = addPlace({name:`Travel stop (${label})`,latitude:point.latitude,longitude:point.longitude});
  if (id && searchCampsites) await openCampsites(id);
}
function scheduleRoute() {
  const key = pointKey();
  if (key === state.routeKey || key === queuedRouteKey) return;
  state.selectedLeg = null;
  clearTimeout(routeTimer); routeController?.abort(); routeRequest++;
  state.routing = false; state.routeError = null; queuedRouteKey = key;
  if (routeNodes(state.trip).length < 2) { queuedRouteKey = null; renderSummary(); renderMap(); return; }
  state.routing = true; renderSummary(); renderLegs(); renderMap();
  routeTimer = setTimeout(() => calculateRoute(false),700);
}
function syncCamperFields() {
  const enabled = $('camper-routing').checked;
  $('camper-fields').hidden = !enabled;
  $('camper-fields').querySelectorAll('input').forEach(input => input.disabled = !enabled);
}
function readCamperProfile() {
  if (!$('camper-routing').checked) return null;
  return {lengthM:Number($('camper-length').value),widthM:Number($('camper-width').value),heightM:Number($('camper-height').value),weightKg:Number($('camper-weight').value),maxSpeedKmh:Number($('camper-speed').value)};
}
async function refreshRoutingStatus() {
  $('routing-status').textContent = 'Checking TomTom configuration…';
  try {
    const status = await api('/api/routing/status');
    $('routing-status').textContent = `${status.tomTomConfigured ? 'TomTom ready' : 'TomTom API key missing — configure TOMTOM_API_KEY in your local .env file'}. Local requests: ${status.usage.requests} / ${status.usage.limit} this UTC month.`;
  } catch { $('routing-status').textContent = 'TomTom configuration status unavailable. Check your local configuration.'; }
}
function openTripDialog(edit = false) {
  if (state.busy) return;
  $('trip-form').dataset.mode = edit ? 'edit' : 'new';
  $('trip-dialog-title').textContent = edit ? 'Your trip, your way' : 'A new adventure';
  $('trip-name').value = edit ? state.trip.name : ''; $('trip-date').value = edit ? state.trip.startDate ?? '' : '';
  $('trip-end-date').value = edit ? state.trip.endDate ?? '' : '';
  syncTripDates();
  const camper = edit ? state.trip.camper : defaultCamperProfile();
  $('camper-routing').checked = !!camper;
  const profile = camper ?? defaultCamperProfile();
  for (const [field,key] of [['length','lengthM'],['width','widthM'],['height','heightM'],['weight','weightKg'],['speed','maxSpeedKmh']]) $('camper-'+field).value = profile[key];
  syncCamperFields(); refreshRoutingStatus();
  for (const id of ['delete-trip','duplicate-trip','export-trip']) $(id).hidden = !edit;
  $('trip-dialog').showModal();
}
async function saveTrip() {
  if (!state.trip || !state.dirty) return;
  await busy(async () => {
    const saved = await api(`/api/trips/${state.trip.id}`, {method:'PUT',body:JSON.stringify(state.trip)});
    state.trip = saved; state.trips = state.trips.map(t => t.id === saved.id ? saved : t); state.dirty = false; renderSidebar(); notify('Trip saved. The road can wait.');
  });
}
function renderLegSelection() {
  const nodes = routeNodes(state.trip), leg = validRoute()?.legs[state.selectedLeg];
  $('map-leg-selection').hidden = !leg;
  if (!leg) return;
  const index = state.selectedLeg;
  $('map-leg-title').textContent = `${nodes[index].name} → ${nodes[index+1].name}`;
  $('map-leg-distance').textContent = legLabel(index,leg);
  $('map-leg-insert').hidden = !!ferryForLeg(state.trip,index);
  $('map-leg-routes').hidden = !!ferryForLeg(state.trip,index);
}
function renderMap(fit = false) {
  renderLegSelection();
  if (!map) return;
  stopLayer.clearLayers(); campLayer.clearLayers(); lineLayer.clearLayers();
  $('map-pick-banner').hidden = !state.mapInsert;
  $('map').classList.toggle('picking', !!state.mapInsert);
  if (!state.trip) return;
  const nodes = routeNodes(state.trip), points = nodes.map(s => [s.latitude,s.longitude]);
  const sharedEndpoint = state.trip.startLocation && state.trip.endLocation && state.trip.startLocation.latitude === state.trip.endLocation.latitude && state.trip.startLocation.longitude === state.trip.endLocation.longitude;
  routeNodes(state.trip,true).forEach(s => {
    if (sharedEndpoint && s.kind === 'start') return;
    const endpoint = s.kind !== 'stop';
    const marker = L.marker([s.latitude,s.longitude],{title:s.isTentative ? '' : s.name,icon:L.divIcon({className:`map-stop ${endpoint ? `map-${s.kind}` : ''} ${s.isTentative ? 'map-tentative' : ''} ${s.key === state.selected ? 'is-selected' : ''}`,html:endpoint ? (s.kind === 'start' ? 'S' : sharedEndpoint ? 'S/F' : 'F') : s.isTentative ? '?' : String(plannedStops(state.trip).findIndex(p=>p.id===s.key)+1),iconSize:[32,32],iconAnchor:[16,16]})}).addTo(stopLayer);
    marker.getElement()?.setAttribute('aria-label',`${s.isTentative ? 'Voorlopig · ' : ''}${s.name}`);
    if (!s.isTentative) marker.bindTooltip(esc(`${endpoint ? s.kind === 'start' ? 'Start: ' : sharedEndpoint ? 'Start & finish: ' : 'Finish: ' : ''}${s.name}`));
    if (!endpoint) {
      const popup=document.createElement('div'); popup.className='map-place-popup';
      const name=document.createElement('strong'); name.textContent=s.name; popup.append(name);
      const status=document.createElement('p'); status.textContent=s.isTentative ? 'Voorlopig · Niet in route' : 'Opgenomen in route'; popup.append(status);
      const toggle=document.createElement('button'); toggle.type='button'; toggle.className='secondary';
      toggle.textContent=s.isTentative ? 'Opnemen in route' : 'Voorlopig maken';
      toggle.addEventListener('click',()=>stopAction(s.key,'tentative')); popup.append(toggle);
      marker.bindPopup(popup,{minWidth:180});
    }
    marker.on('click', () => {
      if (state.mapInsert) { marker.closePopup(); return; }
      if (endpoint) openPlaceDialog('',{endpoint:s.kind});
      else {
        state.selected=s.key; renderStops();
        // Keep this popup open: a full map redraw would remove the clicked marker.
        stopLayer.eachLayer(other=>other.getElement()?.classList.toggle('is-selected',other===marker));
      }
    });
    if (s.campsite) addCampMarker(s.campsite,true);
  });
  const route = validRoute();
  $('map-finish-legend').hidden = !state.trip.endLocation;
  $('map-finish-label').textContent = sharedEndpoint ? 'Return to start' : 'To finish';
  if (route) route.legs.forEach((leg,i) => {
    const finalLeg = nodes[i+1].kind === 'end', ferry = leg.mode === 'ferry';
    const selected = state.selectedLeg === i;
    // Dashes preserve the outward route underneath when both legs use the same road.
    const line = L.polyline(leg.coordinates,{className:`route-leg${ferry ? ' route-ferry' : ''}${finalLeg ? ' route-final' : ''}${selected ? ' route-selected' : ''}`,color:selected ? '#7535bf' : ferry ? '#007db3' : finalLeg ? '#d95436' : i%2 ? '#007db3' : '#00aeb5',weight:selected ? 8 : finalLeg ? 6 : 5,dashArray:selected ? '12,6' : ferry ? '3,10' : finalLeg ? '10,8' : null,opacity:1})
      .bindTooltip(`${finalLeg ? sharedEndpoint ? 'Return to start: ' : 'To finish: ' : ''}${esc(nodes[i].name)} → ${esc(nodes[i+1].name)} · ${esc(legLabel(i,leg))}${ferry ? ' · Indicative crossing' : ''}`)
      .on('click', () => { if (!state.mapInsert) focusLeg(i); }).addTo(lineLayer);
    if (selected) line.bringToFront();
  });
  else if (points.length > 1) L.polyline(points,{color:'#00aeb5',weight:3,dashArray:'5,8',opacity:.55}).addTo(lineLayer);
  lineLayer.eachLayer(line => { if (line.options.className?.includes('route-selected')) line.bringToFront(); });
  for (const camp of state.camps) addCampMarker(camp,false);
  if (fit && routeNodes(state.trip,true).length) { map.invalidateSize(); map.fitBounds(route?.coordinates.length ? [...routeNodes(state.trip,true).map(s=>[s.latitude,s.longitude]),...route.coordinates] : routeNodes(state.trip,true).map(s=>[s.latitude,s.longitude]),{padding:[45,45],maxZoom:11}); }
}
function addCampMarker(camp, selected) {
  L.marker([camp.latitude,camp.longitude],{icon:L.divIcon({className:'map-camp',iconSize:[14,14],iconAnchor:[7,7]})})
    .bindPopup(`<strong>${esc(camp.name)}</strong><br>${selected ? 'Saved campsite' : `${camp.distanceKm} km from stop`}`).addTo(campLayer);
}
async function openCampsites(id) {
  if(!hasCoordinates(state.trip.stops.find(s=>s.id===id))) {openPlaceDialog(id);return;}
  state.selected = id; state.campStop = id; state.camps = []; state.campWarnings = []; renderStops(); renderMap();
  const stop = state.trip.stops.find(s => s.id === id);
  $('camp-title').textContent = `Campings near ${stop.name}`; $('camp-name-filter').value = '';
  $('camp-search-links').innerHTML = `<span>Also explore:</span><a href="https://www.google.com/maps/search/camping+near+${stop.latitude},${stop.longitude}" target="_blank" rel="noopener noreferrer">Google Maps ↗</a><a href="https://www.openstreetmap.org/#map=11/${stop.latitude}/${stop.longitude}" target="_blank" rel="noopener noreferrer">OpenStreetMap ↗</a>`;
  $('camp-dialog').showModal();
  await findCampsites();
}
function lockCampSearch(locked) {
  state.campLoading = locked;
  $('camp-form').querySelector('button').disabled = locked;
  $('camp-name-form').querySelectorAll('button').forEach(button=>button.disabled=locked);
  for (const id of ['camp-radius','camp-type','camp-source','camp-name-filter']) $(id).disabled = locked;
}
async function findCampsites(query = null) {
  if (!query) $('camp-name-filter').value='';
  const stop = state.trip.stops.find(s => s.id === state.campStop); if (!stop) return;
  state.camps = []; state.campWarnings = []; state.campError = null; renderMap();
  const token = ++campRequest, radius = Number($('camp-radius').value);
  $('camp-results').innerHTML = '<div class="status-message">Searching OpenStreetMap and Park4Night… Busy providers may take up to a minute.</div>';
  lockCampSearch(true);
  try {
    const result = await api(`/api/campsites/search?latitude=${stop.latitude}&longitude=${stop.longitude}&radiusKm=${radius}${query ? `&q=${encodeURIComponent(query)}` : ''}`);
    if (token !== campRequest || !state.trip.stops.some(s => s.id === stop.id)) return;
    state.camps = result.campsites; state.campWarnings = result.warnings; renderCampsites(); renderMap();
  } catch (e) { if (token === campRequest) { state.campError = e.message; renderCampsites(); } }
  finally { if (token === campRequest) lockCampSearch(false); }
}
function renderCampsites() {
  if (state.campError) { $('camp-results').innerHTML = `<div class="status-message error">${esc(state.campError)}</div>`; return; }
  const type = $('camp-type').value, source = $('camp-source').value, query = $('camp-name-filter').value;
  const camps = state.camps.filter(c => matchesCampsite(c,type,source,query));
  const selected = state.trip.stops.find(s => s.id === state.campStop)?.campsite?.id;
  const warnings = state.campWarnings.map(w => `<div class="status-message provider-warning">${esc(w)}</div>`).join('');
  const cards = camps.map(c => {
    const sources = campsiteSources(c);
    const rating = Number.isFinite(c.rating) ? `<span class="camp-rating">★ ${c.rating.toFixed(1)}/5${Number.isInteger(c.reviewCount) ? ` · ${c.reviewCount} reviews` : ''}</span>` : '';
    return `<article class="camp-card"><div class="camp-card-head"><h3>${esc(c.name)}</h3><span class="camp-distance">${c.distanceKm} km</span></div><div class="camp-source-row">${sources.map(s => `<span class="source-badge ${s.name === 'Park4Night' ? 'source-p4n' : ''}">${esc(s.name)}</span>`).join('')}${rating}</div><p class="camp-type">${esc(campsiteType(c))}${c.access === 'private' ? ' · Private access: verify that visitors are accepted' : c.access === 'customers' ? ' · For guests' : ''}</p>${c.aliases?.length ? `<p class="muted">Also listed as: ${esc(c.aliases.join(' · '))}</p>` : ''}<div class="facilities">${c.facilities.length ? c.facilities.map(f => `<span class="facility">${esc(f)}</span>`).join('') : '<span class="muted">Facilities not listed</span>'}</div><div class="camp-card-footer">${safeUrl(c.website) ? `<a href="${esc(safeUrl(c.website))}" target="_blank" rel="noopener noreferrer">Visit website ↗</a>` : ''}${sources.map(s => `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.name)} ↗</a>`).join('')}<button class="primary" data-choose="${esc(c.id)}" ${c.id === selected ? 'disabled' : ''}>${c.id === selected ? 'Selected ✓' : 'Stay here'}</button></div></article>`;
  }).join('');
  $('camp-results').innerHTML = warnings + (camps.length ? `<p class="muted">${camps.length} ${camps.length === 1 ? 'place' : 'places'} to stay · nearest first</p>${cards}` : '<div class="status-message">No campsites found for this filter. Try a larger radius, another source, or include other overnight spots. Use the map-search links above for more listings.</div>');
  $('camp-results').querySelectorAll('[data-choose]').forEach(b => b.addEventListener('click', () => {
    const stop = state.trip.stops.find(s => s.id === state.campStop); if (!stop) return;
    stop.campsite = clone(state.camps.find(c => c.id === b.dataset.choose)); if (!stop.nights) stop.nights = 1; dirty(); renderStops(); renderMap(); renderCampsites();
    notify('Campsite added to this stop. Remember to save your trip.');
  }));
}
async function calculateRoute(manual = true) {
  clearTimeout(routeTimer);
  const nodes = routeNodes(state.trip); if (nodes.length < 2) return;
  routeController?.abort(); routeController = new AbortController();
  const token = ++routeRequest, key = pointKey(), tripId = state.trip.id;
  queuedRouteKey = key; state.routing = true; state.routeError = null; renderSummary(); renderLegs();
  try {
    const result = await api('/api/route',{method:'POST',signal:routeController.signal,body:JSON.stringify({points:nodes.map(s => ({latitude:s.latitude,longitude:s.longitude})),camper:state.trip.camper ?? null,ferries:ferryRouteLegs(state.trip),choices:routeChoiceRequests(state.trip)})});
    if (token !== routeRequest || state.trip?.id !== tripId || pointKey() !== key) return;
    state.route = result; state.routeKey = key; renderMap(); renderLegs(); renderStopDates();
  } catch (e) {
    if (e.name === 'AbortError' || token !== routeRequest) return;
    state.routeError = e.message;
    if (manual) notify(e.message,true);
  } finally {
    if (token === routeRequest) { state.routing = false; queuedRouteKey = null; renderSummary(); renderLegs(); if ($('poster-dialog').open) refreshPosterRoute(); if ($('insert-dialog').open) { $('insert-midpoint').disabled = !validRoute()?.legs[state.insertLeg]; updateInsertPosition(); } }
  }
}
let posterSession=null,posterRender=0,posterDebounce;
const posterPrintStyle=document.createElement('style');document.head.append(posterPrintStyle);
function renderPosterPreview() {
  if(!posterSession || !$('poster-dialog').open)return;
  const generation=++posterRender;
  const model=buildTripPoster(posterSession.trip,posterSession.route,{title:$('poster-title').value,subtitle:$('poster-subtitle').value,format:$('poster-format').value,background:$('poster-background').checked});
  posterSession.model=model;
  const {format}=model;
  posterPrintStyle.textContent=`@page { size: ${format.paper}; margin: 8mm; }`;
  $('poster-pages').style.setProperty('--poster-ratio',`${format.width} / ${format.height}`);
  $('poster-pages').style.setProperty('--poster-paper-width',`${format.widthMm-16}mm`);
  $('poster-pages').style.setProperty('--poster-paper-height',`${format.heightMm-16}mm`);
  $('poster-pages').innerHTML=model.pages.map((p,i)=>`<article class="trip-poster" aria-label="Reisposter blad ${i+1}">${p.svg}</article>`).join('');
  $('poster-print').disabled=true;
  $('poster-update-route').disabled=state.routing || routeNodes(posterSession.trip).length<2;
  if(!model.pages.length){$('poster-status').textContent='Voeg eerst een geplande locatie toe. Voorlopige ideeën blijven buiten deze poster.';return;}
  $('poster-status').textContent='De poster wordt klaargemaakt…';
  // Inline SVG images are loaded normally by the browser; no tile export, prefetch or canvas proxy.
  const images=[...$('poster-pages').querySelectorAll('image')];
  const waits=images.map(img=>new Promise(resolve=>{
    const finish=ok=>{clearTimeout(timer);img.removeEventListener('load',loaded);img.removeEventListener('error',failed);resolve({img,ok});};
    const loaded=()=>finish(true),failed=()=>finish(false),timer=setTimeout(()=>finish(false),8000);
    img.addEventListener('load',loaded,{once:true});img.addEventListener('error',failed,{once:true});
  }));
  Promise.all(waits).then(results=>{
    if(generation!==posterRender || !$('poster-dialog').open)return;
    const missingTiles=results.some(r=>!r.ok && r.img.classList.contains('poster-tile'));
    if(missingTiles)$('poster-pages').querySelectorAll('.poster-tiles').forEach(g=>g.remove());
    results.filter(r=>!r.ok && !r.img.classList.contains('poster-tile')).forEach(r=>r.img.remove());
    const pieces=[`${model.pages.length} ${model.pages.length===1 ? 'posterblad' : 'posterbladen'} · ${model.locationCount} locaties.`];
    if(model.pages.length>1)pieces.push('De naamkaartjes zijn verdeeld over meerdere bladen om alles leesbaar te houden.');
    if(missingTiles)pieces.push('De kaartachtergrond kon niet volledig laden. De poster toont de route en locaties zonder ondergrond.');
    if(state.routing)pieces.push('Rijafstanden worden berekend…');
    else if(model.missingDistances)pieces.push('Rijafstanden ontbreken nog; werk de afstanden bij of print de verbindingslijnen zonder kilometers.');
    else pieces.push('Klaar om aan de muur te hangen.');
    $('poster-status').textContent=pieces.join(' ');$('poster-print').disabled=state.routing;
  });
}
function refreshPosterRoute() {
  if(!posterSession || !$('poster-dialog').open || posterSession.trip.id!==state.trip?.id || posterSession.key!==pointKey())return;
  posterSession.route=clone(validRoute());renderPosterPreview();
}
$('open-poster').addEventListener('click',async()=>{
  if(!state.trip || state.busy)return;
  if(mapExpanded)await closeExpandedMap();
  posterSession={trip:clone(state.trip),route:clone(validRoute()),key:pointKey()};
  $('poster-title').value=state.trip.name;$('poster-subtitle').value='Nieuwe plekken. Mooie herinneringen.';
  document.body.classList.add('poster-open');$('poster-dialog').showModal();renderPosterPreview();
});
$('close-poster').addEventListener('click',()=>$('poster-dialog').close());
$('poster-dialog').addEventListener('close',()=>{
  posterRender++;clearTimeout(posterDebounce);posterSession=null;document.body.classList.remove('poster-open');
  posterPrintStyle.textContent='';$('poster-pages').innerHTML='';$('open-poster').focus();
});
for(const id of ['poster-title','poster-subtitle'])$(id).addEventListener('input',()=>{clearTimeout(posterDebounce);$('poster-print').disabled=true;posterDebounce=setTimeout(renderPosterPreview,180);});
for(const id of ['poster-format','poster-background'])$(id).addEventListener('change',()=>{clearTimeout(posterDebounce);renderPosterPreview();});
$('poster-update-route').addEventListener('click',async()=>{
  if(state.routing)return;
  $('poster-print').disabled=true;$('poster-update-route').disabled=true;$('poster-status').textContent='Rijafstanden worden bijgewerkt…';
  await calculateRoute(false);
});
$('poster-print').addEventListener('click',()=>{
  if(!posterSession || $('poster-print').disabled)return;
  const previousTitle=document.title;document.title=$('poster-title').value.trim() || posterSession.trip.name;
  try {window.print();} finally {document.title=previousTitle;}
});

function exportTrip() {
  const blob = new Blob([JSON.stringify(state.trip,null,2)],{type:'application/json'}), url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = `${state.trip.name.replace(/[^a-z0-9_-]/gi,'-') || 'roadtrip'}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
}

$('new-trip').addEventListener('click', () => openTripDialog());
$('first-trip').addEventListener('click', () => openTripDialog());
$('trip-settings').addEventListener('click', () => openTripDialog(true));
$('save-trip').addEventListener('click', saveTrip);
$('trip-notes').addEventListener('input', e => { state.trip.notes = e.target.value; dirty(); });
for (const id of ['add-place','add-place-bottom']) $(id).addEventListener('click', () => openPlaceDialog());
for (const b of document.querySelectorAll('[data-close]')) b.addEventListener('click', () => $(b.dataset.close).close());
$('fit-map').addEventListener('click', () => { clearLegSelection(); renderMap(true); });
$('clear-leg-selection').addEventListener('click', clearLegSelection);
$('map-leg-insert').addEventListener('click', () => openInsert(state.selectedLeg));
$('calculate-route').addEventListener('click', () => calculateRoute());
$('camp-form').addEventListener('submit', e => { e.preventDefault(); findCampsites(); });
$('camp-type').addEventListener('change', renderCampsites);
$('camp-source').addEventListener('change', renderCampsites);
$('camp-name-filter').addEventListener('input', renderCampsites);
$('camp-name-form').addEventListener('submit',e=>{e.preventDefault();findCampsites($('camp-name-filter').value.trim());});
$('camp-nearby').addEventListener('click',()=>findCampsites());
$('set-start').addEventListener('click', () => openPlaceDialog('',{endpoint:'start'}));
$('set-end').addEventListener('click', () => openPlaceDialog('',{endpoint:'end'}));
$('return-home').addEventListener('click', () => { if (!state.trip.startLocation) return; if (removePlaceConnections('end')) notify('Finish location changed: route and ferry choices were reset.',true); state.trip.endLocation = clone(state.trip.startLocation); dirty(); renderEndpoints(); renderStops(); renderMap(true); });
$('clear-endpoints').addEventListener('click', () => { state.trip.startLocation = null; state.trip.endLocation = null; dirty(); renderEndpoints(); renderStops(); renderMap(true); });
$('insert-midpoint').addEventListener('click', insertHalfway);
$('insert-position-value').addEventListener('input', updateInsertPosition);
$('insert-position-unit').addEventListener('change', changeInsertUnit);
$('insert-position-form').addEventListener('submit', e => { e.preventDefault(); insertAtPosition(e.submitter?.id === 'insert-position-camps'); });
$('insert-search').addEventListener('click', () => { const index = insertionIndex(state.trip,state.insertLeg); $('insert-dialog').close(); openPlaceDialog('',{insertIndex:index}); });
$('insert-map').addEventListener('click', () => { state.mapInsert = {index:insertionIndex(state.trip,state.insertLeg)}; $('insert-dialog').close(); renderMap(); $('map').scrollIntoView({behavior:'smooth',block:'center'}); });
$('cancel-map-pick').addEventListener('click', () => { state.mapInsert = null; renderMap(); });
$('export-trip').addEventListener('click', exportTrip);
function syncTripDates() {
  $('trip-end-date').min = $('trip-date').value;
  $('trip-end-date').setCustomValidity($('trip-date').value && $('trip-end-date').value && $('trip-end-date').value < $('trip-date').value ? 'End date must be on or after the start date.' : '');
}
$('camper-routing').addEventListener('change', syncCamperFields);
for (const id of ['trip-date','trip-end-date']) $(id).addEventListener('input', syncTripDates);
$('trip-form').addEventListener('submit', async e => {
  e.preventDefault();
  syncTripDates();
  if (!$('trip-form').reportValidity()) return;
  if ($('trip-form').dataset.mode === 'edit') {
    const wasCamper = !!state.trip.camper;
    state.trip.name = $('trip-name').value.trim(); state.trip.startDate = $('trip-date').value || null; state.trip.endDate = $('trip-end-date').value || null; state.trip.camper = readCamperProfile();
    if (wasCamper !== !!state.trip.camper && state.trip.legRoutes.length) { state.trip.legRoutes=[]; notify('Routing provider changed: compare and choose routes again.'); }
    dirty(); render(); $('trip-dialog').close(); await saveTrip();
  } else {
    if (!canLeave()) return;
    await busy(async () => {
      const trip = await api('/api/trips',{method:'POST',body:JSON.stringify({name:$('trip-name').value.trim(),startDate:$('trip-date').value || null,endDate:$('trip-end-date').value || null,camper:readCamperProfile(),notes:'',stops:[]})});
      state.trips.unshift(trip); setTrip(trip); $('trip-dialog').close(); notify('A new adventure, ready to plan.');
    });
  }
});
async function deleteTrip(id) {
  if (state.busy) return;
  const active = state.trip?.id === id;
  const trip = active ? state.trip : state.trips.find(t => t.id === id);
  if (!trip) return;
  const unsaved = active && state.dirty ? ' Ook je onopgeslagen wijzigingen gaan verloren.' : '';
  if (!confirm(`Trip “${trip.name}” definitief verwijderen? Alle plaatsen worden verwijderd.${unsaved}`)) return;
  await busy(async () => {
    await api(`/api/trips/${trip.id}?version=${trip.version}`,{method:'DELETE'});
    state.trips = state.trips.filter(t => t.id !== trip.id);
    if (active) {
      setTrip(state.trips[0] ?? null);
      if ($('trip-dialog').open) $('trip-dialog').close();
    } else renderSidebar();
    notify('Trip verwijderd.');
  });
}
$('delete-trip').addEventListener('click', () => { if (state.trip) deleteTrip(state.trip.id); });
$('duplicate-trip').addEventListener('click', async () => {
  await busy(async () => {
    const trip = await api('/api/trips',{method:'POST',body:JSON.stringify({...state.trip,name:`${state.trip.name.slice(0,113)} (copy)`})});
    state.trips.unshift(trip); setTrip(trip); $('trip-dialog').close(); notify('Trip duplicated. Make this one your own.');
  });
});
$('place-form').addEventListener('submit', async e => {
  e.preventDefault(); const token = ++placeRequest, button = e.target.querySelector('button'); button.disabled = true;
  $('place-results').innerHTML = '<div class="status-message">Looking for your next stop…</div>';
  try {
    const places = await api(`/api/places?q=${encodeURIComponent($('place-query').value.trim())}`); if (token !== placeRequest) return;
    $('place-results').innerHTML = places.length ? places.map((p,i) => `<button class="search-result" data-place="${i}"><span><strong>${esc(p.name)}</strong><small>${esc(p.description)}</small></span><span>+</span></button>`).join('') : '<div class="status-message">No places found. Try adding a region or country to your search, or use coordinates below.</div>';
    $('place-results').querySelectorAll('[data-place]').forEach(b => b.addEventListener('click', () => addPlace(places[Number(b.dataset.place)])));
  } catch (error) { if (token === placeRequest) $('place-results').innerHTML = `<div class="status-message error">${esc(error.message)}</div>`; }
  finally { if (token === placeRequest) button.disabled = false; }
});
$('manual-form').addEventListener('submit', e => { e.preventDefault(); addPlace({name:$('manual-name').value.trim(),latitude:Number($('manual-lat').value),longitude:Number($('manual-lon').value)}); e.target.reset(); });
$('sign-out').addEventListener('click',async () => {
  if (state.busy || !canLeave()) return;
  await busy(async () => { await api('/api/auth/logout',{method:'POST'}); state.dirty = false; location.replace('/login.html'); });
});
$('import-trip').addEventListener('click', () => { if (!state.busy) $('import-file').click(); });
$('import-file').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    if (file.size > 1_000_000) throw new Error('Please use a trip JSON file smaller than 1 MB.');
    const input = JSON.parse(await file.text()); if (!canLeave()) return;
    await busy(async () => { const trip = await api('/api/trips',{method:'POST',body:JSON.stringify(input)}); state.trips.unshift(trip); setTrip(trip); notify('Trip imported as a new trip.'); });
  } catch (error) { notify(error.message, true); }
  finally { e.target.value = ''; }
});
window.addEventListener('beforeunload', e => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); saveTrip(); } });
let mapExpanded = false, nativeMapFullscreen = false;
function resizeMap() { requestAnimationFrame(() => { if (map) map.invalidateSize({pan:false}); }); }
async function closeExpandedMap() {
  const exitNative = nativeMapFullscreen && !!document.fullscreenElement;
  mapExpanded=false; nativeMapFullscreen=false;
  $('map-panel').classList.remove('map-expanded'); document.body.classList.remove('map-is-expanded');
  $('expand-map').textContent='⛶ Expand map'; $('expand-map').setAttribute('aria-expanded','false');
  if (exitNative) { try { await document.exitFullscreen(); } catch { /* CSS view is already restored. */ } }
  resizeMap(); $('expand-map').focus({preventScroll:true});
}
$('expand-map').addEventListener('click',async () => {
  if (mapExpanded) { await closeExpandedMap(); return; }
  mapExpanded=true; $('map-panel').classList.add('map-expanded'); document.body.classList.add('map-is-expanded');
  $('expand-map').textContent='✕ Close map'; $('expand-map').setAttribute('aria-expanded','true'); resizeMap();
  // Use native fullscreen where available, while retaining a viewport-sized fallback.
  // The root keeps place/campsite dialogs usable above the expanded map.
  try { if (document.documentElement.requestFullscreen) { await document.documentElement.requestFullscreen(); if (mapExpanded) nativeMapFullscreen=true; else if (document.fullscreenElement) await document.exitFullscreen(); } } catch { /* Viewport expansion also works on mobile and where fullscreen is blocked. */ }
  resizeMap();
});
document.addEventListener('fullscreenchange',() => { if (mapExpanded && nativeMapFullscreen && !document.fullscreenElement) closeExpandedMap(); resizeMap(); });
window.addEventListener('keydown',e => {
  if (!mapExpanded || document.querySelector('dialog[open]')) return;
  if (e.key==='Escape') { e.preventDefault(); closeExpandedMap(); }
  if (e.key==='Tab') {
    const buttons=[...$('map-panel').querySelectorAll('button:not(:disabled),a[href],input,select,[tabindex="0"]')].filter(el=>el.getClientRects().length);
    const first=buttons[0],last=buttons.at(-1);
    if (e.shiftKey && document.activeElement===first) {e.preventDefault();last?.focus();}
    else if (!e.shiftKey && document.activeElement===last) {e.preventDefault();first?.focus();}
  }
});
function initMap() {
  if (!globalThis.L) { $('map-fallback').hidden = false; return; }
  map = L.map('map',{scrollWheelZoom:false}).setView([47,6],5);
  map.on('click', e => { if (!state.mapInsert) return; const index = state.mapInsert.index; state.mapInsert = null; state.placeTarget = {insertIndex:index}; $('place-dialog').dataset.editStop = ''; addPlace({name:'Travel stop',latitude:e.latlng.lat,longitude:e.latlng.lng}); });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map);
  stopLayer = L.layerGroup().addTo(map); lineLayer = L.layerGroup().addTo(map); campLayer = L.layerGroup().addTo(map);
}
async function init() {
  try {
    const response = await fetch('/api/auth/session',{cache:'no-store'});
    if (!response.ok) throw new Error('Could not verify your session.');
    const session = await response.json();
    if (!session.authenticated) { location.replace('/login.html'); return; }
    csrfToken = session.csrfToken;
    initMap();
    travelCatalog = await api('/api/travel-info').catch(() => null);
    state.trips = await api('/api/trips'); let preferred;
    try { preferred = localStorage.getItem('roam-trip'); } catch { /* Optional. */ }
    setTrip(state.trips.find(t => t.id === preferred) ?? state.trips[0] ?? null);
  } catch (error) { $('welcome').hidden = false; notify(`Could not load your trips. ${error.message} Reload the page to try again.`,true); }
}
if (document.readyState === 'complete') init();
else window.addEventListener('load', init, {once:true});
