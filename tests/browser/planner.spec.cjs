const {test,expect} = require('playwright/test');
const {signIn} = require('./auth-helper.cjs');
let sessionCookies;
test.beforeAll(async ({browser}) => {
  const context = await browser.newContext();
  await signIn(context.request);
  sessionCookies = (await context.storageState()).cookies;
  await context.close();
});
test.beforeEach(async ({context}) => context.addCookies(sessionCookies));
const places = {
  Ermelo:{name:'Ermelo',description:'Ermelo, Netherlands',latitude:52.3,longitude:5.6},
  Nice:{name:'Nice',description:'Nice, France',latitude:43.7,longitude:7.27},
  Milan:{name:'Milan',description:'Milan, Italy',latitude:45.46,longitude:9.19},
  Annecy:{name:'Annecy',description:'Annecy, France',latitude:45.9,longitude:6.13}
};
async function fixtures(page) {
  let routeCalls = 0;
  await page.route('https://tile.openstreetmap.org/**',r => r.abort());
  await page.route('**/api/places?*',r => r.fulfill({json:[places[new URL(r.request().url()).searchParams.get('q')]].filter(Boolean)}));
  await page.route('**/api/campsites/search?*',r => {
    const q=new URL(r.request().url()).searchParams;
    return r.fulfill({json:{campsites:[{id:'way/123',name:'Sunny Coast Camping',latitude:Number(q.get('latitude'))+.01,longitude:Number(q.get('longitude'))+.01,distanceKm:1.4,type:'camp_site',website:'https://example.com',phone:null,facilities:['Showers','Water'],access:'customers'}],warnings:[]}});
  });
  await page.route('**/api/route',r => {
    routeCalls++;
    const {points}=r.request().postDataJSON();
    const legs=points.slice(1).map((p,i) => ({distanceKm:100,durationHours:1.5,coordinates:[[points[i].latitude,points[i].longitude],[p.latitude,p.longitude]],midpoint:{latitude:(points[i].latitude+p.latitude)/2,longitude:(points[i].longitude+p.longitude)/2}}));
    return r.fulfill({json:{distanceKm:100*legs.length,durationHours:1.5*legs.length,coordinates:points.map(p => [p.latitude,p.longitude]),legs}});
  });
  return () => routeCalls;
}
async function choosePlace(page,name) {
  await page.getByRole('textbox',{name:'Search for a place'}).fill(name);
  await page.locator('#place-form').getByRole('button',{name:'Search',exact:true}).click();
  await page.locator('.search-result').filter({hasText:name}).click();
}
async function newTrip(page) {
  await page.goto('/');
  await page.locator('#new-trip').click();
  await page.locator('#trip-name').fill(`Summer coast ${Date.now()}`);
  await page.locator('#trip-date').fill('2027-04-24');
  await page.locator('#trip-end-date').fill('2027-05-08');
  await page.locator('#trip-form').getByRole('button',{name:'Save trip',exact:true}).click();
  await expect(page.locator('#workspace')).toBeVisible();
}
test('plan endpoints, insert stops, select camping, save and reload',async ({page}) => {
  const errors=[];page.on('pageerror',e => errors.push(e.message));
  const calls=await fixtures(page);await newTrip(page);
  await page.locator('#set-start').click();await choosePlace(page,'Ermelo');
  await page.locator('#set-end').click();await choosePlace(page,'Nice');
  await expect(page.locator('#summary-distance')).toHaveText('100 km');
  await page.locator('#add-place').click();await choosePlace(page,'Milan');
  await expect(page.locator('#summary-distance')).toHaveText('200 km');
  await expect(page.locator('.drive-leg')).toHaveCount(2);
  await page.locator('[data-insert-leg="0"]').click();
  await page.locator('#insert-midpoint').click();
  await expect(page.locator('.stop-card')).toHaveCount(2);
  await expect(page.locator('.stop-card h3').first()).toHaveText('Halfway stop');
  await expect(page.locator('#summary-distance')).toHaveText('300 km');
  const beforeNotes=calls();
  await page.locator('.stop-notes').first().fill('Find a camping for the night');
  await page.waitForTimeout(900);expect(calls()).toBe(beforeNotes);
  await page.locator('.stop-card').first().getByRole('button',{name:'Find campsites'}).click();
  await expect(page.locator('#camp-results')).toContainText('Sunny Coast Camping');
  await page.getByRole('button',{name:'Stay here',exact:true}).click();
  await page.locator('[data-close="camp-dialog"]').click();
  await expect(page.locator('.nights-control input').first()).toHaveValue('1');
  await page.locator('#save-trip').click();await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await page.reload();
  await expect(page.locator('#start-label')).toHaveText('Ermelo');
  await expect(page.locator('#end-label')).toHaveText('Nice');
  await expect(page.locator('.selected-camp')).toContainText('Sunny Coast Camping');
  await expect(page.locator('.stop-notes').first()).toHaveValue('Find a camping for the night');
  await expect(page.locator('#summary-distance')).toHaveText('300 km');
  await page.screenshot({path:'../../TestResults/planner-desktop.png',fullPage:true});
  await page.locator('[data-insert-leg="2"]').click();await page.locator('#insert-search').click();await choosePlace(page,'Annecy');
  await expect(page.locator('.stop-card h3').last()).toHaveText('Annecy');
  await expect(page.locator('#summary-distance')).toHaveText('400 km');
  await page.locator('[data-insert-leg="0"]').click();await page.locator('#insert-map').click();
  await expect(page.locator('#map-pick-banner')).toBeVisible();
  await page.locator('#map').click({position:{x:140,y:140}});
  await expect(page.locator('.stop-card h3').first()).toHaveText('Travel stop');
  await expect(page.locator('#map-pick-banner')).toBeHidden();
  await expect(page.locator('#summary-distance')).toHaveText('500 km');
  await expect(page.locator('#toast')).toBeHidden({timeout:6000});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'../../TestResults/planner-mobile.png',fullPage:true});
  expect(await page.evaluate(() => document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
test('campsite errors stay distinct from an empty successful search',async ({page}) => {
  await fixtures(page);await newTrip(page);
  await page.locator('#add-place').click();await choosePlace(page,'Nice');
  await page.route('**/api/campsites/search?*',r => r.fulfill({status:503,json:{detail:'Campsite providers are busy. Try again.'}}));
  await page.locator('.camp-button').click();
  await expect(page.locator('#camp-results')).toContainText('Campsite providers are busy');
  await expect(page.locator('#camp-search-links').getByRole('link',{name:'Google Maps'})).toBeVisible();
  await page.route('**/api/campsites/search?*',r => r.fulfill({json:{campsites:[],warnings:[]}}));
  await page.locator('#camp-form').getByRole('button',{name:'Find campsites'}).click();
  await expect(page.locator('#camp-results')).toContainText('No campsites found');
});

test('Park4Night sources, ratings, overnight filters and saved choice',async ({page}) => {
  await fixtures(page);await newTrip(page);
  await page.locator('#add-place').click();await choosePlace(page,'Nice');
  const camp = {id:'park4night/55',name:'Sunny Park4Night Camping',latitude:43.7,longitude:7.27,distanceKm:1,type:'camp_site',website:null,phone:null,facilities:['Showers'],source:'Park4Night',sourceUrl:'https://park4night.com/en/place/55',rating:4.5,reviewCount:12,otherSources:[{name:'OpenStreetMap',url:'https://www.openstreetmap.org/way/123'}]};
  await page.route('**/api/campsites/search?*',r => r.fulfill({json:{campsites:[camp,{...camp,id:'park4night/56',name:'Coast parking',type:'overnight_parking',category:'Parking day/night',sourceUrl:'https://park4night.com/en/place/56',otherSources:[]}],warnings:['One provider is busy; available results are shown.']}}));
  await page.locator('.camp-button').click();
  await expect(page.locator('.camp-card')).toHaveCount(1);
  await expect(page.locator('.camp-rating')).toHaveText('★ 4.5/5 · 12 reviews');
  await expect(page.locator('.provider-warning')).toContainText('One provider is busy');
  await expect(page.locator('.camp-card').getByRole('link',{name:'Park4Night'})).toHaveAttribute('href','https://park4night.com/en/place/55');
  await expect(page.locator('.camp-card').getByRole('link',{name:'OpenStreetMap'})).toHaveAttribute('href','https://www.openstreetmap.org/way/123');
  await page.locator('#camp-type').selectOption('other');await expect(page.locator('.camp-card h3')).toHaveText('Coast parking');
  await page.locator('#camp-type').selectOption('any');await expect(page.locator('.camp-card')).toHaveCount(2);
  await page.locator('#camp-source').selectOption('OpenStreetMap');await expect(page.locator('.camp-card')).toHaveCount(1);
  await page.locator('#camp-source').selectOption('Park4Night');await expect(page.locator('.camp-card')).toHaveCount(2);
  await page.locator('#camp-type').selectOption('camp_site');
  await page.screenshot({path:'../../TestResults/park4night-search.png',fullPage:true});
  await page.getByRole('button',{name:'Stay here',exact:true}).click();
  await page.locator('[data-close="camp-dialog"]').click();
  await page.locator('#save-trip').click();await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await page.reload();await expect(page.locator('.selected-camp')).toContainText('Sunny Park4Night Camping');
});


test('trip dates can be created, edited, validated and cleared',async ({page}) => {
  await fixtures(page); await newTrip(page);
  // Reopening settings must wait for a slow save instead of dropping the click.
  await page.route('**/api/trips/*',async route => {
    if (route.request().method() === 'PUT') await new Promise(resolve => setTimeout(resolve,200));
    await route.continue();
  });
  await page.locator('#trip-settings').click();
  await expect(page.locator('#trip-date')).toHaveValue('2027-04-24');
  await page.locator('#trip-end-date').fill('2027-04-23');
  await page.locator('#trip-form').getByRole('button',{name:'Save trip',exact:true}).click();
  await expect(page.locator('#trip-dialog')).toBeVisible();
  expect(await page.locator('#trip-end-date').evaluate(el => el.validity.valid)).toBe(false);
  await page.locator('#trip-end-date').fill('2027-05-08');
  await page.locator('#trip-form').getByRole('button',{name:'Save trip',exact:true}).click();
  await expect(page.locator('#trip-dialog')).toBeHidden();
  await expect(page.locator('#summary-end')).toContainText('2027');
  await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await page.reload();
  await page.locator('#trip-settings').click();
  await expect(page.locator('#trip-date')).toHaveValue('2027-04-24');
  await expect(page.locator('#trip-end-date')).toHaveValue('2027-05-08');
  await page.locator('#trip-date').fill('2027-05-08');
  await page.locator('#trip-form').getByRole('button',{name:'Save trip',exact:true}).click();
  await expect(page.locator('#trip-dialog')).toBeHidden();
  await page.locator('#trip-settings').click();
  await page.locator('#trip-date').fill(''); await page.locator('#trip-end-date').fill('');
  await page.locator('#trip-form').getByRole('button',{name:'Save trip',exact:true}).click();
  await expect(page.locator('#summary-date')).toHaveText('Start date to be decided');
  await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await page.reload(); await page.locator('#trip-settings').click();
  await expect(page.locator('#trip-date')).toHaveValue('');
  await expect(page.locator('#trip-end-date')).toHaveValue('');
});


test('round trip draws and counts the return leg to the shared start and finish',async ({page}) => {
  await fixtures(page); await newTrip(page);
  const requests=[];
  await page.route('**/api/route',r => {
    const {points}=r.request().postDataJSON(); requests.push(points);
    const legs=points.slice(1).map((p,i) => ({distanceKm:i===points.length-2 ? 175 : 100,durationHours:2,coordinates:[[points[i].latitude,points[i].longitude],[p.latitude,p.longitude]],midpoint:p}));
    return r.fulfill({json:{distanceKm:legs.reduce((sum,l)=>sum+l.distanceKm,0),durationHours:2*legs.length,coordinates:points.map(p=>[p.latitude,p.longitude]),legs}});
  });
  await page.locator('#set-start').click(); await choosePlace(page,'Ermelo');
  await page.locator('#add-place').click(); await choosePlace(page,'Nice');
  await expect(page.locator('#summary-distance')).toHaveText('175 km');
  await page.locator('#return-home').click();
  await expect(page.locator('#summary-distance')).toHaveText('275 km');
  expect(requests.at(-1)).toEqual([places.Ermelo,places.Nice,places.Ermelo].map(({latitude,longitude})=>({latitude,longitude})));
  await expect(page.locator('#map .route-leg')).toHaveCount(2);
  await expect(page.locator('#map .route-final')).toHaveAttribute('stroke-dasharray','10,8');
  await expect(page.locator('#map .map-end')).toHaveText('S/F');
  await expect(page.locator('#map-finish-label')).toHaveText('Return to start');
  await expect(page.locator('.drive-leg').last()).toContainText('175 km');
  await expect(page.locator('.drive-leg').last()).toContainText('Nice → Ermelo');
  await page.locator('#save-trip').click(); await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await page.reload();
  await expect(page.locator('#summary-distance')).toHaveText('275 km');
  await expect(page.locator('#map .route-final')).toHaveCount(1);
  await page.locator('#map .route-final').dispatchEvent('click');
  await expect(page.locator('#map-leg-title')).toHaveText('Nice → Ermelo');
  await expect(page.locator('#map-leg-distance')).toContainText('175 km');
  await page.locator('#map-leg-insert').click();
  await expect(page.locator('#insert-description')).toContainText('Nice → Ermelo · 175 km');
});


test('selected legs keep the entire route visible with keyboard and mobile support',async ({page}) => {
  async function expectFullRoute() {
    await expect(page.locator('#map .route-leg')).toHaveCount(3);
    for (const path of await page.locator('#map .route-leg').all())
      await expect(path).toHaveAttribute('stroke-opacity','1');
    await expect.poll(() => page.locator('#map').evaluate(el => {
      const map = el.getBoundingClientRect();
      return [...el.querySelectorAll('.route-leg')].every(path => {
        const r = path.getBoundingClientRect();
        return r.left >= map.left && r.right <= map.right && r.top >= map.top && r.bottom <= map.bottom;
      });
    })).toBe(true);
  }
  await fixtures(page); await newTrip(page);
  await page.locator('#set-start').click(); await choosePlace(page,'Ermelo');
  await page.locator('#add-place').click(); await choosePlace(page,'Milan');
  await page.locator('#add-place').click(); await choosePlace(page,'Nice');
  await page.locator('#return-home').click();
  await expect(page.locator('#summary-distance')).toHaveText('300 km');
  const distance = page.locator('[data-focus-leg="2"]');
  await distance.click();
  await expect(distance).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#map .route-selected')).toHaveCount(1);
  await expect(page.locator('#map .route-final')).toHaveAttribute('stroke','#7535bf');
  await expect(page.locator('#map-leg-title')).toHaveText('Nice → Ermelo');
  await expect(page.locator('#map-leg-distance')).toHaveText('100 km · 1h 30m');
  await expect(page.locator('#insert-dialog')).toBeHidden();
  await expectFullRoute();
  await page.screenshot({path:'../../TestResults/selected-return-leg.png',fullPage:true});
  await page.locator('[data-focus-leg="0"]').focus(); await page.keyboard.press('Enter');
  await expect(page.locator('#map-leg-title')).toHaveText('Ermelo → Milan');
  await expect(distance).toHaveAttribute('aria-pressed','false');
  await expectFullRoute();
  await expect(page.locator('#map .route-final')).toHaveAttribute('stroke-opacity','1');
  await expect(page.locator('#map .route-selected')).toHaveCount(1);
  await page.locator('#clear-leg-selection').click();
  await expect(page.locator('#map .route-selected')).toHaveCount(0);
  await expect(page.locator('#map-leg-selection')).toBeHidden();
  await distance.click();
  await page.locator('.stop-card').first().getByRole('button',{name:'Move Milan later'}).click();
  await expect(page.locator('#map-leg-selection')).toBeHidden();
  await expect(page.locator('#map .route-selected')).toHaveCount(0);
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator('[data-focus-leg="2"]')).toBeEnabled();
  await page.locator('[data-focus-leg="2"]').click();
  await expect(page.locator('#map-leg-selection')).toBeVisible();
  await expectFullRoute();
  // Map-line selection must preserve the full overview too.
  await page.locator('#map .route-leg').first().dispatchEvent('click');
  await expectFullRoute();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({path:'../../TestResults/selected-leg-mobile.png',fullPage:true});
});


test('camper defaults, speed edits and standard car mode persist and reroute',async ({page}) => {
  const calls=await fixtures(page); const profiles=[];
  page.on('request',r => { if (r.url().endsWith('/api/route')) profiles.push(r.postDataJSON().camper); });
  await newTrip(page);
  await page.locator('#set-start').click(); await choosePlace(page,'Ermelo');
  await page.locator('#set-end').click(); await choosePlace(page,'Nice');
  await expect(page.locator('#summary-distance')).toHaveText('100 km');
  expect(profiles.at(-1)).toEqual({lengthM:7.48,widthM:2.3,heightM:2.98,weightKg:3500,maxSpeedKmh:120});
  await page.locator('#trip-settings').click();
  await expect(page.locator('#camper-routing')).toBeChecked();
  await expect(page.locator('#camper-speed')).toHaveValue('120');
  await expect(page.locator('#routing-status')).toContainText('API key missing');
  const before=calls();
  await page.locator('#camper-speed').fill('100');
  await page.locator('#trip-form').getByRole('button',{name:'Save trip',exact:true}).click();
  await expect.poll(calls).toBeGreaterThan(before);
  expect(profiles.at(-1).maxSpeedKmh).toBe(100);
  await expect(page.locator('#route-note')).toContainText('speed ceiling 100');
  await page.reload(); await page.locator('#trip-settings').click();
  await expect(page.locator('#camper-speed')).toHaveValue('100');
  await expect(page.locator('#camper-length')).toHaveValue('7.48');
  await page.locator('#camper-routing').uncheck();
  await expect(page.locator('#camper-fields')).toBeHidden();
  await page.locator('#trip-form').getByRole('button',{name:'Save trip',exact:true}).click();
  await expect.poll(()=>profiles.at(-1)).toBe(null);
  await expect(page.locator('#route-note')).toContainText('standard car');
  await page.reload(); await page.locator('#trip-settings').click();
  await expect(page.locator('#camper-routing')).not.toBeChecked();
  await page.setViewportSize({width:390,height:844});
  await page.locator('#camper-routing').check();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({path:'../../TestResults/camper-settings-mobile.png',fullPage:true});
});

test('custom km and percentage stops use road position, search nearby and retain stop order',async ({page}) => {
  await fixtures(page); await newTrip(page);
  const searches=[];
  page.on('request',r => { if (r.url().includes('/api/campsites/search?')) searches.push(new URL(r.url()).searchParams); });
  await page.route('**/api/route',r => {
    const {points}=r.request().postDataJSON();
    const legs=points.slice(1).map((p,i) => ({distanceKm:600,durationHours:6,coordinates:[[points[i].latitude,points[i].longitude],[0,1],[0,1],[0,4],[p.latitude,p.longitude]],midpoint:{latitude:0,longitude:3}}));
    return r.fulfill({json:{distanceKm:600*legs.length,durationHours:6*legs.length,coordinates:legs.flatMap(l=>l.coordinates),legs}});
  });
  await page.locator('#set-start').click();
  await page.locator('.manual-place summary').click();
  await page.locator('#manual-name').fill('Start'); await page.locator('#manual-lat').fill('0'); await page.locator('#manual-lon').fill('0');
  await page.locator('#manual-form').getByRole('button',{name:'Add stop',exact:true}).click();
  await page.locator('#set-end').click();
  await page.locator('#manual-name').fill('Finish'); await page.locator('#manual-lat').fill('0'); await page.locator('#manual-lon').fill('2');
  await page.locator('#manual-form').getByRole('button',{name:'Add stop',exact:true}).click();
  await expect(page.locator('#summary-distance')).toHaveText('600 km');
  await page.locator('[data-insert-leg="0"]').click();
  await page.locator('#insert-position-unit').selectOption('km');
  await expect(page.locator('#insert-position-value')).toHaveValue('300');
  await page.locator('#insert-position-value').fill('650');
  await page.locator('#insert-position-add').click();
  await expect(page.locator('#insert-dialog')).toBeVisible();
  await expect(page.locator('.stop-card')).toHaveCount(0);
  await page.locator('#insert-position-value').fill('250');
  await expect(page.locator('#insert-position-summary')).toContainText('350 km remaining');
  await page.locator('#insert-position-camps').click();
  await expect(page.locator('#camp-dialog')).toBeVisible();
  await expect(page.locator('#camp-results')).toContainText('Sunny Coast Camping');
  expect(Number(searches.at(-1).get('latitude'))).toBeCloseTo(0,6);
  expect(Number(searches.at(-1).get('longitude'))).toBeCloseTo(2.5,6);
  await page.getByRole('button',{name:'Stay here',exact:true}).click();
  await page.locator('[data-close="camp-dialog"]').click();
  await expect(page.locator('.stop-card h3')).toHaveText('Travel stop (250 km)');
  await expect(page.locator('#summary-distance')).toHaveText('1,200 km');
  // Add a percentage stop on the final leg, preserving the first campsite.
  await page.locator('[data-insert-leg="1"]').click();
  await page.locator('#insert-position-value').fill('70');
  await expect(page.locator('#insert-position-summary')).toContainText('420 km');
  await page.locator('#insert-position-unit').selectOption('km');
  await expect(page.locator('#insert-position-value')).toHaveValue('420');
  await page.locator('#insert-position-unit').selectOption('percent');
  await expect(page.locator('#insert-position-value')).toHaveValue('70');
  await page.locator('#insert-position-add').click();
  await expect(page.locator('.stop-card h3')).toHaveText(['Travel stop (250 km)','Travel stop (70%)']);
  await expect(page.locator('.nights-control input').last()).toHaveValue('0');
  await page.locator('#save-trip').click(); await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await page.reload();
  await expect(page.locator('.stop-card h3')).toHaveText(['Travel stop (250 km)','Travel stop (70%)']);
  await expect(page.locator('.selected-camp')).toContainText('Sunny Coast Camping');
  await expect(page.locator('#end-label')).toHaveText('Finish');
  await expect(page.locator('#summary-distance')).toHaveText('1,800 km');
  await page.setViewportSize({width:390,height:844});
  await page.locator('[data-insert-leg="2"]').click();
  await expect(page.locator('#insert-position-value')).toHaveValue('50');
  expect(await page.locator('#insert-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await page.screenshot({path:'../../TestResults/custom-route-position-mobile.png',fullPage:true});
});

test('add ferry times, keep driving legs visible, save and edit on mobile',async ({page}) => {
  const errors=[];page.on('pageerror',e => errors.push(e.message));
  await fixtures(page);
  let requestedFerries=[];
  await page.route('**/api/route',r => {
    const {points,ferries=[]}=r.request().postDataJSON();requestedFerries=ferries;
    const legs=points.slice(1).map((p,i) => {
      const ferry=ferries.find(f => f.index===i);
      return {distanceKm:ferry ? 0 : 100,durationHours:ferry ? ferry.departure ? (new Date(ferry.arrival)-new Date(ferry.departure))/3600000 : 0 : 1.5,mode:ferry ? 'ferry' : 'driving',coordinates:[[points[i].latitude,points[i].longitude],[p.latitude,p.longitude]],midpoint:points[i]};
    });
    return r.fulfill({json:{distanceKm:legs.reduce((s,l) => s+l.distanceKm,0),durationHours:legs.filter(l => l.mode==='driving').length*1.5,ferryHours:legs.filter(l => l.mode==='ferry').reduce((s,l) => s+l.durationHours,0),checkInHours:ferries.reduce((s,f) => s+f.checkInMinutes/60,0),unscheduledFerries:ferries.filter(f => !f.departure).length,coordinates:points.map(p => [p.latitude,p.longitude]),legs}});
  });
  await newTrip(page);
  await page.locator('#set-start').click();await choosePlace(page,'Ermelo');
  await page.locator('#set-end').click();await choosePlace(page,'Ermelo');
  // Use existing deterministic place fixtures as port coordinates; labels are editable.
  await page.locator('#add-place').click();await choosePlace(page,'Milan');
  await page.locator('#add-place').click();await choosePlace(page,'Nice');
  await expect(page.locator('#summary-distance')).toHaveText('300 km');
  await page.locator('[data-ferry-leg="1"]').click();
  await expect(page.locator('#ferry-fields')).toBeHidden();
  await page.locator('#ferry-mode').selectOption('ferry');
  await page.locator('#ferry-departure').fill('2027-04-26T14:00');
  await page.locator('#ferry-arrival').fill('2027-04-25T10:00');
  await page.locator('#ferry-form').getByRole('button',{name:'Apply',exact:true}).click();
  await expect(page.locator('#ferry-error')).toContainText('arrival after departure');
  await page.locator('#ferry-arrival').fill('2027-04-27T10:00');
  await page.locator('#ferry-fields summary').click();
  await page.locator('#ferry-checkin').fill('90');
  await page.locator('#ferry-booking').fill('NORWAY-123');
  await page.locator('#ferry-form').getByRole('button',{name:'Apply',exact:true}).click();
  await expect(page.locator('#summary-distance')).toHaveText('200 km');
  await expect(page.locator('#summary-duration')).toContainText('20h sailing');
  await expect(page.locator('#summary-duration')).toContainText('1h 30m check-in');
  await expect(page.locator('.route-leg')).toHaveCount(3);
  await expect(page.locator('.route-ferry')).toHaveCount(1);
  await expect(page.locator('[data-insert-leg="1"]')).toBeDisabled();
  expect(requestedFerries).toHaveLength(1);expect(requestedFerries[0].index).toBe(1);
  await page.locator('[data-focus-leg="1"]').click();
  await expect(page.locator('.route-leg')).toHaveCount(3);
  await expect(page.locator('.route-selected')).toHaveCount(1);
  await expect(page.locator('#map-leg-insert')).toBeHidden();
  await expect(page.locator('.stop-card').last().locator('.stop-date')).toContainText('27');
  await page.locator('#save-trip').click();await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await page.reload();
  await expect(page.locator('#summary-distance')).toHaveText('200 km');
  await page.setViewportSize({width:390,height:844});
  await page.locator('[data-ferry-leg="1"]').click();
  await expect(page.locator('#ferry-booking')).toHaveValue('NORWAY-123');
  await expect(page.locator('#ferry-departure')).toHaveValue('2027-04-26T14:00');
  await page.screenshot({path:'../../TestResults/ferry-mobile.png',fullPage:true});
  expect(await page.evaluate(() => document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.locator('#ferry-mode').selectOption('driving');
  await page.locator('#ferry-form').getByRole('button',{name:'Apply',exact:true}).click();
  await expect(page.locator('#summary-distance')).toHaveText('300 km');
  await expect(page.locator('.route-ferry')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('ferry without schedule can be saved before booking',async ({page}) => {
  await fixtures(page);await newTrip(page);
  await page.locator('#set-start').click();await choosePlace(page,'Ermelo');
  await page.locator('#set-end').click();await choosePlace(page,'Nice');
  // Exercise the real ferry-only routing endpoint: no provider or TomTom key needed.
  await page.unroute('**/api/route');
  await page.locator('[data-ferry-leg="0"]').click();
  await page.locator('#ferry-mode').selectOption('ferry');
  await page.locator('#ferry-form').getByRole('button',{name:'Apply',exact:true}).click();
  await expect(page.locator('#summary-distance')).toHaveText('0 km');
  await expect(page.locator('#summary-duration')).toContainText('ferry times missing');
  await expect(page.locator('.leg-distance')).toContainText('Add times');
  await page.locator('#save-trip').click();await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await page.reload();
  await expect(page.locator('#summary-distance')).toHaveText('0 km');
  await expect(page.locator('.route-ferry')).toHaveCount(1);
});

test('compare route alternatives, keep selected geometry and show official vignette evidence',async ({page}) => {
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await fixtures(page);
  let comparisons=0,preferences;
  const option=(points,alternative,country) => {
    const coordinates=[[points[0].latitude,points[0].longitude],[points[0].latitude-1,points[0].longitude+alternative+1],[points[1].latitude,points[1].longitude]];
    return {distanceKm:100+alternative*10,durationHours:2+alternative*.2,coordinates,legs:[{distanceKm:100+alternative*10,durationHours:2+alternative*.2,coordinates,midpoint:{latitude:coordinates[1][0],longitude:coordinates[1][1]}}],sections:[{type:'COUNTRY',countryCode:country},{type:'TOLL_VIGNETTE',countryCode:country},{type:'TOLL'}]};
  };
  await page.route('**/api/route-options',r=>{
    const input=r.request().postDataJSON();comparisons++;preferences=input.preferences;
    return r.fulfill({json:[option(input.points,0,'AUT'),option(input.points,1,'CHE'),option(input.points,2,'AUT')]});
  });
  await page.route('**/api/route',r=>{
    const {points,choices=[]}=r.request().postDataJSON();
    const routes=points.slice(1).map((_,i)=>option(points.slice(i,i+2),choices.find(c=>c.index===i)?.preferences.alternative ?? 0,choices.some(c=>c.preferences.alternative===1) ? 'CHE' : 'AUT'));
    return r.fulfill({json:{distanceKm:routes.reduce((s,v)=>s+v.distanceKm,0),durationHours:routes.reduce((s,v)=>s+v.durationHours,0),coordinates:routes.flatMap(v=>v.coordinates),legs:routes.flatMap(v=>v.legs),sections:routes.flatMap(v=>v.sections)}});
  });
  await newTrip(page);
  await page.locator('#set-start').click();await choosePlace(page,'Ermelo');
  await page.locator('#set-end').click();await choosePlace(page,'Ermelo');
  await page.locator('#add-place').click();await choosePlace(page,'Milan');
  await expect(page.locator('#summary-distance')).toHaveText('200 km');
  await page.locator('[data-route-choices="0"]').click();
  await expect(page.locator('.route-option')).toHaveCount(3);
  await expect(page.locator('.route-option').nth(1)).toContainText('Switzerland');
  await page.locator('#route-optimization').selectOption('shortest');
  await page.locator('#route-avoid-tolls').check();
  await expect(page.locator('.route-option')).toHaveCount(0);
  await page.locator('#route-compare').click();
  await expect(page.locator('.route-option')).toHaveCount(3);
  expect(preferences.optimization).toBe('shortest');expect(preferences.avoidTolls).toBe(true);
  await page.locator('[data-use-route="1"]').click();
  await expect(page.locator('#summary-distance')).toHaveText('210 km');
  await expect(page.locator('.route-leg')).toHaveCount(2);
  await page.locator('[data-focus-leg="0"]').click();
  await expect(page.locator('.route-selected')).toHaveCount(1);
  await expect(page.locator('.route-leg')).toHaveCount(2);
  await page.locator('#travel-info summary').click();
  await expect(page.locator('#travel-evidence')).toContainText('Vignette roads: Switzerland');
  await expect(page.locator('#travel-countries')).toContainText('Swiss government rules');
  await expect(page.locator('#travel-countries')).not.toContainText('ASFINAG');
  await page.locator('#save-trip').click();await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await page.reload();await expect(page.locator('#summary-distance')).toHaveText('210 km');
  await expect(page.locator('[data-route-choices="0"]')).toHaveText('Route chosen ▾');
  await page.setViewportSize({width:390,height:844});
  await page.locator('[data-route-choices="0"]').click();
  await expect(page.locator('#route-optimization')).toHaveValue('shortest');
  await expect(page.locator('#route-avoid-tolls')).toBeChecked();
  await expect(page.locator('.route-option')).toHaveCount(3);
  await page.screenshot({path:'../../TestResults/route-options-mobile.png',fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.locator('#route-reset').click();await expect(page.locator('#summary-distance')).toHaveText('200 km');
  expect(comparisons).toBe(3);expect(errors).toEqual([]);
});

test('unknown road-charge data is explicit and country guides can be checked manually',async ({page})=>{
  await fixtures(page);await newTrip(page);
  await page.locator('#set-start').click();await choosePlace(page,'Ermelo');
  await page.locator('#set-end').click();await choosePlace(page,'Nice');
  await expect(page.locator('#summary-distance')).toHaveText('100 km');
  await page.locator('#travel-info summary').click();
  await expect(page.locator('#travel-evidence')).toContainText('data unavailable');
  await page.locator('#travel-manual').selectOption('AUT');
  await expect(page.locator('#travel-countries')).toContainText('Manual country check');
  await expect(page.locator('#travel-countries')).toContainText('Brenner A13');
  await expect(page.locator('#travel-scope')).toContainText('2026-12-12');
  // Comparisons fail visibly; no fake alternatives or automatic route change.
  await page.route('**/api/route-options',r=>r.fulfill({status:503,json:{detail:'Routing provider is unavailable'}}));
  await page.locator('[data-route-choices="0"]').click();
  await expect(page.locator('#route-results')).toContainText('Routing provider is unavailable');
  await expect(page.locator('.route-option')).toHaveCount(0);
});

test('tentative places stay visible, preserve details and can return to the route; map expands',async ({page})=>{
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await fixtures(page);
  let requestedPoints=[];page.on('request',r=>{if(r.url().endsWith('/api/route')) requestedPoints=r.postDataJSON().points;});
  await newTrip(page);
  await page.locator('#set-start').click();await choosePlace(page,'Ermelo');
  await page.locator('#set-end').click();await choosePlace(page,'Ermelo');
  await page.locator('#add-place').click();await choosePlace(page,'Milan');
  await page.locator('#add-place').click();await choosePlace(page,'Nice');
  await expect(page.locator('#summary-distance')).toHaveText('300 km');
  await page.locator('.stop-notes').first().fill('Keep this idea for later');
  await page.locator('.nights-control input').first().fill('4');
  await page.locator('.nights-control input').first().press('Tab');
  await page.locator('.camp-button').first().click();
  await page.getByRole('button',{name:'Stay here',exact:true}).click();
  await page.locator('[data-close="camp-dialog"]').click();
  await expect(page.locator('#summary-nights')).toHaveText('5');
  await page.getByRole('button',{name:'Make Milan tentative',exact:true}).click();
  await expect(page.locator('#summary-distance')).toHaveText('200 km');
  await expect(page.locator('#summary-nights')).toHaveText('1');
  await expect(page.locator('#summary-stops')).toHaveText('1');
  await expect(page.locator('#summary-stops-label')).toContainText('1 tentative');
  await expect(page.locator('.tentative-stop')).toHaveCount(1);
  await expect(page.locator('.tentative-stop .stop-date')).toHaveText('Tentative · Not on route');
  await expect(page.locator('.map-tentative')).toHaveCount(1);
  expect(requestedPoints.some(p=>p.latitude===places.Milan.latitude)).toBe(false);
  await expect(page.locator('.drive-leg')).toHaveCount(2);
  await page.locator('#save-trip').click();await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await page.reload();await expect(page.locator('#summary-distance')).toHaveText('200 km');
  await expect(page.locator('.tentative-stop .stop-notes')).toHaveValue('Keep this idea for later');
  await expect(page.locator('.tentative-stop .selected-camp')).toContainText('Sunny Coast Camping');
  await expect(page.locator('.tentative-stop .nights-control input')).toHaveValue('4');
  await page.locator('#expand-map').click();
  await expect(page.locator('#expand-map')).toHaveAttribute('aria-expanded','true');
  await expect(page.locator('#map-panel')).toHaveClass(/map-expanded/);
  await expect(page.locator('.route-leg')).toHaveCount(2);
  await expect(page.locator('.map-tentative')).toHaveCount(1);
  const mapSize=await page.locator('#map').boundingBox();expect(mapSize.height).toBeGreaterThan(600);
  await page.locator('.map-end').click();await expect(page.locator('#place-dialog')).toBeVisible();
  await page.locator('[data-close="place-dialog"]').click();
  await page.screenshot({path:'../../TestResults/expanded-map-desktop.png',fullPage:false});
  await page.locator('#expand-map').click();await expect(page.locator('#expand-map')).toHaveAttribute('aria-expanded','false');
  await page.getByRole('button',{name:'Include Milan in route',exact:true}).click();
  await expect(page.locator('#summary-distance')).toHaveText('300 km');await expect(page.locator('#summary-nights')).toHaveText('5');
  await expect(page.locator('.map-tentative')).toHaveCount(0);expect(errors).toEqual([]);
});

test('all tentative places remain on the mobile map; fullscreen fallback closes with Escape',async ({page})=>{
  await fixtures(page);await newTrip(page);
  await page.locator('#add-place').click();await choosePlace(page,'Nice');
  await page.getByRole('button',{name:'Make Nice tentative',exact:true}).click();
  await expect(page.locator('.map-tentative')).toHaveCount(1);
  await expect(page.locator('.drive-leg')).toHaveCount(0);await expect(page.locator('#calculate-route')).toBeDisabled();
  await expect(page.locator('#summary-nights')).toHaveText('0');
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>{document.documentElement.requestFullscreen=undefined;});
  await page.locator('#expand-map').click();await expect(page.locator('#map-panel')).toHaveClass(/map-expanded/);
  const box=await page.locator('#map-panel').boundingBox();expect(box.width).toBe(390);expect(box.height).toBe(844);
  await page.screenshot({path:'../../TestResults/expanded-map-mobile.png',fullPage:false});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.keyboard.press('Escape');await expect(page.locator('#map-panel')).not.toHaveClass(/map-expanded/);
  await expect(page.locator('#expand-map')).toBeFocused();
  await page.getByRole('button',{name:'Include Nice in route',exact:true}).click();await expect(page.locator('.tentative-stop')).toHaveCount(0);
});

test('new pages bypass stale unversioned scripts so tentative and fullscreen controls work together',async ({page})=>{
  await fixtures(page);
  // Model an old cached asset: new HTML must not request these unversioned URLs.
  await page.route(/\/app\.js$/,r=>r.fulfill({contentType:'text/javascript',body:'window.usedOldApp=true;'}));
  await page.route(/\/planner\.mjs$/,r=>r.fulfill({contentType:'text/javascript',body:'window.usedOldPlanner=true;export const old=true;'}));
  await newTrip(page);
  const appSource=await page.locator('script[src*="/app.js"]').getAttribute('src');
  expect(appSource).toMatch(/\/app\.js\?v=[0-9a-f]{16}$/);
  await page.locator('#add-place').click();await choosePlace(page,'Nice');
  await page.getByRole('button',{name:'Make Nice tentative',exact:true}).click();
  await expect(page.locator('.map-tentative')).toHaveCount(1);
  await page.locator('#expand-map').click();await expect(page.locator('#map-panel')).toHaveClass(/map-expanded/);
  await page.locator('#expand-map').click();await expect(page.locator('#map-panel')).not.toHaveClass(/map-expanded/);
  expect(await page.evaluate(()=>!!window.usedOldApp || !!window.usedOldPlanner)).toBe(false);
});

test('search a camping by name rather than only filtering the initial nearby list',async ({page})=>{
  await fixtures(page);await newTrip(page);
  await page.locator('#add-place').click();await choosePlace(page,'Nice');
  let received='';
  await page.route('**/api/campsites/search?*',r=>{
    const q=new URL(r.request().url()).searchParams.get('q');received=q ?? '';
    return r.fulfill({json:{campsites:q ? [{id:'way/43578192',name:'Falkensteiner Camping Wörthersee',latitude:46.6179776,longitude:14.2573604,distanceKm:1,type:'camp_site',facilities:[],source:'OpenStreetMap',aliases:['Campingplatz Klagenfurt am Wörthersee'],website:'https://www.falkensteinercamping.com/woerthersee'}] : [],warnings:[]}});
  });
  await page.locator('.camp-button').click();await expect(page.locator('#camp-results')).toContainText('No campsites found');
  await page.locator('#camp-name-filter').fill('Falkensteiner Camping Worthersee');
  await page.locator('#camp-name-form').getByRole('button',{name:'Search by name',exact:true}).click();
  await expect(page.locator('.camp-card')).toContainText('Falkensteiner Camping Wörthersee');
  await expect(page.locator('.camp-card')).toContainText('Also listed as: Campingplatz Klagenfurt');
  expect(received).toBe('Falkensteiner Camping Worthersee');
  await page.getByRole('button',{name:'Stay here',exact:true}).click();
  await page.locator('[data-close="camp-dialog"]').click();
  await page.locator('#save-trip').click();await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await page.reload();await expect(page.locator('.selected-camp')).toContainText('Falkensteiner Camping Wörthersee');
});

test('tentative names appear only on click while all markers and the route stay visible',async ({page})=>{
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await fixtures(page);await newTrip(page);
  await page.locator('#set-start').click();await choosePlace(page,'Ermelo');
  await page.locator('#set-end').click();await choosePlace(page,'Nice');
  await page.locator('#add-place').click();await choosePlace(page,'Milan');
  await expect(page.locator('#summary-distance')).toHaveText('200 km');
  await page.locator('.map-stop[title="Milan"]').click();
  await expect(page.locator('.map-place-popup')).toContainText('Opgenomen in route');
  await page.locator('.map-place-popup').getByRole('button',{name:'Voorlopig maken',exact:true}).click();
  await expect(page.locator('#summary-distance')).toHaveText('100 km');
  await page.locator('#import-concepts').click();
  await page.locator('#concept-input').fill(JSON.stringify({concepts:[places.Annecy,{name:'Innsbruck',latitude:47.27,longitude:11.4},{name:'Salzburg',latitude:47.8,longitude:13}]}));
  await page.locator('#concept-add').click();await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await expect(page.locator('.map-tentative')).toHaveCount(4);
  await expect(page.locator('.map-tentative-label')).toHaveCount(0);
  await expect(page.locator('.map-place-popup')).toHaveCount(0);
  const milan=page.locator('.map-tentative[aria-label="Voorlopig · Milan"]');
  await expect(milan).toHaveJSProperty('title','');
  await milan.hover();await expect(page.locator('.leaflet-tooltip')).toHaveCount(0);
  await milan.click();await expect(page.locator('.map-place-popup strong')).toHaveText('Milan');
  await expect(page.locator('.map-place-popup')).toContainText('Voorlopig · Niet in route');
  await page.locator('.leaflet-popup-close-button').click();
  await page.locator('.map-tentative[aria-label="Voorlopig · Annecy"]').click();
  await expect(page.locator('.map-place-popup')).toHaveCount(1);await expect(page.locator('.map-place-popup strong')).toHaveText('Annecy');
  await page.locator('.leaflet-popup-close-button').click();await expect(page.locator('.map-place-popup')).toHaveCount(0);
  await page.setViewportSize({width:390,height:844});
  await page.locator('#expand-map').click();
  await expect(page.locator('.map-tentative')).toHaveCount(4);await expect(page.locator('.map-tentative-label')).toHaveCount(0);
  await page.screenshot({path:'../../TestResults/tentative-map-click-mobile.png',fullPage:false});
  await milan.click();await expect(page.locator('.map-place-popup strong')).toHaveText('Milan');
  await page.locator('.map-place-popup').getByRole('button',{name:'Opnemen in route',exact:true}).click();
  await expect(page.locator('#summary-distance')).toHaveText('200 km');
  await expect(page.locator('.map-tentative')).toHaveCount(3);await expect(page.locator('.route-leg')).toHaveCount(2);
  await page.locator('#expand-map').click();expect(errors).toEqual([]);
});

test('bulk AI import appends tentative places, websites and notes without changing route',async ({page})=>{
  const calls=await fixtures(page);await newTrip(page);
  await page.locator('#set-start').click();await choosePlace(page,'Ermelo');
  await page.locator('#set-end').click();await choosePlace(page,'Nice');
  await expect(page.locator('#summary-distance')).toHaveText('100 km');
  await page.locator('#save-trip').click();await expect(page.locator('#save-state')).toHaveText('All changes saved');
  const before=calls();let placeCalls=0;page.on('request',r=>{if(r.url().includes('/api/places?'))placeCalls++;});
  await page.locator('#import-concepts').click();
  await page.locator('#concept-input').fill(JSON.stringify({concepts:[{...places.Annecy,website:'https://example.com/lake',notes:'Swim here',isTentative:false,nights:8},{...places.Milan,website:'https://example.com/milan'}]}));
  await expect(page.locator('#concept-dialog input[type=checkbox]')).toHaveCount(0);
  await page.locator('#concept-add').click();await expect(page.locator('#concept-dialog')).not.toBeVisible();
  await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await expect(page.locator('.tentative-stop')).toHaveCount(2);await expect(page.locator('#summary-distance')).toHaveText('100 km');
  expect(calls()).toBe(before);expect(placeCalls).toBe(0);
  await page.reload();await expect(page.locator('.tentative-stop')).toHaveCount(2);
  const card=page.locator('.stop-card').filter({hasText:'Annecy'});
  await expect(card.locator('.stop-notes')).toHaveValue('Swim here');await expect(card.locator('.nights-control input')).toHaveValue('0');
  await expect(card.locator('.stop-website a')).toHaveAttribute('href','https://example.com/lake');
  await card.getByRole('button',{name:'Website wijzigen'}).click();await page.locator('#place-website').fill('https://example.com/updated');
  await page.locator('#place-website-save').click();await page.locator('#save-trip').click();await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await page.reload();await expect(page.locator('.stop-card').filter({hasText:'Annecy'}).locator('.stop-website a')).toHaveAttribute('href','https://example.com/updated');
});

test('direct name import retains every idea and resolves missing locations later',async ({page})=>{
  await fixtures(page);await newTrip(page);await page.locator('#import-concepts').click();
  await page.locator('#concept-input').fill('{bad}');await page.locator('#concept-add').click();await expect(page.locator('#concept-error')).toContainText('Ongeldige JSON');await expect(page.locator('.stop-card')).toHaveCount(0);
  await page.locator('#concept-input').fill('Annecy\nUnknown');await page.locator('#concept-add').click();
  await expect(page.locator('#concept-dialog')).not.toBeVisible();await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await expect(page.locator('.tentative-stop')).toHaveCount(2);await expect(page.locator('.map-stop')).toHaveCount(1);
  await page.reload();await expect(page.locator('.tentative-stop')).toHaveCount(2);
  const unknown=page.locator('.stop-card').filter({hasText:'Unknown'});await expect(unknown).toContainText('Locatie nog bepalen');
  await unknown.locator('.tentative-toggle').click();await choosePlace(page,'Nice');
  await expect(page.locator('.tentative-stop')).toHaveCount(2);await expect(page.locator('.map-stop')).toHaveCount(2);
  await page.locator('#save-trip').click();await expect(page.locator('#save-state')).toHaveText('All changes saved');
});

test('website editing retains the campsite and supports start and finish links',async ({page})=>{
  const calls=await fixtures(page);await newTrip(page);
  await page.locator('#set-start').click();await page.locator('#place-website').fill('https://example.com/start');await choosePlace(page,'Ermelo');
  await page.locator('#return-home').click();await expect(page.locator('#end-website')).toHaveAttribute('href','https://example.com/start');
  await page.locator('#add-place').click();await choosePlace(page,'Nice');
  await expect(page.locator('#summary-distance')).toHaveText('200 km');
  await page.locator('.stop-card').getByRole('button',{name:'Find campsites'}).click();await page.getByRole('button',{name:'Stay here',exact:true}).click();await page.locator('[data-close="camp-dialog"]').click();
  const before=calls();await page.locator('.stop-card').getByRole('button',{name:'+ Website',exact:true}).click();
  await page.locator('#place-website').fill('javascript:alert(1)');await page.locator('#place-website-save').click();await expect(page.locator('#place-dialog')).toBeVisible();
  await page.locator('#place-website').fill('https://example.com/nice');await page.locator('#place-website-save').click();
  await expect(page.locator('.selected-camp')).toContainText('Sunny Coast Camping');await expect(page.locator('.stop-website a')).toHaveAttribute('href','https://example.com/nice');expect(calls()).toBe(before);
  await page.locator('#save-trip').click();await expect(page.locator('#save-state')).toHaveText('All changes saved');await page.reload();await expect(page.locator('.selected-camp')).toContainText('Sunny Coast Camping');
  await page.locator('.stop-card').getByRole('button',{name:'Website wijzigen'}).click();await page.locator('#place-website').fill('');await page.locator('#place-website-save').click();await expect(page.locator('.stop-website a')).toHaveCount(0);
});

test('import failure keeps unsaved concepts for retry and the mobile dialog fits',async ({page})=>{
  await fixtures(page);await newTrip(page);await page.setViewportSize({width:390,height:844});
  await page.locator('#import-concepts').click();await page.locator('#concept-input').fill(JSON.stringify([{...places.Annecy,notes:'Lake day',website:'https://example.com'}]));
  await expect(page.locator('#concept-dialog input[type=checkbox]')).toHaveCount(0);
  const bounds=await page.locator('#concept-dialog').boundingBox();expect(bounds.x).toBeGreaterThanOrEqual(0);expect(bounds.x+bounds.width).toBeLessThanOrEqual(391);
  await page.screenshot({path:'../../TestResults/concept-import-mobile.png'});
  await page.route('**/api/trips/*',async r=>r.request().method()==='PUT' ? r.fulfill({status:503,json:{detail:'Storage unavailable'}}) : r.continue());
  await page.locator('#concept-add').click();await expect(page.locator('#toast')).toContainText('Storage unavailable');await expect(page.locator('#save-state')).toHaveText('Unsaved changes');await expect(page.locator('.tentative-stop')).toHaveCount(1);
  await page.unroute('**/api/trips/*');await page.locator('#save-trip').click();await expect(page.locator('#save-state')).toHaveText('All changes saved');await page.reload();await expect(page.locator('.tentative-stop')).toHaveCount(1);
});

test('ambiguous and unavailable geocoding never block importing all concepts',async ({page})=>{
  await fixtures(page);await newTrip(page);
  await page.route('**/api/places?*',r=>new URL(r.request().url()).searchParams.get('q')==='Ambiguous' ? r.fulfill({json:[places.Annecy,places.Nice]}) : r.fulfill({status:429,json:{detail:'Wait a minute'}}));
  await page.locator('#import-concepts').click();await page.locator('#concept-input').fill('Ambiguous\nLimited\nNot searched');await page.locator('#concept-add').click();
  await expect(page.locator('#concept-dialog')).not.toBeVisible();await expect(page.locator('#save-state')).toHaveText('All changes saved');
  await expect(page.locator('.tentative-stop')).toHaveCount(3);await expect(page.locator('.map-stop')).toHaveCount(0);
  await expect(page.locator('.stop-date').filter({hasText:'Locatie nog bepalen'})).toHaveCount(3);
});

test('import file needs one click and stopping lookup still adds every idea',async ({page})=>{
  await fixtures(page);await newTrip(page);
  let release;const gate=new Promise(resolve=>release=resolve);
  await page.route('**/api/places?*',async r=>{await gate;await r.fulfill({json:[places.Nice]}).catch(()=>{});});
  await page.locator('#import-concepts').click();
  await page.locator('#concept-file').setInputFiles({name:'concepts.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({concepts:[{name:'Unknown one'},{name:'Unknown two'}]}))});
  await expect(page.locator('#concept-input')).toHaveValue(/Unknown one/);await page.locator('#concept-add').click();
  await expect(page.locator('#concept-status')).toContainText('Unknown one');
  await page.locator('#concept-cancel-search').click();release();
  await expect(page.locator('#concept-dialog')).not.toBeVisible();await expect(page.locator('#save-state')).toHaveText('All changes saved');await expect(page.locator('.tentative-stop')).toHaveCount(2);
  await expect(page.locator('.map-stop')).toHaveCount(0);
});

// Keep deletion flows isolated while exercising the real authenticated persistence API.
async function isolatedTripList(page) {
  const ids=new Set();
  await page.route('**/api/trips',async r=>{
    if(r.request().method()!=='GET')return r.continue();
    const response=await r.fetch();
    await r.fulfill({response,json:(await response.json()).filter(t=>ids.has(t.id))});
  });
  return ids;
}
async function rememberTrip(page,ids) {
  await expect(page.locator('#trip-dialog')).not.toBeVisible();
  await expect(page.locator('#save-state')).toHaveText('All changes saved');
  const id=await page.evaluate(()=>localStorage.getItem('roam-trip'));ids.add(id);return id;
}
test('trip deletion from the list can be cancelled and preserves unsaved edits on another trip',async ({page})=>{
  await fixtures(page);const ids=await isolatedTripList(page);
  await newTrip(page);const firstId=await rememberTrip(page,ids), firstName=await page.locator('#trip-title').textContent();
  await newTrip(page);const secondId=await rememberTrip(page,ids), secondName=await page.locator('#trip-title').textContent();
  await page.locator('#trip-notes').fill('Keep these unsaved ideas');
  let message='';page.once('dialog',d=>{message=d.message();return d.dismiss();});
  await page.locator(`[data-delete-trip="${firstId}"]`).click();
  expect(message).toContain(firstName);await expect(page.locator('.trip-link')).toHaveCount(2);
  await expect(page.locator('#trip-title')).toHaveText(secondName);await expect(page.locator('#trip-notes')).toHaveValue('Keep these unsaved ideas');
  page.once('dialog',d=>d.accept());await page.locator(`[data-delete-trip="${firstId}"]`).click();
  await expect(page.locator(`[data-trip="${firstId}"]`)).toHaveCount(0);await expect(page.locator('#trip-title')).toHaveText(secondName);
  await expect(page.locator('#trip-notes')).toHaveValue('Keep these unsaved ideas');await expect(page.locator('#save-state')).toHaveText('Unsaved changes');
  await page.locator('#save-trip').click();await expect(page.locator('#save-state')).toHaveText('All changes saved');await page.reload();
  await expect(page.locator('.trip-link')).toHaveCount(1);await expect(page.locator('#trip-notes')).toHaveValue('Keep these unsaved ideas');
  await page.setViewportSize({width:390,height:844});
  const trash=page.locator(`[data-delete-trip="${secondId}"]`);await expect(trash).toBeVisible();
  await page.screenshot({path:'../../TestResults/delete-trip-mobile.png',fullPage:false});
  page.once('dialog',d=>d.accept());await trash.click();
  await expect(page.locator('#welcome')).toBeVisible();await expect(page.locator('#workspace')).not.toBeVisible();await expect(page.locator('#trip-count')).toHaveText('0');
  expect(await page.evaluate(()=>localStorage.getItem('roam-trip'))).toBeNull();
  await page.reload();await expect(page.locator('#welcome')).toBeVisible();await expect(page.locator('.trip-link')).toHaveCount(0);
});
test('trip deletion from settings opens a remaining saved trip',async ({page})=>{
  await fixtures(page);const ids=await isolatedTripList(page);
  await newTrip(page);const firstId=await rememberTrip(page,ids), firstName=await page.locator('#trip-title').textContent();
  await newTrip(page);const secondId=await rememberTrip(page,ids);
  await page.locator('#trip-notes').fill('Discard with this trip');await page.locator('#trip-settings').click();
  let message='';page.once('dialog',d=>{message=d.message();return d.accept();});await page.locator('#delete-trip').click();
  expect(message).toContain('onopgeslagen');await expect(page.locator('#trip-dialog')).not.toBeVisible();
  await expect(page.locator('#trip-title')).toHaveText(firstName);await expect(page.locator(`[data-trip="${secondId}"]`)).toHaveCount(0);
  await expect(page.locator('#trip-notes')).toHaveValue('');await expect(page.locator('#save-state')).toHaveText('All changes saved');
  expect(await page.evaluate(()=>localStorage.getItem('roam-trip'))).toBe(firstId);
  await page.reload();await expect(page.locator('#trip-title')).toHaveText(firstName);await expect(page.locator('.trip-link')).toHaveCount(1);
});
test('trip deletion failure keeps the trip and its unsaved changes for retry',async ({page})=>{
  await fixtures(page);const ids=await isolatedTripList(page);await newTrip(page);const id=await rememberTrip(page,ids);
  await page.locator('#trip-notes').fill('Do not lose this');
  await page.route(`**/api/trips/${id}?*`,r=>r.request().method()==='DELETE' ? r.fulfill({status:409,json:{detail:'Trip changed in another tab'}}) : r.continue());
  page.once('dialog',d=>d.accept());await page.locator(`[data-delete-trip="${id}"]`).click();
  await expect(page.locator('#toast')).toContainText('Trip changed in another tab');await expect(page.locator('.trip-link')).toHaveCount(1);
  await expect(page.locator('#trip-notes')).toHaveValue('Do not lose this');await expect(page.locator('#save-state')).toHaveText('Unsaved changes');
  await page.unroute(`**/api/trips/${id}?*`);page.once('dialog',d=>d.accept());await page.locator(`[data-delete-trip="${id}"]`).click();
  await expect(page.locator('#welcome')).toBeVisible();await expect(page.locator('.trip-link')).toHaveCount(0);
});

async function seedPosterTrip(page,input) {
  const session=await (await page.request.get('/api/auth/session')).json();
  const response=await page.request.post('/api/trips',{data:input,headers:{'X-CSRF-TOKEN':session.csrfToken}});
  expect(response.ok()).toBeTruthy();const trip=await response.json();
  await page.addInitScript(id=>localStorage.setItem('roam-trip',id),trip.id);
  await page.goto('/');await expect(page.locator('#trip-title')).toHaveText(trip.name);return trip;
}
const posterHome={name:'Ermelo',description:'Ermelo',latitude:52.3,longitude:5.6};
const posterTrip={name:'Zomer tussen de bergen',startDate:'2027-07-10',endDate:'2027-07-30',startLocation:posterHome,endLocation:posterHome,stops:[
  {name:'Camping Steinplatte',latitude:47.59,longitude:12.57,nights:4},
  {name:'Camping Mayrhofen',latitude:47.16,longitude:11.86,nights:5},
  {name:'Voorlopig geheim',latitude:46.8,longitude:11.3,nights:20,isTentative:true}
],notes:'Private booking reference: never print me'};
const transparentTile=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>');
test('trip poster prints one A3 sheet with callouts, return kilometres and editable holiday text',async ({page})=>{
  const errors=[];page.on('pageerror',e=>errors.push(e.message));const calls=await fixtures(page);
  await page.route('https://tile.openstreetmap.org/**',r=>r.fulfill({contentType:'image/svg+xml',body:transparentTile}));
  await seedPosterTrip(page,posterTrip);await expect(page.locator('#summary-distance')).toHaveText('300 km');
  const before=calls();await page.locator('#open-poster').click();
  await expect(page.locator('#poster-print')).toBeEnabled();await expect(page.locator('.poster-callout')).toHaveCount(3);
  await expect(page.locator('#poster-pages')).toContainText('Camping Steinplatte');await expect(page.locator('#poster-pages')).toContainText('Camping Mayrhofen');
  await expect(page.locator('#poster-pages')).toContainText('300 km over de weg');await expect(page.locator('#poster-pages')).not.toContainText('Voorlopig geheim');
  await expect(page.locator('#poster-pages')).not.toContainText('Private booking');await expect(page.locator('[data-poster-leg]')).toHaveCount(3);
  await page.locator('#poster-title').fill('Samen naar de bergen');await page.locator('#poster-subtitle').fill('Onze zomer vol kleine avonturen');
  await expect(page.locator('#poster-pages')).toContainText('Samen naar de bergen');await expect(page.locator('#poster-print')).toBeEnabled();
  await page.setViewportSize({width:1500,height:1400});await page.locator('.trip-poster').screenshot({path:'../../TestResults/trip-poster-desktop.png'});
  await page.emulateMedia({media:'print'});await expect(page.locator('.sidebar')).not.toBeVisible();await expect(page.locator('.poster-toolbar')).not.toBeVisible();
  const pdf=await page.pdf({path:'../../TestResults/trip-poster-A3.pdf',preferCSSPageSize:true,printBackground:true});
  expect((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length).toBe(1);
  await page.emulateMedia({media:'screen'});await page.locator('#close-poster').click();
  await expect(page.locator('#trip-title')).toHaveText(posterTrip.name);await expect(page.locator('#trip-notes')).toHaveValue(posterTrip.notes);
  expect(calls()).toBe(before);expect(errors).toEqual([]);
});
test('trip poster supports mobile A4 portrait and explicit missing route/background fallbacks',async ({page})=>{
  await fixtures(page);await page.route('**/api/route',r=>r.fulfill({status:503,json:{detail:'Route temporarily unavailable'}}));
  await seedPosterTrip(page,posterTrip);await expect(page.locator('#calculate-route')).toBeEnabled();
  await page.setViewportSize({width:390,height:844});await page.locator('#open-poster').click();
  await page.locator('#poster-format').selectOption('a4-portrait');await expect(page.locator('#poster-print')).toBeEnabled();
  await expect(page.locator('#poster-status')).toContainText('kaartachtergrond');await expect(page.locator('#poster-status')).toContainText('Rijafstanden ontbreken');
  await expect(page.locator('.poster-tiles')).toHaveCount(0);await expect(page.locator('#poster-pages')).toContainText('afstand volgt');
  await page.locator('#poster-background').uncheck();await expect(page.locator('#poster-print')).toBeEnabled();
  await expect(page.locator('.poster-art')).toHaveAttribute('viewBox','0 0 848 1200');
  const bounds=await page.locator('#poster-dialog').boundingBox();expect(bounds.x).toBeGreaterThanOrEqual(0);expect(bounds.x+bounds.width).toBeLessThanOrEqual(391);
  await page.screenshot({path:'../../TestResults/trip-poster-mobile.png',fullPage:false});
  await page.route('**/api/route',r=>{
    const {points}=r.request().postDataJSON();
    const legs=points.slice(1).map((p,i)=>({distanceKm:80,durationHours:1,coordinates:[[points[i].latitude,points[i].longitude],[p.latitude,p.longitude]],midpoint:p}));
    return r.fulfill({json:{distanceKm:80*legs.length,durationHours:legs.length,legs,coordinates:points.map(p=>[p.latitude,p.longitude])}});
  });
  await page.locator('#poster-update-route').click();await expect(page.locator('#poster-pages')).toContainText('240 km over de weg');await expect(page.locator('#poster-print')).toBeEnabled();
  const title=await page.title();await page.evaluate(()=>window.print=()=>window.__posterPrintTitle=document.title);
  await page.locator('#poster-print').click();expect(await page.evaluate(()=>window.__posterPrintTitle)).toBe(posterTrip.name);expect(await page.title()).toBe(title);
  await page.keyboard.press('Escape');await expect(page.locator('#poster-dialog')).not.toBeVisible();await expect(page.locator('body')).not.toHaveClass(/poster-open/);
});
test('long trip poster paginates callouts without losing planned locations or adding blank PDF pages',async ({page})=>{
  await fixtures(page);
  const stops=Array.from({length:18},(_,i)=>({name:`Camping ${i+1} aan het meer met uitzicht op de bergen`,latitude:45+i*.1,longitude:9+i*.1,nights:1}));
  await seedPosterTrip(page,{...posterTrip,name:'Een lange zomerreis',stops});
  await expect(page.locator('#summary-distance')).toHaveText('1,900 km');await page.locator('#open-poster').click();
  await page.locator('#poster-background').uncheck();await page.locator('#poster-format').selectOption('a4-portrait');await expect(page.locator('#poster-print')).toBeEnabled();
  await expect(page.locator('.poster-callout')).toHaveCount(19);const sheets=await page.locator('.trip-poster').count();expect(sheets).toBeGreaterThan(1);
  await expect(page.locator('#poster-status')).toContainText('meerdere bladen');
  const printedNames=await page.locator('.poster-callout').evaluateAll(cards=>cards.map(c=>c.getAttribute('aria-label')));
  for(const stop of stops)expect(printedNames).toContain(stop.name);
  await page.emulateMedia({media:'print'});const pdf=await page.pdf({path:'../../TestResults/trip-poster-A4-pages.pdf',preferCSSPageSize:true,printBackground:true});
  expect((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length).toBe(sheets);
});
test('trip poster excludes all tentative ideas and disables printing when no planned location remains',async ({page})=>{
  await fixtures(page);await seedPosterTrip(page,{name:'Alleen ideeën',stops:[{name:'Nog bepalen',latitude:null,longitude:null,isTentative:true}]});
  await page.locator('#open-poster').click();await expect(page.locator('#poster-print')).toBeDisabled();await expect(page.locator('.trip-poster')).toHaveCount(0);
  await expect(page.locator('#poster-status')).toContainText('geplande locatie');await page.locator('#close-poster').click();await expect(page.locator('.tentative-stop')).toHaveCount(1);
});
