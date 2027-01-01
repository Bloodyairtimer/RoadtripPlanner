import {routeNodes, ferryForLeg, formatDriving, itineraryPlan} from './planner.mjs?v=__ROAM_ASSET_VERSION__';

export const posterFormats = {
  'a3-landscape': {paper:'A3 landscape',widthMm:420,heightMm:297,width:1200,height:848},
  'a4-landscape': {paper:'A4 landscape',widthMm:297,heightMm:210,width:1200,height:848},
  'a3-portrait': {paper:'A3 portrait',widthMm:297,heightMm:420,width:848,height:1200},
  'a4-portrait': {paper:'A4 portrait',widthMm:210,heightMm:297,width:848,height:1200}
};
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number = value => new Intl.NumberFormat('nl-NL',{maximumFractionDigits:1}).format(value);
const point = p => Array.isArray(p) && p.length>=2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0])<=90 && Math.abs(p[1])<=180;
const hasPoint = p => point([p.latitude,p.longitude]);
const date = value => value ? new Intl.DateTimeFormat('nl-NL',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(`${value}T12:00:00Z`)) : '';
export function wrapPosterText(value,limit) {
  const lines=[];let line='';
  for(const word of String(value).trim().split(/\s+/)) {
    const chars=[...word];
    if(chars.length>limit) {
      if(line){lines.push(line);line='';}
      while(chars.length>limit)lines.push(chars.splice(0,limit).join(''));
      line=chars.join('');
    } else if(line && [...line].length+chars.length+1>limit) {lines.push(line);line=word;}
    else line+=(line ? ' ' : '')+word;
  }
  if(line)lines.push(line);
  return lines;
}
function thinCoordinates(coordinates,limit) {
  const clean=(coordinates ?? []).filter(point);
  if(clean.length<=limit)return clean;
  return Array.from({length:limit},(_,i)=>clean[Math.round(i*(clean.length-1)/(limit-1))]);
}
function mercator(p) {
  const lat=Math.max(-85.05112878,Math.min(85.05112878,p[0]))*Math.PI/180;
  return [((p[1]+180)/360)%1,(1-Math.log(Math.tan(lat)+1/Math.cos(lat))/Math.PI)/2];
}
function projection(coordinates,frame) {
  const normal=coordinates.map(mercator), xs=[...new Set(normal.map(p=>p[0]))].sort((a,b)=>a-b);
  let cut=xs[0],gap=-1;
  xs.forEach((x,i)=>{const next=xs[(i+1)%xs.length]+(i===xs.length-1 ? 1 : 0);if(next-x>gap){gap=next-x;cut=next%1;}});
  const unwrap=x=>x+((x+1e-10)<cut ? 1 : 0), unwrapped=normal.map(p=>[unwrap(p[0]),p[1]]);
  const minX=Math.min(...unwrapped.map(p=>p[0])),maxX=Math.max(...unwrapped.map(p=>p[0]));
  const minY=Math.min(...unwrapped.map(p=>p[1])),maxY=Math.max(...unwrapped.map(p=>p[1]));
  const zoom=Math.max(0,Math.min(10,Math.floor(Math.log2(Math.min((frame.width-76)/(256*Math.max(maxX-minX,1/2048)),(frame.height-76)/(256*Math.max(maxY-minY,1/2048)))))));
  const world=256*2**zoom, originX=(minX+maxX)*world/2-frame.width/2,originY=(minY+maxY)*world/2-frame.height/2;
  const project=p=>{const [x,y]=mercator(p);return [frame.x+unwrap(x)*world-originX,frame.y+y*world-originY];};
  const tiles=[],count=2**zoom;
  for(let x=Math.floor(originX/256);x<=Math.floor((originX+frame.width)/256);x++)
    for(let y=Math.max(0,Math.floor(originY/256));y<=Math.min(count-1,Math.floor((originY+frame.height)/256));y++)
      tiles.push({x:frame.x+x*256-originX,y:frame.y+y*256-originY,url:`https://tile.openstreetmap.org/${zoom}/${((x%count)+count)%count}/${y}.png`});
  return {project,tiles};
}
function textLines(lines,x,y,size,fill,weight=400,lineHeight=size*1.25) {
  return `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" font-weight="${weight}">${lines.map((l,i)=>`<tspan x="${x}" dy="${i ? lineHeight : 0}">${esc(l)}</tspan>`).join('')}</text>`;
}
const overlaps = (a,b) => a.x<b.x+b.width && a.x+a.width>b.x && a.y<b.y+b.height && a.y+a.height>b.y;
function along(points,fraction) {
  const lengths=points.slice(1).map((p,i)=>Math.hypot(p[0]-points[i][0],p[1]-points[i][1]));
  let target=lengths.reduce((a,b)=>a+b,0)*fraction;
  for(let i=0;i<lengths.length;i++) {
    if(target<=lengths[i] || i===lengths.length-1) {
      const a=points[i],b=points[i+1],f=lengths[i] ? target/lengths[i] : 0;
      return {x:a[0]+(b[0]-a[0])*f,y:a[1]+(b[1]-a[1])*f,nx:-(b[1]-a[1])/(lengths[i]||1),ny:(b[0]-a[0])/(lengths[i]||1)};
    }target-=lengths[i];
  }
  return {x:points[0][0],y:points[0][1],nx:0,ny:1};
}
function distanceBadges(legs,indices,frame,anchors) {
  const boxes=anchors.map(p=>({x:p[0]-19,y:p[1]-19,width:38,height:38})), badges=[];
  for(const leg of legs.filter(l=>indices.has(l.index))) {
    const width=Math.max(64,[...leg.label].length*6.4+22),height=27;
    let chosen;
    for(const fraction of [.5,.32,.68,.2,.8]) {
      const p=along(leg.points,fraction);
      for(const offset of [18,-18,36,-36,54,-54]) {
        const box={x:p.x+p.nx*offset-width/2,y:p.y+p.ny*offset-height/2,width,height};
        if(box.x<frame.x+4 || box.y<frame.y+4 || box.x+width>frame.x+frame.width-4 || box.y+height>frame.y+frame.height-4 || boxes.some(b=>overlaps(box,b)))continue;
        chosen=box;break;
      }if(chosen)break;
    }
    if(chosen){boxes.push(chosen);badges.push({...chosen,label:leg.label,mode:leg.mode});}
  }
  return badges;
}

function placePins(cards,frame) {
  const pins=[];
  for(const card of cards) {
    const candidates=[card.anchor];
    for(const radius of [34,52,70,88,106])for(let i=0;i<8;i++)candidates.push([card.anchor[0]+radius*Math.cos(i*Math.PI/4),card.anchor[1]+radius*Math.sin(i*Math.PI/4)]);
    const anchor=candidates.find(p=>p[0]>=frame.x+19 && p[0]<=frame.x+frame.width-19 && p[1]>=frame.y+19 && p[1]<=frame.y+frame.height-19 && pins.every(other=>Math.hypot(p[0]-other.position[0],p[1]-other.position[1])>=34)) ?? card.anchor;
    pins.push({card,position:anchor});
  }
  return pins;
}

// Pure, printable snapshot. The caller supplies only a route matching the current trip signature.
export function buildTripPoster(trip,route=null,options={}) {
  const formatKey=Object.hasOwn(posterFormats,options.format) ? options.format : 'a3-landscape',format=posterFormats[formatKey];
  const nodes=routeNodes(trip).filter(hasPoint);
  if(!nodes.length)return {pages:[],format,formatKey,missingDistances:0,locationCount:0,roadKm:null};
  const title=String(options.title || trip.name || 'Ons volgende avontuur').trim().slice(0,120) || 'Ons volgende avontuur';
  const subtitle=String(options.subtitle ?? 'Nieuwe plekken. Mooie herinneringen.').trim().slice(0,140);
  const titleLines=wrapPosterText(title,Math.floor((format.width-250)/19)),subtitleLines=wrapPosterText(subtitle,Math.floor((format.width-250)/8));
  const header=76+titleLines.length*37+subtitleLines.length*18+59;
  const column=format.width===1200 ? 230 : 176,frame={x:column+40,y:header,width:format.width-2*column-80,height:format.height-header-87};
  const source=route?.legs?.length===nodes.length-1 ? route.legs : [];
  const legs=nodes.slice(1).map((node,index)=>{
    const previous=nodes[index],raw=source[index],ferry=ferryForLeg(trip,index),mode=ferry || raw?.mode==='ferry' ? 'ferry' : 'driving';
    const km=Number.isFinite(raw?.distanceKm) && raw.distanceKm>=0 ? raw.distanceKm : null;
    const geometry=thinCoordinates(raw?.coordinates,Math.max(24,Math.floor(8000/Math.max(1,nodes.length-1))));
    const knownGeometry=geometry.length>=2;
    const coordinates=knownGeometry ? geometry : [[previous.latitude,previous.longitude],[node.latitude,node.longitude]];
    const label=mode==='ferry' ? `Boot${raw?.durationHours>0 ? ` · ${formatDriving(raw.durationHours)}` : ''}` : km===null ? 'afstand volgt' : `${number(km)} km`;
    return {index,from:previous,to:node,km,coordinates,knownGeometry,mode,label};
  });
  const missingDistances=legs.filter(l=>l.mode!=='ferry' && l.km===null).length;
  const roadKm=missingDistances ? null : legs.filter(l=>l.mode!=='ferry').reduce((n,l)=>n+l.km,0);
  const coordinates=[...nodes.map(n=>[n.latitude,n.longitude]),...legs.flatMap(l=>l.coordinates)];
  const {project,tiles}=projection(coordinates,frame);
  legs.forEach(l=>l.points=l.coordinates.map(project));
  let stop=0;
  const visits=nodes.map((node,index)=>({...node,index,badge:node.kind==='start' ? 'S' : node.kind==='end' ? 'F' : String(++stop).padStart(2,'0'),anchor:project([node.latitude,node.longitude]),outgoing:legs[index]}));
  const groups=[];
  visits.forEach(visit=>{
    // A round trip gets one home call-out, while retaining both outgoing and return legs.
    const home=visit.kind==='end' ? groups.find(g=>g.visits[0].kind==='start' && g.visits[0].latitude===visit.latitude && g.visits[0].longitude===visit.longitude) : null;
    if(home){home.visits.push(visit);home.badge='S/F';home.name=[...new Set(home.visits.map(v=>v.name))].join(' / ');}
    else groups.push({visits:[visit],name:visit.name,badge:visit.badge,anchor:visit.anchor});
  });
  const cards=groups.map(group=>{
    const lines=wrapPosterText(group.name,Math.floor((column-30)/7.6));
    const meta=[];
    for(const v of group.visits) {
      if(v.kind==='start')meta.push('Hier begint het avontuur');
      else if(v.kind==='end')meta.push(group.visits.length>1 ? 'Terug, vol verhalen' : 'Hier eindigt het avontuur');
      else meta.push(v.nights ? `${v.nights} ${v.nights===1 ? 'nacht' : 'nachten'} blijven` : 'Even genieten onderweg');
      if(v.outgoing)meta.push(`${v.outgoing.mode==='ferry' ? 'Volgende overtocht' : 'Volgende rit'} · ${v.outgoing.label}`);
    }
    const metaLines=meta.flatMap(t=>wrapPosterText(t,Math.floor((column-30)/6)));
    return {...group,lines,metaLines,height:54+lines.length*18+metaLines.length*14};
  });
  // Long lists get additional poster sheets rather than overlapping or omitted names.
  const pages=[];let page={left:[],right:[]},used={left:0,right:0};
  const capacity=frame.height-20;
  for(const card of cards) {
    const preferred=card.anchor[0]<format.width/2 ? 'left' : 'right',other=preferred==='left' ? 'right' : 'left';
    let side=used[preferred]+card.height+12<=capacity ? preferred : used[other]+card.height+12<=capacity ? other : null;
    if(!side){pages.push(page);page={left:[],right:[]};used={left:0,right:0};side=preferred;}
    page[side].push(card);used[side]+=card.height+12;
  }
  pages.push(page);
  pages.forEach((p,pageIndex)=>{
    for(const side of ['left','right']) {
      p[side].sort((a,b)=>a.anchor[1]-b.anchor[1]);
      const total=p[side].reduce((n,c)=>n+c.height,0),gap=Math.min(30,(frame.height-total)/(p[side].length+1));
      let y=frame.y+(frame.height-total-gap*Math.max(0,p[side].length-1))/2;
      for(const c of p[side]){c.x=side==='left' ? 23 : format.width-column-23;c.y=y;c.side=side;y+=c.height+gap;}
    }
    p.cards=[...p.left,...p.right];
    const visible=new Set(p.cards.flatMap(c=>c.visits.map(v=>v.index)).filter(i=>i<legs.length));
    p.pins=placePins(p.cards,frame);
    p.badges=distanceBadges(legs,visible,frame,[...groups.map(g=>g.anchor),...p.pins.map(p=>p.position)]);
    p.svg=posterSvg({trip,format,titleLines,subtitleLines,frame,tiles,legs,groups,page:p,pageIndex,pageCount:pages.length,roadKm,missingDistances,locationCount:groups.length,background:options.background!==false,nights:(trip.stops ?? []).filter(s=>!s.isTentative).reduce((n,s)=>n+(s.nights||0),0)+itineraryPlan(trip,route).overnight});
  });
  return {pages,format,formatKey,missingDistances,roadKm,locationCount:groups.length,legs};
}
function posterSvg({trip,format,titleLines,subtitleLines,frame,tiles,legs,groups,page,pageIndex,pageCount,roadKm,missingDistances,locationCount,background,nights}) {
  const {width:W,height:H}=format,clip=`poster-frame-${pageIndex}`, grid=`poster-grid-${pageIndex}`;
  const dates=[date(trip.startDate),date(trip.endDate)].filter(Boolean).join(' — ');
  const stats=[dates,`${locationCount} ${locationCount===1 ? 'plek' : 'plekken'} om naar uit te kijken`,legs.length ? roadKm===null ? 'Kilometers volgen nog' : `${number(roadKm)} km over de weg` : '',nights ? `${nights} nachten op avontuur` : ''].filter(Boolean).join('  ·  ');
  const statsLines=wrapPosterText(stats,Math.floor((W-60)/7));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`Reisposter ${trip.name}, blad ${pageIndex+1} van ${pageCount}`)}" class="poster-art" font-family="'Avenir Next','Segoe UI',sans-serif">
    <defs><clipPath id="${clip}"><rect x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" rx="24"/></clipPath><pattern id="${grid}" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" fill="none" stroke="#d3e6dc" stroke-width=".6"/></pattern></defs>
    <rect width="${W}" height="${H}" fill="#fffaf0"/><rect x="9" y="9" width="${W-18}" height="${H-18}" rx="22" fill="none" stroke="#d5e3d8" stroke-width="1.5"/>
    <text x="28" y="37" font-size="11" fill="#087d7c" font-weight="800" letter-spacing="3">DE VOORPRET BEGINT HIER</text>
    ${textLines(titleLines,27,77,34,'#163e4d',800,37)}
    ${textLines(subtitleLines,28,90+titleLines.length*37,14,'#5b7f7d',400,18)}
    <image class="poster-logo" href="/assets/roam-adventure.png" x="${W-193}" y="18" width="162" height="126"/>
    ${textLines(statsLines,28,frame.y-44,12,'#325c60',600,16)}
    <rect x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" rx="24" fill="#e9f2e7" stroke="#c5ded5"/>
    <g clip-path="url(#${clip})"><rect x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" fill="url(#${grid})"/>
      ${background ? `<g class="poster-tiles" opacity=".55">${tiles.map(t=>`<image class="poster-tile" href="${t.url}" x="${t.x}" y="${t.y}" width="256" height="256"/>`).join('')}</g>` : ''}
      ${legs.map(l=>`<polyline points="${l.points.map(p=>p.map(v=>v.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="#fffaf0" stroke-width="8" stroke-linejoin="round" stroke-linecap="round"/>`).join('')}
      ${legs.map(l=>{const points=l.points.map(p=>p.map(v=>v.toFixed(1)).join(',')).join(' '),color=l.mode==='ferry' ? '#617d9a' : l.to.kind==='end' ? '#eb7651' : '#008a85';return `<polyline data-poster-leg="${l.index}" points="${points}" fill="none" stroke="${color}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"${l.mode==='ferry' || !l.knownGeometry || l.to.kind==='end' ? ` stroke-dasharray="${l.mode==='ferry' ? '3 6' : '9 6'}"` : ''}/>`;}).join('')}
    </g>
    <g fill="none" stroke="#71978b" stroke-width="1.3">${page.cards.map(c=>`<path d="M${c.side==='left' ? c.x+(W===1200 ? 230 : 176) : c.x} ${c.y+c.height/2} L${c.side==='left' ? frame.x-8 : frame.x+frame.width+8} ${c.y+c.height/2} L${c.anchor[0]} ${c.anchor[1]}"/>`).join('')}</g>
    ${page.badges.map(b=>`<g class="poster-distance"><rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="13" fill="#fffaf0" stroke="${b.mode==='ferry' ? '#849bb1' : '#c6d9cd'}"/>${textLines([b.label],b.x+b.width/2,b.y+18,11,b.mode==='ferry' ? '#556d88' : '#255a5c',700).replace('<text ','<text text-anchor="middle" ')}</g>`).join('')}
    ${groups.filter(g=>!page.cards.includes(g)).map(g=>`<circle cx="${g.anchor[0]}" cy="${g.anchor[1]}" r="4" fill="#008985" opacity=".55"/>`).join('')}
    ${page.pins.map(({card:g,position:p})=>`<g class="poster-pin">${p!==g.anchor ? `<path d="M${g.anchor[0]} ${g.anchor[1]}L${p[0]} ${p[1]}" stroke="#008985" stroke-width="1.5"/><circle cx="${g.anchor[0]}" cy="${g.anchor[1]}" r="3" fill="#008985"/>` : ''}<circle cx="${p[0]}" cy="${p[1]}" r="${g.badge.length>2 ? 18 : 15}" fill="${g.badge==='F' ? '#ed7955' : '#008985'}" stroke="#fffaf0" stroke-width="3"/><text x="${p[0]}" y="${p[1]+4}" text-anchor="middle" fill="white" font-size="11" font-weight="800">${esc(g.badge)}</text></g>`).join('')}
    ${page.cards.map(c=>`<g class="poster-callout" role="group" aria-label="${esc(c.name)}"><rect x="${c.x}" y="${c.y}" width="${W===1200 ? 230 : 176}" height="${c.height}" rx="14" fill="#fffdf7" stroke="#c9dcd0"/><rect x="${c.x+13}" y="${c.y+12}" width="${c.badge.length>2 ? 38 : 30}" height="21" rx="8" fill="#fbe3ad"/><text x="${c.x+28+(c.badge.length>2 ? 4 : 0)}" y="${c.y+27}" text-anchor="middle" font-size="10" fill="#78572b" font-weight="800">${esc(c.badge)}</text>${textLines(c.lines,c.x+14,c.y+55,14,'#193f4a',750,18)}${textLines(c.metaLines,c.x+14,c.y+50+c.lines.length*18,10,'#557976',400,14)}</g>`).join('')}
    <text x="${frame.x+frame.width-21}" y="${frame.y+25}" text-anchor="end" font-size="10" font-weight="700" fill="#386765">N ↑</text>
    <text x="28" y="${H-51}" font-size="12" font-weight="700" fill="#087d7c">Onderweg maken we herinneringen.</text>
    <text x="${W-28}" y="${H-51}" text-anchor="end" font-size="12" fill="#eb7651" font-weight="800">roam.  ${pageCount>1 ? `| ${pageIndex+1} / ${pageCount}` : '| DE WERELD WACHT'}</text>
    <text x="28" y="${H-33}" font-size="10" fill="#59756e">${missingDistances ? 'Afstanden nog niet berekend; verbindingslijnen zijn geen rijroute.' : 'Rijafstanden zijn schattingen. Bootverbindingen zijn indicatief.'}</text>
    <text x="28" y="${H-18}" font-size="10" fill="#59756e">Kaartgegevens © OpenStreetMap-bijdragers · https://www.openstreetmap.org/copyright</text>
  </svg>`;
}
