// Three genuinely distinct visual environments — NOT simple color reskins!
const T = {
  mission:{
    bg:'#070d1c',ink:'#e3f6ff',muted:'#8aa2c8',panel:'#0e1930',panel2:'#132140',line:'#243a63',
    accent:'#4de1ff',f1:'#263659',f2:'#2d3f66',w1:'#243359',w2:'#30426e',cap:'#8ea6d8',desk:'#9f704e',sky:'#030612',rug:'#1c2f55',sofa:'#42588c'
  },
  night:{
    bg:'#140f19',ink:'#f7ead9',muted:'#b89e8c',panel:'#211824',panel2:'#2d2030',line:'#4a3548',
    accent:'#ffb35c',f1:'#593b2e',f2:'#644234',w1:'#362535',w2:'#442f42',cap:'#7d5b56',desk:'#8f5d3e',sky:'#161b33',rug:'#6e3236',sofa:'#703f44'
  },
  loft:{
    bg:'#c6d1c5',ink:'#22302b',muted:'#566960',panel:'#f1f3ee',panel2:'#e5e9e0',line:'#c2cbbd',
    accent:'#2c7a72',f1:'#c7a982',f2:'#d1b58f',w1:'#aeafa1',w2:'#d4ceba',cap:'#47524d',desk:'#b08558',sky:'#a7c9d4',rug:'#9eb0a3',sofa:'#4f6f67'
  }
};

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const cv = $('#c'), ov = $('#o'), g = cv.getContext('2d'), o = ov.getContext('2d');
let TOKEN='';
async function startOffice() {
  if (HOSTED) {
    $('#demo').click();
    $('#demo').textContent='Get Crewfloor'; $('#demo').title='Open the project on GitHub';
    setInterval(poll,2000);
    return;
  }
  // Clear the one-use launch fragment before displaying or storing anything.
  const ticket=new URLSearchParams(location.hash.slice(1)).get('connect');
  if (ticket) history.replaceState(null,'',location.pathname);
  try { TOKEN=sessionStorage.getItem('crewfloor.session')||''; } catch {}
  if(ticket) {
    try {
      const r=await fetch('/connect',{method:'POST',headers:{'X-Office-Pair':ticket}});
      if(r.ok) {
        TOKEN=(await r.json()).token;
        try { sessionStorage.setItem('crewfloor.session',TOKEN); } catch {}
      }
    } catch {}
  }
  if(location.hash==='#demo') $('#demo').click(); else poll();
  new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),2000)']))).onmessage=poll;
}


let th = 'mission', agents = [], projects = [], activity = [], rules = [], clis = {claude:true,codex:true}, cliStatus = {}, openCode = false, lastHook = null;
// The page published on the web has no server behind it, so it only ever shows the demo.
const REPO='https://github.com/thatguywow/crewfloor';
const HOSTED=!['127.0.0.1','localhost','[::1]',''].includes(location.hostname);
let demo = false, sel = null, hoverId = null, tab = 'agents', compactLabels = true;
let filterState = null, filterSrc = '', searchTxt = '';
let S = 30, OX = 0, OY = 0, K = 0, t = 0, zoom = 1, panX = 0, panY = 0;
let alertMode = 0, ac = null, prevStates = null, busy = false, appIdx = 0;
let drag = null, moved = false, projKey = '';

const bodies = new Map(), fired = new Set(), labelBoxes = [], hearts = [];
const demoAnswered = new Set(), demoDismissed = new Set(), demoNames = new Map();
const rainDrops = Array.from({length:28}, (_,i) => ({u:(i*0.37)%1, v:(i*0.53)%1, spd:0.45+(i%5)*0.12}));
const cat = {x:11.9, y:2.15, tx:11.9, ty:2.15, wait:8, purr:0, dir:'front'};

try { th = T[localStorage.look] ? localStorage.look : th; } catch(e) {}
function setTheme(n) {
  th = n; document.documentElement.dataset.look = n;
  document.documentElement.style.colorScheme = n==='loft' ? 'light' : 'dark'; // Native lists and scrollbars
  for (const k in T[n]) document.documentElement.style.setProperty('--' + k, T[n][k]);
  for (const k in TONES) document.documentElement.style.setProperty('--tone-' + k, toneColor(k,n));
  $$('[data-t]').forEach(b => b.setAttribute('aria-pressed', b.dataset.t == n));
  try { localStorage.look = n; } catch(e) {}
}
$$('[data-t]').forEach(b => b.onclick = () => setTheme(b.dataset.t));
setTheme(th);

// A 0.2-unit navigation grid keeps desk and sofa approaches on-axis.
const desks = [
  [3.4,3], [9,6.2], [3.4,9.4], [11.8,6.2],
  [6.2,6.2], [9,3], [6.2,9.4], [11.8,3],
  [3.4,6.2], [6.2,3], [9,9.4], [11.8,9.4]
];
const sofaSeats = [[10.4,1], [11.4,1], [12.4,1], [13.4,1]];
let deck=0, decks=[], positions=new Map(), seats=[];
function seatRoster(team) {
  // Keep the assignment stable across activity changes and polling order.
  const alive=new Set(team.map(a=>a.id));
  seats=seats.filter(id=>alive.has(id));
  const order=new Map(seats.map((id,i)=>[id,i]));
  for(const a of team) if(!order.has(a.id)){order.set(a.id,seats.length);seats.push(a.id);}
  const sorted=team.slice().sort((a,b)=>order.get(a.id)-order.get(b.id));
  decks=[]; positions=new Map();
  function add(group,name){
    for(let i=0;i<group.length;i+=desks.length) {
      const members=group.slice(i,i+desks.length);
      for(const a of members) positions.set(a.id,decks.length);
      decks.push({name:name+' '+(1+i/desks.length),members});
    }
  }
  if(sorted.length<=desks.length) add(sorted,'Floor');
  else {add(sorted.filter(a=>a.source!=='local'),'Floor');add(sorted.filter(a=>a.source==='local'),'Lab');}
  deck=Math.min(deck,Math.max(0,decks.length-1));
  return decks[deck]?.members||[];
}
let roomId = '', floorSize = 12;
const projectKey = a => a.cwd ? a.cwd.replaceAll('/','\\').replace(/\\+$/,'').toLowerCase() : '?' + (a.project || 'unknown');
const onFloor = a => !roomId || projectKey(a) === roomId;
const floorAgents = () => agents.filter(onFloor);

const NAMES = 'Ada Alan Grace Linus Hedy Dennis Radia Ken Barbara Guido Margaret Tim Donald Edsger Frances Leslie'.split(' ');
const SKINS = ['#f2c7a0','#c98e66','#8d5a3c','#e8b48c'];
const HAIRS = ['#2b1d16','#6b3f22','#d9a441','#20222c','#7a332a'];
const SCREEN = {type:'#4ee08a',run:'#ff9f43',read:'#4de1ff',web:'#b88cff',think:'#dfe7ff',delegate:'#ffd23f',wait:'#ff5d6c',listening:'#6cb0ff'};
// Indexed by GROUP in status.js. Below 2 means the agent may still be editing.
const STATE = [['Needs help','needs'],['Working','working'],['Listening','listening'],['Finished','rest'],['Quiet','rest']];
const PROJ_COLORS = ['#4de1ff','#ffbe6b','#b88cff','#4ee08a','#ff7eb6','#ffd23f'];

const state = a => agentStatus(a).group;
const hash = s => [...String(s)].reduce((h,c) => (h*31 + c.charCodeAt(0))>>>0, 7);
const srcColor = a => a.source == 'codex' ? '#17a884' : a.source==='local' ? '#9877eb' : '#e07a52';
const projColor = p => PROJ_COLORS[hash(p || 'default') % PROJ_COLORS.length];
const agentName = a => a.customName || (bodies.get(a.id)?.name) || NAMES[hash(a.id) % NAMES.length];
// What the chat or helper is about, shown under the name.
const agentAbout = a => a.title || a.task || a.project || '';
const isLead = a => !a.sub && !a.job;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => '&#' + c.charCodeAt(0) + ';');
const fmtAge = s => s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s/60)}m` : `${Math.floor(s/3600)}h`;
const fmtTime = iso => { try { return new Date(iso).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}); } catch(e) { return ''; } };

// Rough per-session API cost estimate (clearly labeled est.!)
function estCost(a) {
  const m = (a.model || '').toLowerCase();
  const inP = m.includes('opus') ? 15 : m.includes('haiku') || m.includes('mini') ? 0.8 : 3;
  const outP = m.includes('opus') ? 75 : m.includes('haiku') || m.includes('mini') ? 4 : 15;
  return ((a.inTok||0)*inP + (a.cacheTok||0)*inP*.1 + (a.writeTok||0)*inP*1.25 + (a.outTok||0)*outP)/1e6;
}
function rateLabel(a) {
  return [[a.rateUsed,a.rateReset,a.rateWindow,'Primary'],[a.secondaryUsed,a.secondaryReset,a.secondaryWindow,'Secondary']]
    .filter(([pct,end])=>Number.isFinite(pct)&&(!end||end*1000>Date.now()))
    .map(([pct,end,minutes,label])=>{
      const window=minutes?(minutes%1440===0?minutes/1440+'d':minutes%60===0?minutes/60+'h':minutes+'m'):label;
      return `<span class="badge muted" style="${pct>=85?'color:var(--warn)':''}" title="Last reported limit. Shared by account.">${esc(window)} · ${pct}% used${end?' · resets '+esc(new Date(end*1000).toLocaleString([], {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})):''}</span>`;
    }).join('');
}
const observed=new Map(), caps=new Map();
function measureUsage(rows) {
  for (const a of rows) {
    if (!a.cwd||!a.sessionKey||!Number.isFinite(a.sessionTokens)) continue;
    const key=projectKey(a), total=a.sessionTokens;
    if (!observed.has(key)) observed.set(key,{last:new Map(),delta:0});
    const p=observed.get(key), last=p.last.get(a.sessionKey);
    if (last!=null && total>=last) p.delta+=total-last;
    p.last.set(a.sessionKey,total);
  }
}
function budgetLine(key) {
  const reading=observed.get(key);
  if (!reading) return '';
  const cap=caps.get(key), used=reading.delta;
  return `<div class="check-receipt"><div><b style="color:${cap&&used>=cap?'var(--warn)':'inherit'}">${used.toLocaleString()}${cap?' / '+cap.toLocaleString():''} tok${cap&&used>=cap?' · limit reached':''}</b><p>Codex · observed since opening this tab</p></div><button data-limit="${esc(key)}">${cap?'Edit alert':'Set alert'}</button></div>`;
}
function usageLabel(a) {
  return `${a.usageScope==='session'?'Session':a.usageScope==='demo'?'Demo':'Latest'} est. ${fmtCost(estCost(a))}`;
}
// Edits from the last hour, including earlier turns. A warning needs one of the two in a current turn.
const allEdits=a=>[...a.edits||[],...a.earlierEdits||[]];
const hasEdit=(list,file)=>(list||[]).some(e=>e.toLowerCase()===file.toLowerCase());
function overlaps(a) {
  if (!a.cwd || state(a)>=2) return '';
  const mine=allEdits(a);
  const shared=new Set();
  for(const other of agents) {
    if (other.id===a.id || state(other)>=2 || projectKey(other)!==projectKey(a)) continue;
    for(const f of allEdits(other)) {
      if(hasEdit(mine,f) && (hasEdit(a.edits,f) || hasEdit(other.edits,f))) shared.add(f.split(/[\\/]/).pop());
    }
  }
  return [...shared].join(', ');
}
const fmtCost = v => v < 0.01 ? '<$0.01' : '$' + v.toFixed(2);

const P = (x,y,z=0) => [OX + (x - y)*S, OY + (x + y)*S/2 - z*S];
const shade = (h,f) => { const n = parseInt(h.slice(1),16); return 'rgb(' + [16,8,0].map(s => Math.min(255, ((n>>s)&255)*f|0)) + ')'; };
const shade6 = (h,f) => '#' + [16,8,0].map(s => Math.min(255, ((parseInt(h.slice(1),16)>>s)&255)*f|0).toString(16).padStart(2,'0')).join('');

function poly(c, pts) {
  g.fillStyle = c; g.beginPath();
  pts.forEach((p,i) => {
    const [a,b] = P(...p);
    g[i?'lineTo':'moveTo'](K ? Math.round(a/K)*K : a, K ? Math.round(b/K)*K : b);
  });
  g.fill();
}
function box(x,y,z,w,d,h,c) {
  poly(shade(c,.72), [[x,y+d,z],[x+w,y+d,z],[x+w,y+d,z+h],[x,y+d,z+h]]);
  poly(shade(c,.52), [[x+w,y,z],[x+w,y+d,z],[x+w,y+d,z+h],[x+w,y,z+h]]);
  poly(shade(c,1.08), [[x,y,z+h],[x+w,y,z+h],[x+w,y+d,z+h],[x,y+d,z+h]]);
  poly(shade(c,1.2), [[x,y+d-0.05,z+h],[x+w,y+d-0.05,z+h],[x+w,y+d,z+h],[x,y+d,z+h]]);
}
const flat = (x,y,w,d,c,z=0) => poly(c, [[x,y,z],[x+w,y,z],[x+w,y+d,z],[x,y+d,z]]);
const contactShadow = (x,y,w,d,a=0.22) => flat(x, y, w, d, `rgba(6,10,20,${a})`, 0.008);
function glow(x,y,z,r,c) {
  const [a,b] = P(x,y,z);
  const q = g.createRadialGradient(a,b,0,a,b,r*S);
  q.addColorStop(0,c); q.addColorStop(1,'transparent');
  g.globalCompositeOperation = 'lighter'; g.fillStyle = q;
  g.fillRect(a-r*S, b-r*S, 2*r*S, 2*r*S);
  g.globalCompositeOperation = 'source-over';
}

function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast'; el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function filteredAgents() {
  const q = searchTxt.trim().toLowerCase();
  return agents.filter(a => {
    if (filterState !== null && state(a) !== filterState) return false;
    if (filterSrc && a.source !== filterSrc) return false;
    if (!onFloor(a)) return false;
    if (q) {
      const hay = [agentName(a), a.title, a.task, a.now, a.project, a.branch, a.model, ...(a.files||[])].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }).sort((a,b) => state(a) - state(b) || (a.sub?1:0) - (b.sub?1:0) || (b.tokens||0) - (a.tokens||0));
}

// Breadth-first routes use clear aisles. Occupied chairs and the sofa
// are only reachable from the front. Each path cell is one timed step.
const routeCache = new Map();
function buildPath(fx,fy,tx,ty) {
  const key = [fx,fy,tx,ty].join(',');
  if (routeCache.has(key)) return routeCache.get(key).slice();
  const cell = (x,y) => Math.round(y*5)*80 + Math.round(x*5);
  const start = cell(fx,fy), end = cell(tx,ty);
  const queue = [start], prev = new Map([[start,0]]);
  for (let i=0; i<queue.length && !prev.has(end); i++) {
    const at = queue[i], straight = at-prev.get(at);
    for (const delta of [straight,80,-80,1,-1]) {
      if (Math.abs(delta)>80) continue;
      const next = at+delta, x = next%80/5, y = Math.floor(next/80)/5;
      if (prev.has(next) || x<1.6 || x>13.6 || y<1 || y>11.6) continue;
      if (y<2 && !(x===fx || x===tx)) continue;
      if (desks.some(([cx,cy]) => (
        (Math.abs(cx-x)<1.24 && y>cy-0.36 && y<cy+1.24) ||
        (Math.abs(cx-x)<0.7 && y>=cy+1.24 && y<cy+2.06 && !(x===cx && (cx===tx || cx===fx)))
      ))) continue;
      prev.set(next,at); queue.push(next);
    }
  }
  if (!prev.has(end)) return [];
  const path = [];
  for (let at=end; at!==start; at=prev.get(at)) path.push([at%80/5, Math.floor(at/80)/5]);
  path.reverse();
  routeCache.set(key,path);
  return path.slice();
}

const stepTime = 0.0625;
let stepClock = 0;
function planWalk(b,arr) {
  const path = buildPath(b.x,b.y,...b.to);
  if (!path.length) return;
  // Reserve the entire journey before departing. If a crossing is occupied,
  // wait at the seat, never in the middle of an intersection.
  for (const other of arr) {
    if (other===b) continue;
    const steps = Math.max(path.length,other.path.length);
    for (let i=0; i<steps; i++) {
      const [x,y] = path[Math.min(i,path.length-1)];
      const [u,v] = other.path[Math.min(i,other.path.length-1)] || [other.x,other.y];
      if ((x-u)**2 + (y-v)**2 < .78**2) return;
    }
  }
  b.path = path;
  b.from = [b.x,b.y];
}

function moveAgents(arr,dt) {
  stepClock += dt;
  while (stepClock >= stepTime) {
    stepClock -= stepTime;
    for (const b of arr) {
      if (b.path.length) {
        b.from = b.path.shift();
        [b.x,b.y] = b.from;
        b.phase += .72;
      }
    }
    for (const b of arr) {
      if (b.path.length || (b.x===b.to[0] && b.y===b.to[1])) continue;
      planWalk(b,arr);
    }
  }
  for (const b of arr) {
    if (!b.path.length) continue;
    const [x,y] = b.from, dx = b.path[0][0]-x, dy = b.path[0][1]-y;
    b.dir = dx ? (dx>0?'right':'left') : (dy>0?'front':'back');
    b.x = x + dx*stepClock/stepTime;
    b.y = y + dy*stepClock/stepTime;
  }
}

function sync() {
  const floor = seatRoster(floorAgents()), ids = new Set(floor.map(a => a.id));
  const firstView = !bodies.size;
  for (const [id,b] of bodies) {
    if (ids.has(id)) continue;
    if (fired.has(id) && !(b.x===13.6 && b.y===11.6 && !b.path.length)) {
      b.out = 1; b.to = [13.6,11.6]; b.targetPose = 'stand';
    } else bodies.delete(id);
  }
  // Keep the same cushion until a break ends, even if polling order changes.
  const breaks = floor.filter(isIdle);
  const occupied = new Set(breaks.map(a=>bodies.get(a.id)?.seat));
  const usedDesks = new Set([...bodies.values()].map(b=>b.desk));
  const usedNames = new Set([...bodies.values()].map(b=>b.name));
  for (const a of floor) {
    let b = bodies.get(a.id);
    if (!b) {
      let n = 0; while (usedDesks.has(n)) n++;
      if (n >= desks.length) {
        const exiting=[...bodies.values()].find(x=>x.out);
        if (!exiting) continue;
        n=exiting.desk; bodies.delete(exiting.a.id);
      }
      let name = NAMES[hash(a.id)%NAMES.length];
      if (usedNames.has(name)) name = NAMES.find(x=>!usedNames.has(x)) || name+' '+(n+1);
      b = {desk:n,path:[],name,boost:0,out:0,dir:'back',phase:0};
      usedDesks.add(n); usedNames.add(name);
      bodies.set(a.id,b);
    }
    b.a = a;
    if (!isIdle(a)) b.seat = undefined;
    else if (b.seat==null) {
      const seat = sofaSeats.findIndex((_,i)=>!occupied.has(i));
      if (seat>=0) { b.seat = seat; occupied.add(seat); }
    }
    const desk = desks[b.desk];
    b.to = sofaSeats[b.seat] || [desk[0],+(desk[1]+1.4).toFixed(1)];
    b.targetPose = b.seat!=null ? 'sofa' : !desk ? 'stand' : a.kind==='wait' ? 'wave' : 'desk';
    if (b.x==null) {
      const doorFree = ![...bodies.values()].some(o=>o!==b && (Math.hypot(o.x-13.6,o.y-11.6)<1 ||
        o.path.some(([x,y])=>Math.hypot(x-13.6,y-11.6)<1)));
      [b.x,b.y] = firstView || !doorFree ? b.to : [13.6,11.6];
    }
  }
  floorSize = roomId ? Math.max(4,...[...bodies.values()].map(b=>b.desk+1)) : 12;
}

function person(b) {
  const {x,y,a} = b;
  const local=a.source==='local';
  const k = local ? .88 : a.sub ? .84 : 1;
  const walk = b.path.length>0;
  const pose = walk ? 'walk' : (x!==b.to[0] || y!==b.to[1]) ? 'stand' : b.targetPose;
  const dir = walk ? b.dir : pose==='desk' ? 'back' : 'front';
  const gait = b.phase + stepClock/stepTime*.72;
  const skin = local ? '#ced8f7' : SKINS[hash(a.id) % SKINS.length];
  const hair = HAIRS[hash(a.id + 'h') % HAIRS.length];
  const shirt = srcColor(a);
  const pants = '#2d3350';
  const shoe = '#141722';
  // Model in local coordinates (+y is forward), rotating every body part.
  const p = (dx,dy,z,w,d,h,c) => {
    if (dir==='left' || dir==='right') { [dx,dy,w,d]=[dy,dx,d,w]; }
    if (dir==='left') dx=-dx-w;
    if (dir==='back') dy=-dy-d;
    const lift = (pose==='sofa' || pose==='desk') ? (1-k)*.52 : 0;
    box(x+dx*k,y+dy*k,z*k+lift,w*k,d*k,h*k,c);
  };

  contactShadow(x-0.36*k, y-0.26*k, 0.72*k, 0.56*k, 0.25);
  if (sel == a.id || hoverId == a.id) {
    flat(x-0.56*k, y-0.54*k, 1.12*k, 1.12*k, sel==a.id ? T[th].accent+'55' : T[th].accent+'28', 0.02);
  }

  let z = 0.5;
  if (pose == 'sofa') {
    z = .57;
    for (const dx of [-.24,.06]) {
      p(dx,.00,.44,.19,.52,.18,pants);
      p(dx,.41,.09,.19,.18,.43,pants);
      p(dx,.4,.01,.20,.32,.13,shoe);
    }
  } else if (pose==='desk') {
    z = .64;
    for (const dx of [-.22,.04]) {
      p(dx,0,.54,.18,.36,.15,pants);
      p(dx,.23,.08,.18,.16,.50,pants);
      p(dx,.23,0,.18,.24,.1,shoe);
    }
  } else {
    const stride = walk ? Math.sin(gait)*.16 : 0;
    z += walk ? Math.abs(Math.sin(gait))*.055 : 0;
    for (const side of [-1,1]) {
      const dx=side*.14-.09, dy=stride*side;
      const lift=walk ? Math.max(0,Math.cos(gait)*side)*.1 : 0;
      p(dx,dy*.5-.09,.21+lift,.18,.2,.34,pants);
      p(dx,dy-.09,.06+lift,.18,.2,.25,pants);
      p(dx,dy-.09,lift,.18,.29,.11,shoe);
    }
  }

  // Torso
  p(-0.30, -0.18, z, 0.60, 0.36, 0.62, shirt);
  if (th==='mission' && !local) {
    // Flight jacket with a chest badge and a cyan stripe across the back.
    p(-.31,-.19,z+.02,.62,.38,.09,'#162844');
    if (dir==='back' || dir==='left') {
      p(-.27,-.23,z+.34,.54,.05,.17,'#162844');
      p(-.17,-.24,z+.39,.34,.05,.07,T[th].accent);
    } else {
      p(.05,.18,z+.31,.17,.05,.11,'#ffcb64');
    }
  } else if (dir==='front') p(-.09,.17,z+.42,.18,.02,.20,'#f4f4f4');

  // Arms (typing forward when seated at desk, waving when waiting, swinging when walking!)
  if (pose == 'desk') {
    for (const side of [-1,1]) {
      const tap = a.kind==='type' && !a.awaiting ? Math.max(0,Math.sin(t*15+side*1.6))*.06 : 0;
      const dx=side*.32-.075;
      p(dx,.06,z+.29,.15,.46,.15,shirt);
      p(dx,.49,z+.35+tap,.15,.16,.12,skin);
    }
  } else if (pose == 'wave') {
    const w = Math.sin(t*8)*0.12;
    p(-0.43, -0.10, z+0.20, 0.14, 0.20, 0.42, shirt);
    p(0.30, -0.10, z+0.44, 0.14, 0.20, 0.56, shirt);
    p(0.30+w, -0.10, z+0.98, 0.15, 0.20, 0.20, skin);
  } else {
    for (const side of [-1,1]) {
      const sw=walk ? -side*Math.sin(gait)*.14 : pose==='sofa' ? .16 : 0;
      p(side*.36-.07,sw*.5-.10,z+.17,.14,.21,.43,shirt);
      p(side*.36-.07,sw-.09,z+.07,.14,.19,.16,skin);
    }
  }
  if (local) {
    // The local helpers share a small shell, each with a distinct indicator.
    const light=a.kind==='wait'?'#ff785f':({Scout:'#47edcd',Relay:'#ffc657',Lint:'#92ccff',Lens:'#f694dd'})[a.customName];
    p(-.33,-.25,z+.61,.66,.5,.5,'#e1e9fa');
    p(.29,-.15,z+.69,.1,.32,.28,shirt);
    if(dir==='back') p(-.18,-.265,z+.78,.36,.04,.06,shirt);
    else {
      p(-.29,.24,z+.68,.58,.035,.33,'#202841');
      const blink=(t+hash(a.id)%5)%4<.16;
      for(const dx of [-.17,.08]) p(dx,.275,z+.79,.09,.025,blink?.03:.14,light);
    }
    p(-.04,-.04,z+1.11,.07,.07,.19,'#697399');
    p(-.085,-.085,z+1.28,.16,.16,.14,light);
    return;
  }
  p(-.26,-.22,z+.62,.52,.46,.48,skin);
  if (dir==='back' || dir==='left') {
    p(-.29,-.26,z+.66,.58,.12,.43,hair);
    p(.19,-.20,z+.82,.10,.31,.26,hair);
  } else {
    p(.19,-.22,z+.8,.09,.20,.26,hair);
    for (const dx of [-.16,.08]) p(dx,.24,z+.84,.08,.03,.09,'#171624');
    p(-.07,.24,z+.71,.15,.02,.045,'#90493f');
  }
  p(-.29,-.25,z+1.03,.58,.52,.17,hair);
  if (b.out) p(-0.22, 0.20, z+0.12, 0.44, 0.26, 0.30, '#c9a36a');
  if (th == 'loft') {
    // Tiny subtle glasses or ID lanyard vibe on Studio agents
    if (dir == 'front') p(-0.18, 0.245, z+0.85, 0.36, 0.015, 0.05, '#2b3a34');
  }
  // Subagents are identified by their tether and label, leaving the head clear.
}

function chair(x, y) {
  const cx = x, cy = y+1.4;
  contactShadow(cx-0.36, cy-0.30, 0.72, 0.66, 0.22);
  const c = th == 'loft' ? '#5e6e65' : th == 'night' ? '#5b3f47' : '#39405c';
  box(cx-0.28, cy-0.06, 0, 0.56, 0.1, 0.08, c);
  box(cx-0.05, cy-0.28, 0, 0.1, 0.56, 0.08, c);
  box(cx-0.05, cy-0.05, 0.08, 0.1, 0.1, 0.38, '#8b93ab');
  box(cx-0.32, cy-0.28, 0.44, 0.64, 0.58, 0.12, c);
  box(cx-.32,cy+.22,.56,.64,.12,.42,c);
}

function desk(x, y, b) {
  const c = T[th], a = b && b.a;
  const here = b && !b.path.length && !isIdle(a);
  const listening = here && state(a)===GROUP.listening;
  const col = here && SCREEN[listening ? 'listening' : a.kind];
  contactShadow(x-0.96, y+0.04, 2.02, 1.04, 0.26);
  // Glowing light spill illuminating the agent AND desk surface from the screen facing them!
  if (col) glow(x-0.12, y+0.68, 1.28, a.kind=='wait' ? 2.4 + Math.sin(t*6)*0.4 : 1.45, col+'48');

  for (const dx of [-0.86, 0.76]) for (const dy of [0.05, 0.75]) box(x+dx, y+dy, 0, 0.1, 0.1, 0.85, '#4b5066');
  box(x+0.34, y+0.12, 0.25, 0.44, 0.66, 0.6, shade6(c.desk, .82));
  box(x-0.92, y, 0.85, 1.84, 0.92, 0.11, c.desk);
  // Project color trim stripe on desk front
  if (a) flat(x-0.88, y+0.91, 1.76, 0.04, projColor(a.project), 0.96);

  // Desk lamp on back-left corner (warmer in Night & Studio!)
  box(x-0.84, y+0.14, 0.96, 0.16, 0.16, 0.06, '#39405c');
  box(x-0.79, y+0.19, 1.02, 0.05, 0.05, 0.28, '#5a6382');
  box(x-0.82, y+0.14, 1.28, 0.18, 0.16, 0.08, th=='loft' ? '#3a574f' : '#ffcf7d');
  if (th == 'night' && here) glow(x-0.7, y+0.28, 1.15, 1.35, '#ffb35c36');

  // Context stack sits behind the mug, away from the head silhouette.
  if (a) {
    const pages = Math.min(10, Math.ceil((a.tokens || 0) / 20000));
    for (let i = 0; i < pages; i++) {
      box(x+.61+(i%2)*.02,y+.08,.96+i*.036,.26,.34,.032,i%2?'#bac5d8':'#e6e9ed');
    }
  }

  // MONITOR AT BACK EDGE OF DESK — screen FACES `+y` TOWARD THE SEATED AGENT!
  box(x-0.22, y+0.12, 0.96, 0.22, 0.14, 0.16, '#2a3044');
  box(x-0.56, y+0.12, 1.10, 0.92, 0.10, 0.66, '#1a2030');
  // Screen face on the `+y` (front/agent-facing!) side of the monitor!
  box(x-0.51, y+0.22, 1.15, 0.82, 0.01, 0.56, col ? shade6(col, .34) : '#242c40');
  if (col) {
    for (let l = 0; l < 4; l++) {
      box(x-0.44, y+0.23, 1.60-l*0.12, 0.18 + ((l*5 + (listening || a.kind=='think'?0:(t*5|0))) % 6)*0.09, 0.01, 0.05, col);
    }
  }
  // Keyboard & mouse positioned near the agent (`y+0.55..0.82`)
  box(x-0.42, y+0.56, 0.96, 0.60, 0.24, 0.05, '#c3cbe0');
  for (let i = 0; i < 5; i++) box(x-0.37+i*0.11, y+0.61, 1.01, 0.07, 0.13, 0.02, '#59617c');
  box(x+0.26, y+0.62, 0.96, 0.13, 0.18, 0.05, '#c3cbe0');
  // Mug colored by provider (Claude orange / Codex teal)
  box(x+0.60, y+0.52, 0.96, 0.15, 0.15, 0.20, a ? srcColor(a) : '#e8e8ee');
  if (a && a.kind == 'wait') {
    box(x+0.42, y+0.18, 0.96, 0.18, 0.18, 0.26, Math.sin(t*8)>0 ? '#ff5d6c' : '#7a1f2b');
  }
}

function plant(x, y, potCol = '#a4573a') {
  contactShadow(x-0.06, y+0.02, 0.78, 0.72, 0.24);
  box(x, y, 0, 0.6, 0.6, 0.55, potCol);
  box(x-0.04, y-0.04, 0.55, 0.68, 0.68, 0.1, shade6(potCol, 1.15));
  box(x+0.25, y+0.25, 0.6, 0.1, 0.1, 0.7, '#5b3b25');
  const greens = th == 'loft' ? ['#3d7a53','#5b9968','#87b87a'] : ['#2f7d47','#47a455','#6cc35f'];
  for (let i = 0; i < 20; i++) {
    box(x+0.3+Math.sin(i*2.4)*0.34*(1-i/28)-0.15+Math.sin(t+i)*0.012,
        y+0.3+Math.cos(i*2.4)*0.34*(1-i/28)-0.15,
        0.85+i*0.055, 0.3, 0.3, 0.18, greens[i%3]);
  }
}

function tally() { return STATE.map((_,i) => floorAgents().filter(a => state(a) == i).length); }

function room() {
  const c = T[th], H = 4.2;
  poly(shade(c.f1,.5), [[0,12,0],[14,12,0],[14,12,-0.4],[0,12,-0.4]]);
  poly(shade(c.f1,.35), [[14,0,0],[14,12,0],[14,12,-0.4],[14,0,-0.4]]);

  // Theme-specific flooring! (Tiles in Mission, espresso planks in Night, warm oak herringbone in Studio)
  if (th == 'mission') {
    for (let x = 0; x < 14; x++) for (let y = 0; y < 12; y++) {
      flat(x,y,1,1,(x+y)%2?c.f1:c.f2);
      flat(x+0.05,y+0.05,0.9,0.04,'#4de1ff14');
    }
  } else {
    for (let y = 0; y < 12; y++) {
      flat(0, y, 14, 1, y%2 ? c.f1 : c.f2);
      for (let x = 0; x < 14; x += 2) {
        const off = y % 2 ? 1 : 0;
        flat((x+off)%14, y+0.04, 0.04, 0.92, th=='night' ? '#2e1c1544' : '#7a5d3b28');
      }
    }
  }

  // Lounge & walkway rugs
  flat(9.5, 0.1, 4.4, 2.9, shade(c.rug, .82));
  flat(9.7, 0.3, 4.0, 2.5, c.rug);
  if (th == 'night') {
    flat(10.0, 0.55, 3.4, 2.0, '#a35648');
    flat(10.2, 0.72, 3.0, 1.66, '#7a3438');
  }
  flat(4.5, 5.2, 5.2, 1.15, shade(c.rug, .92));
  // Soft light pools from windows
  const beamCol = th == 'loft' ? 'rgba(255,249,224,0.28)' : th == 'night' ? 'rgba(255,180,100,0.09)' : 'rgba(77,225,255,0.13)';
  poly(beamCol, [[1.2,0,0.01],[4.4,0,0.01],[5.2,3.4,0.01],[2.0,3.4,0.01]]);
  poly(beamCol, [[5.2,0,0.01],[8.4,0,0.01],[9.2,3.4,0.01],[6.0,3.4,0.01]]);
  poly(beamCol, [[0,0.9,0.01],[0,3.3,0.01],[2.9,4.1,0.01],[2.9,1.7,0.01]]);
  // Cozy cat cushion rug
  flat(11.4, 1.95, 1.35, 1.0, th=='loft' ? '#b8b09c' : '#5e4b6b', 0.015);
  flat(11.55, 2.08, 1.05, 0.74, th=='loft' ? '#e6dfd1' : '#856b96', 0.02);

  // Walls + wainscoting baseboards
  poly(c.w1, [[0,0,0],[0,12,0],[0,12,H],[0,0,H]]);
  poly(c.w2, [[0,0,0],[14,0,0],[14,0,H],[0,0,H]]);
  poly(shade(c.w1,.78), [[0,0,0],[0,12,0],[0,12,0.34],[0,0,0.34]]);
  poly(shade(c.w2,.78), [[0,0,0],[14,0,0],[14,0,0.34],[0,0,0.34]]);
  box(-0.3,0,H,0.3,12,0.14,c.cap);
  box(-0.3,-0.3,H,14.3,0.3,0.14,c.cap);
  flat(0,0,14,0.12,'#00000044');
  flat(0,0,0.12,12,'#00000044');

  // Clay brick and oak ribs give the two studios different silhouettes.
  if (th==='night') {
    for(let i=0;i<13;i++) for(let j=0;j<13;j++){
      const y=j+(i%2)*.5;
      if(y<12) poly((i+j)%3?'#57313a':'#633740',[[0,y,.34+i*.29],[0,y+.95,.34+i*.29],[0,y+.95,.60+i*.29],[0,y,.60+i*.29]]);
    }
  } else if (th==='loft') {
    for (const x of [.1,4.55,8.65,13.7]) {
      box(x,.02,0,.2,.17,4.5,'#936446');
      box(x,.02,4.3,.2,1.15,.2,'#b67e50');
    }
    for (const y of [0,3.55,8.55,11.75]) box(.02,y,0,.18,.21,4.36,'#916544');
    for(let i=0;i<5;i++) {
      const x=.5+i*1.65;
      poly('#fff4c93d',[[x,0,.02],[x+1.35,0,.02],[x+3.4,5,.02],[x+2.05,5,.02]]);
    }
  }

  // Theme-specific WINDOWS (Space+Earth / Rainy City Skyline / Daytime Drifting Clouds!)
  const win = (u, v, left) => {
    const Q = (s,z) => left ? [0,s,z] : [s,0,z];
    const r = (a,b,z,w,col) => poly(col,[Q(a,z),Q(b,z),Q(b,w),Q(a,w)]);
    r(u-0.15,v+0.15,1.45,3.65,c.cap);
    r(u,v,1.6,3.5,c.sky);

    if (th == 'mission') {
      for (let i = 0; i < 20; i++) {
        const s = u + (i*0.77)%(v-u-0.1), z = 1.7 + (i*0.53)%1.7;
        r(s,s+0.05,z,z+0.05,Math.sin(t*2+i)>-0.6?'#fff':'#667');
      }
      if (u == 5.2 && !left) {
        const disc = (s,z,R,col) => poly(col,[...Array(12)].map((_,i)=>Q(s+Math.cos(i*0.524)*R,z+Math.sin(i*0.524)*R)));
        disc(6.9,2.5,0.8,'#2f6fd0'); disc(6.7,2.75,0.3,'#4fbf7a'); disc(7.15,2.25,0.22,'#4fbf7a');
      }
    } else if (th == 'night') {
      for (let i=0;i<8;i++) r(u,v,1.6+i*.24,1.85+i*.24,['#de796b','#af5971','#8c4c6a','#633e61','#493457','#352d51','#282342','#211f3e'][i]);
      if (!left) {
        const moon = (x,z,r,c)=>poly(c,Array.from({length:24},(_,i)=>Q(x+Math.cos(i*Math.PI/12)*r,z+Math.sin(i*Math.PI/12)*r)));
        moon(6.7,3.05,.31,'#ffdea3'); moon(6.82,3.15,.25,'#352d51');
      }
      const blds = Math.round((v-u)*2.1), bw = (v-u)/blds;
      for (let i=0;i<blds;i++) {
        const bu=u+i*bw, bh=1.94+((i*7+Math.round(u))%11)*.089;
        r(bu,bu+bw,1.6,bh,i%2?'#19192d':'#29233c');
        if (i%4===0) r(bu+.14,bu+.18,bh,bh+.22,'#17172a');
        for (let wy=1.7;wy<bh-.1;wy+=.19) for(let j=0;j<2;j++) {
          const wx=bu+.09+j*.18;
          if(Math.sin(wx*8+wy*5)>.02) r(wx,wx+.08,wy,wy+.09,j?'#f0a74c':'#f6d794');
        }
      }
      // Animated diagonal rain streaks sliding down window glass!
      for (const d of rainDrops) {
        const ru = u + ((d.u + d.v*0.3) % 0.94) * (v - u);
        const rz = 1.65 + (1 - ((d.v + t*d.spd) % 1)) * 1.75;
        r(ru, ru+0.03, rz, Math.min(3.48, rz+0.16), '#9ec5ff66');
      }
    } else {
      // Soft architectural studio sky with drifting clouds & horizon greenery!
      // Inset arched greenhouse transom and layered hills.
      const mid=(u+v)/2;
      for (const [radius,col] of [[(v-u)/2+.14,c.cap],[(v-u)/2,'#a7c9d4']]) {
        poly(col,Array.from({length:19},(_,i)=>Q(mid+radius*Math.cos(i*Math.PI/18),3.45+radius*.34*Math.sin(i*Math.PI/18))));
      }
      r(u,v,1.6,2.0,'#83a484');
      for(let i=0;i<11;i++) {
        const a=u+i*(v-u)/11;
        r(a,a+(v-u)/11,1.6,2.1+Math.sin(i*1.8)*.16,i%2?'#749a77':'#a0b685');
      }
      for (let i = 0; i < 2; i++) {
        const cu = u + ((t*0.18 + i*1.7 + u*0.2) % (v - u - 0.9));
        const cz = 2.65 + (i%2)*0.36;
        r(cu, cu+0.8, cz, cz+0.26, '#eef2ea');
        r(cu+0.16, cu+0.64, cz+0.22, cz+0.36, '#f4f6f0');
      }
    }

    r((u+v)/2-0.05,(u+v)/2+0.05,1.6,3.5,c.cap);
    if (th == 'loft') r(u,v,2.45,2.54,c.cap); // Industrial black horizontal mullion bar!
    poly('#ffffff14',[Q(u,1.6),Q(u+0.6,1.6),Q(u+1.6,3.5),Q(u+1,3.5)]);
    r(u-0.25,v+0.25,1.35,1.47,shade(c.w1,1.35));
  };
  if (th==='night') {
    win(.65,8.4); win(8.95,11.4,1);
    for(const x of [2.4,6.35]) box(x,.02,1.47,.085,.08,2.16,c.cap);
    // Keep the pendant over the window alcove. The library has its own light.
    {
      const y=10.7;
      box(.5,y,3.3,.04,.04,.95,'#282032');
      box(.25,y-.25,3.02,.54,.54,.32,'#d58c43');
      box(.34,y-.16,2.94,.34,.34,.09,'#ffdc90');
      glow(.5,y,3,1.8,'#ff9b414f');
    }
  } else {
    win(1.2,4.4); win(5.2,8.4); win(.9,3.3,1); win(9,11.3,1);
  }
  if(th==='loft') {
    for(const x of [1.05,4.66,8.45,12.9,13.52]){
      for(let j=0;j<2;j++) box(x+.38*j,.22,3.41,.03,.03,.91,'#846033');
      box(x-.04,.08,3.13,.49,.39,.33,'#b46440');
      for(let j=0;j<10;j++) box(x+.13+Math.sin(j*1.4+x)*.17,.35,3.47-j*.12,.21,.18,.17,j%2?'#548245':'#84a851');
    }
  }

  // Framed wall art
  for (const u of [8.9, 11.2]) {
    poly('#6e4832',[[u,0,2.2],[u+1.2,0,2.2],[u+1.2,0,3.4],[u,0,3.4]]);
    poly('#e9e2d0',[[u+0.1,0,2.3],[u+1.1,0,2.3],[u+1.1,0,3.3],[u+0.1,0,3.3]]);
    poly(u==8.9 ? (th=='night'?'#d97742':'#4a78c2') : (th=='loft'?'#4e856d':'#e07a52'),
         [[u+0.3,0,2.8],[u+0.6,0,3.1],[u+0.9,0,2.8],[u+0.6,0,2.5]]);
  }

  // Live wall whiteboard / status monitor
  poly(th=='loft'?'#4e5953':'#151b2c',[[0,4,1.3],[0,8.3,1.3],[0,8.3,3.7],[0,4,3.7]]);
  poly(th=='loft'?'#f0f2ec':th=='night'?'#1a121b':'#07131f',[[0,4.15,1.45],[0,8.15,1.45],[0,8.15,3.55],[0,4.15,3.55]]);
  const n = tally();
  [GROUP.working,GROUP.needs,GROUP.finished].forEach((s,i) => {
    const y = 7.6 - i*1.25, h = 0.14 + Math.min(n[s], 8)*0.22;
    poly(TONES[STATE[s][1]][0],[[0,y,1.65],[0,y-0.7,1.65],[0,y-0.7,1.65+h],[0,y,1.65+h]]);
  });
}

function updateCat(dt) {
  if (cat.purr > 0) cat.purr = Math.max(0, cat.purr - dt);
  const dx = cat.tx - cat.x, dy = cat.ty - cat.y, dist = Math.hypot(dx, dy);
  if (dist > 0.05) {
    const spd = dt * 1.1;
    cat.x += dx/dist * Math.min(spd, dist);
    cat.y += dy/dist * Math.min(spd, dist);
  } else {
    cat.wait -= dt;
    if (cat.wait <= 0) {
      const spots = [[11.9,2.15],[9.4,2.15],[6.3,2.15],[3.4,2.15],[1.9,2.15]];
      const pick = spots[Math.floor(Math.random()*spots.length)];
      cat.tx = pick[0]; cat.ty = pick[1];
      cat.wait = 9 + Math.random()*11;
    }
  }
}

function drawCat() {
  const s = Math.sin(t*1.8)*0.03;
  const walking = Math.hypot(cat.tx - cat.x, cat.ty - cat.y) > 0.05;
  const bob = walking ? Math.abs(Math.sin(t*8))*0.06 : 0;
  contactShadow(cat.x-0.06, cat.y+0.02, 0.96, 0.62, 0.24);
  box(cat.x, cat.y, bob, 0.72, 0.52, 0.3+s, '#d98b3a');
  box(cat.x+0.52, cat.y+0.2, bob, 0.38, 0.38, 0.3, '#e9a35a');
  box(cat.x+0.56, cat.y+0.25, bob+0.3, 0.1, 0.1, 0.14, '#d98b3a');
  box(cat.x+0.78, cat.y+0.25, bob+0.3, 0.1, 0.1, 0.14, '#d98b3a');
  box(cat.x-0.1, cat.y+0.35, bob+0.08, 0.52, 0.12, 0.12, '#b86f28');
}

function scene() {
  const list = [...bodies.values()];
  const q = [], add = (d,f) => q.push([d,f]);

  // Corner storage
  add(1, () => {
    if (th == 'mission') {
      for (let i = 0; i < 2; i++) {
        const y = 0.2 + i*1.15;
        box(0.1,y,0,0.85,1,2.7,'#323b55');
        for (let z = 0; z < 8; z++) for (let j = 0; j < 3; j++) {
          const on = Math.sin(t*4+z*3+j*5+i) > 0;
          box(0.95,y+0.15+j*0.26,0.3+z*0.29,0.02,0.14,0.07,on?'#5dff9b':'#24533f');
        }
      }
    } else if (th == 'night') {
      // Walnut bookcase. Draw the near end panel last to hide the shelf ends.
      const spine=(x,y,z,w,h,col)=>poly(col,[[x,y,z],[x,y+w,z],[x,y+w,z+h],[x,y,z+h]]);
      const cloth=['#bd6553','#79969e','#d1a063','#80526a','#63938b','#e2c29a','#556483'];
      contactShadow(.06,.12,1.12,2.61,.39);
      box(.1,.16,0,.93,2.4,.15,'#653c36');
      box(.12,.18,.15,.78,2.36,3.12,'#462834');
      box(.1,.16,.15,.96,.12,3.12,'#99604c');
      for (const y of [.29,1.38]) {
        box(.91,y,.17,.13,1.05,.40,'#955640');
        box(1.04,y+.36,.34,.06,.33,.06,'#ebbb68');
      }
      for(let row=0;row<4;row++){
        const z=.68+row*.65;
        box(.14,.28,z-.09,.92,2.16,.09,'#b67a50');
        for(let i=0;i<10;i++){
          const y=.32+i*.207;
          if ((row===1 && i<3) || (row===3 && i>=7)) {
            if (i===0 || i===7) for(let j=0;j<3;j++)
              box(.73,y+.03*(j%2),z+j*.13,.29,.55,.13,cloth[row+j]);
            continue;
          }
          const h=.34+((row*7+i*3)%5)*.045, x=1.02-(i%3)*.02;
          box(.73,y,z,x-.73,.19,h,cloth[(i+row*3)%cloth.length]);
          spine(x,y,z,.19,h,cloth[(i+row*3)%cloth.length]);
          if ((i+row)%3===0) spine(x,y+.025,z+h-.12,.14,.045,'#ffdfa2');
        }
      }
      box(.1,2.44,.15,.96,.12,3.12,'#98604b');
      box(.22,2.56,.36,.71,.025,2.7,'#673c38');
      box(.27,2.585,.42,.61,.025,2.58,'#865041');
      box(.06,.10,3.27,1.06,2.52,.13,'#986149');
      spine(1.07,.3,3.22,2.12,.045,'#ffd18d');
      for(const y of [.85,1.88]) glow(1.04,y,3.12,.86,'#fc963646');
    } else {
      // Studio drafting cabinet & terracotta mini plants
      box(0.1, 0.2, 0, 0.85, 2.2, 1.5, '#d5cec0');
      box(0.25, 0.4, 1.5, 0.55, 0.55, 0.35, '#a66246');
      box(0.2, 0.35, 1.85, 0.65, 0.65, 0.32, '#5a9465');
      box(0.25, 1.4, 1.5, 0.5, 0.6, 0.16, '#87a899');
    }
  });

  // Sofa lounge (with distinct cushion dividers matching sofaSeats!)
  add(9.2, () => {
    const sc = T[th].sofa;
    box(9.8, 0.15, 0, 4.0, 1.15, 0.42, sc);
    box(9.8, 0.15, 0.42, 4.0, 0.28, 0.78, sc);
    for (const sx of [9.8, 13.55]) box(sx, 0.15, 0.42, 0.25, 1.15, 0.28, sc);
    for (let i = 1; i < 4; i++) box(9.8+i, 0.43, 0.42, 0.04, 0.85, 0.02, shade6(sc, .6));
  });

  // Coffee station
  add(10, () => {
    box(8.7,0.2,0,0.7,0.6,1,'#596079');
    box(8.75,0.25,1,0.6,0.5,0.6,'#22283a');
    box(8.9,0.76,1.3,0.08,0.02,0.08,'#ff9f43');
    box(8.95,0.6,1,0.18,0.18,0.2,'#fff');
  });

  // Plants (extra greenery in Studio theme!)
  const potCol = th == 'loft' ? '#b36b4d' : th == 'night' ? '#8c4f3d' : '#a4573a';
  const plantPos = th == 'loft' ? [[.3,11],[.3,3.5],[.25,7.6],[.3,2.7]] : [[.3,11],[.25,3.6]];
  for (const [x,y] of plantPos) add(x+y, () => plant(x, y, potCol));

  add(8, () => {
    box(0.15,8.8,0,0.9,1.3,1.3,th=='loft'?'#b8c2b6':'#565e78');
    for (let i = 0; i < 3; i++) box(1.05,9.2,0.25+i*0.4,0.03,0.5,0.08,'#dfe5f5');
  });

  // Smaller teams trade spare desk bays for shared work tables and planters.
  if (roomId) {
    for(let i=floorSize;i<desks.length;i++) {
      const [x,y]=desks[i];
      if(i%3===0) add(x+y,()=>plant(x-.3,y+.15,potCol));
      else if(i%3===1) add(x+y,()=>{
        flat(x-1.05,y-.25,2.1,1.75,T[th].rug);
        box(x-.7,y+.1,0,1.4,.75,.49,T[th].desk);
        box(x-.56,y+.23,.49,.45,.43,.04,'#efe5c5');
        box(x+.2,y+.3,.49,.26,.23,.21,projColor(floorAgents()[0]?.project));
      });
    }
  }
  desks.forEach(([x,y], i) => {
    if (i>=floorSize) return;
    const b = list.find(v => v.desk == i);
    add(x + y + 0.55, () => desk(x, y, b));
    add(x + y + 1.25, () => chair(x,y));
    if (b && !b.path.length && b.targetPose==='desk' && b.x===b.to[0] && b.y===b.to[1])
      add(x+y+1.8,()=>box(x-.32,y+1.62,.56,.64,.12,.42,th==='loft'?'#5e6e65':th==='night'?'#5b3f47':'#39405c'));
  });

  add(cat.x + cat.y, drawCat);
  list.forEach(b => add(b.x + b.y + (b.targetPose=='sofa' && !b.path.length ? 0.35 : 0.1), () => person(b)));
  q.sort((a,b) => a[0] - b[0]).forEach(e => e[1]());
}

function drawOverlays() {
  // Warm hanging string lights in Night Studio!
  if (th == 'night') {
    o.save();
    o.strokeStyle = '#3b2429'; o.lineWidth = 1.5;
    o.beginPath();
    const [sx1,sy1] = P(0.3, 0.08, 3.85), [sx2,sy2] = P(13.6, 0.08, 3.85);
    o.moveTo(sx1, sy1); o.quadraticCurveTo((sx1+sx2)/2, (sy1+sy2)/2 + 18, sx2, sy2); o.stroke();
    for (let i = 1; i < 11; i++) {
      const f = i / 11;
      const bx = sx1 + (sx2-sx1)*f;
      const by = (1-f)*(1-f)*sy1 + 2*(1-f)*f*((sy1+sy2)/2+18) + f*f*sy2;
      const pulse = 0.75 + Math.sin(t*2.5 + i*1.3)*0.2;
      o.fillStyle = `rgba(255, 198, 108, ${pulse})`;
      o.beginPath(); o.arc(bx, by+2, 3.2, 0, Math.PI*2); o.fill();
      o.fillStyle = 'rgba(255, 190, 90, 0.16)';
      o.beginPath(); o.arc(bx, by+2, 10, 0, Math.PI*2); o.fill();
    }
    o.restore();
  }

  // Real-time wall clock centered neatly between the two framed wall paintings
  const [cx,cy] = P(10.65, 0.06, 2.85);
  const now = new Date();
  o.save();
  o.fillStyle = th == 'loft' ? '#f9faf7' : T[th].panel;
  o.strokeStyle = th == 'loft' ? '#3a4a44' : T[th].cap;
  o.lineWidth = 2.2;
  o.beginPath(); o.arc(cx, cy, Math.max(9, S*0.42), 0, Math.PI*2); o.fill(); o.stroke();
  const r = Math.max(7, S*0.32);
  const hA = ((now.getHours()%12) + now.getMinutes()/60) * Math.PI/6 - Math.PI/2;
  const mA = now.getMinutes() * Math.PI/30 - Math.PI/2;
  o.strokeStyle = T[th].ink; o.lineWidth = 2;
  o.beginPath(); o.moveTo(cx,cy); o.lineTo(cx+Math.cos(hA)*r*0.55, cy+Math.sin(hA)*r*0.55); o.stroke();
  o.lineWidth = 1.4; o.strokeStyle = T[th].accent;
  o.beginPath(); o.moveTo(cx,cy); o.lineTo(cx+Math.cos(mA)*r*0.82, cy+Math.sin(mA)*r*0.82); o.stroke();
  o.restore();

  // Coffee steam wisps
  const [stx,sty] = P(9.04, 0.69, 1.35);
  o.save(); o.fillStyle = T[th].ink;
  for (let i = 0; i < 3; i++) {
    const f = (t*0.55 + i/3) % 1;
    o.globalAlpha = (1-f)*0.32;
    o.beginPath(); o.arc(stx + Math.sin(t*2+i*2)*4, sty - f*20, 2 + f*3.5, 0, Math.PI*2); o.fill();
  }
  o.restore();

  // Subagent glowing tether beams
  o.save(); o.setLineDash([5, 5]); o.lineDashOffset = -t*18; o.lineWidth = 1.6;
  for (const b of bodies.values()) {
    const a = b.a; if (!a.sub || !a.parentId || (isIdle(a)&&hoverId!==a.id&&sel!==a.id)) continue;
    const parent = [...bodies.values()].find(p => p.a.threadId === a.parentId || p.a.sessionKey == a.parentId || p.a.id == a.parentId);
    if (!parent) continue;
    const [x1,y1] = P(b.x, b.y, 1.2), [x2,y2] = P(parent.x, parent.y, 1.35);
    o.strokeStyle = srcColor(a) + 'bb';
    o.beginPath(); o.moveTo(x1,y1); o.quadraticCurveTo((x1+x2)/2, Math.min(y1,y2)-22, x2, y2); o.stroke();
  }
  o.restore();

  for (let i = hearts.length - 1; i >= 0; i--) {
    const h = hearts[i]; h.life -= 0.016; h.z += 0.02;
    if (h.life <= 0) { hearts.splice(i,1); continue; }
    const [hx,hy] = P(h.x, h.y, h.z);
    o.save(); o.globalAlpha = h.life; o.fillStyle = '#ff6b81'; o.font = '700 13px sans-serif';
    o.fillText('♥', hx + Math.sin(h.z*4)*5, hy); o.restore();
  }
  if (Math.hypot(cat.tx - cat.x, cat.ty - cat.y) <= 0.05) zs(cat.x+0.4, cat.y+0.2, 0.7);
}

function zs(x,y,z) {
  const [a,b] = P(x,y,z);
  o.fillStyle = T[th].ink;
  for (let i = 0; i < 3; i++) {
    const f = (t*0.6 + i/3) % 1;
    o.globalAlpha = (1-f)*0.85; o.font = '700 ' + (8 + f*8) + 'px monospace';
    o.fillText('z', a + f*14 + 4, b - f*24);
  }
  o.globalAlpha = 1;
}

function label(b, used) {
  const a = b.a, info = agentStatus(a), s = info.group;
  const dim = (filterState !== null && s !== filterState) || (filterSrc && a.source !== filterSrc) || (searchTxt && !filteredAgents().includes(a));
  let [px,py] = P(b.x, b.y, a.sub ? 2.05 : 2.45);
  if (isIdle(a) && !a.job && !b.path.length) zs(b.x, b.y, 1.85);
  const fullName=agentName(a);
  const name=fullName.length>22?fullName.slice(0,20)+'…':fullName;
  const focus = sel == a.id || hoverId == a.id, showWord = focus || s == 0 || b.out || b.boost > t;
  const text = b.out ? `${name}: clearing desk`
    : b.boost > t ? `${name}: on it!`
    : `${a.sub?'↳ ':isLead(a)?'★ ':''}${name}${a.job||showWord?' · '+(info.short||info.word):''}`;
  const nameFont = '600 11px "Segoe UI",system-ui,sans-serif', aboutFont = '10px "Segoe UI",system-ui,sans-serif';
  // A crowded floor keeps the names and shows what each one is about on hover.
  let about = !a.job && !b.out && (focus || !compactLabels && floorAgents().length <= 10) ? agentAbout(a) : '';
  o.font = aboutFont;
  const room = focus ? 230 : 140;
  if (o.measureText(about).width > room) { while (about && o.measureText(about+'…').width > room) about = about.slice(0,-1); about = about.trimEnd()+'…'; }
  const aboutWidth = about ? o.measureText(about).width : 0;
  o.font = nameFont;
  const w = Math.max(o.measureText(text).width + 28, aboutWidth + 14), h = about ? 32 : 19;
  const vw = ov.clientWidth || 800;
  px = Math.max(w/2 + 6, Math.min(vw - w/2 - 6, px));
  const anchor = [px,py];
  py = Math.max(h + 8, py);
  for (let guard = 0; guard < 14; guard++) {
    const hit = used.find(r => Math.abs(r[0]-px) < (r[2]+w)/2 + 4 && py-h < r[1]+4 && r[1]-r[3] < py+4);
    if (!hit) break;
    py = hit[1] - hit[3] - 5;
  }
  used.push([px,py,w,h]);
  labelBoxes.push({id:a.id, x:px-w/2, y:py-h, w, h});

  o.save();
  if (dim && sel != a.id) o.globalAlpha = 0.35;
  if (anchor[1]-py>12) {
    o.strokeStyle=srcColor(a);o.lineWidth=1;
    o.beginPath();o.moveTo(px,py);o.lineTo(...anchor);o.stroke();
  }
  const rx = px - w/2, ry = py - h;
  o.fillStyle = s == 0 ? TONES.needs[0] : T[th].panel;
  o.beginPath();
  if (o.roundRect) o.roundRect(rx, ry, w, h, 5); else o.rect(rx, ry, w, h);
  o.fill();
  o.strokeStyle = sel == a.id ? T[th].accent : hoverId == a.id ? T[th].ink : srcColor(a);
  o.lineWidth = sel == a.id ? 2.5 : 1.4;
  o.stroke();
  o.fillStyle = s == 0 ? '#210308' : T[th].ink;
  o.fillText(text, rx + 21, ry + 13.5);
  if (about) {
    o.font = aboutFont;
    o.fillStyle = s == 0 ? '#210308' : T[th].muted || T[th].ink;
    o.fillText(about, rx + 7, ry + 26);
  }
  // A slow swell sets listening apart from idle. Reduced motion holds t at 0, fully opaque.
  if (s == GROUP.listening) o.globalAlpha *= .8 + .2*Math.cos(t*1.5);
  drawStatus(o, info, rx + 6, ry + 4, 11, s == 0 ? '#210308' : toneColor(info.tone, th));
  o.restore();
}

// Both drawing contexts use CSS coordinates. Only Retro quantizes geometry.
function rasterSize(w,h,dpr,quality) {
  const block = quality==='retro' ? Math.max(2,Math.round(w/480)) : 0;
  const density = block ? 1/block : quality==='eco' ? Math.min(1,dpr) : dpr;
  const safeScale = Math.min(density, Math.sqrt(16777216/Math.max(1,w*h)),8192/Math.max(w,h,1));
  return {width:Math.max(1,Math.round(w*safeScale)),height:Math.max(1,Math.round(h*safeScale)),block};
}
function fitCanvas(el,ctx,size,w,h) {
  if (el.width!==size.width || el.height!==size.height) {
    el.width=size.width;
    el.height=size.height;
  }
  ctx.setTransform(size.width/w,0,0,size.height/h,0,0);
  ctx.clearRect(0,0,w,h);
}
const stage=$('#stage'), quality=$('#quality');
try { if (['eco','retro','native'].includes(localStorage.officeQuality)) quality.value=localStorage.officeQuality; } catch {}
function changeQuality() {
  stage.classList.toggle('retro',quality.value==='retro');
  try { localStorage.officeQuality=quality.value; } catch {}
}
quality.onchange=changeQuality;
changeQuality();
const isExpanded=()=>document.fullscreenElement===stage || stage.classList.contains('expanded');
function syncFull() {
  const label=isExpanded()?'Exit full screen':'Full screen';
  $('#fullView').title=label+' (F)';
  $('#fullView').setAttribute('aria-label',label);
  $('#fullView').textContent=isExpanded()?'Exit':'⛶';
}
$('#fullView').onclick=async()=>{
  if (document.fullscreenElement===stage) await document.exitFullscreen();
  else if (stage.classList.contains('expanded')) stage.classList.remove('expanded');
  else {
    try { await stage.requestFullscreen(); }
    catch { stage.classList.add('expanded'); }
  }
  syncFull();
};
document.addEventListener('fullscreenchange',syncFull);
const motion=matchMedia('(prefers-reduced-motion: reduce)');
let last = 0;
function frame(ms) {
  const d = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (!w || !h || (quality.value==='eco' && ms-last<32)) { requestAnimationFrame(frame);return; }
  const dt = Math.min(0.1, (ms - last)/1000 || 0.016); last = ms; t = motion.matches ? 0 : ms/1000;
  const size=rasterSize(w,h,d,quality.value);
  K=size.block;
  fitCanvas(cv,g,size,w,h);
  fitCanvas(ov,o,rasterSize(w,h,d,'native'),w,h);
  const dimensions=size.width+' × '+size.height;
  if ($('#displaySize').textContent!==dimensions) { $('#displaySize').textContent=dimensions; quality.title=dimensions; }
  S = Math.min(w/27, h/19) * zoom;
  OX = w/2 - S + panX;
  OY = (h - 17.5*S)/2 + 4.5*S + panY;

  const arr = [...bodies.values()];
  if (motion.matches) {
    for (const b of arr) { b.path=[]; [b.x,b.y]=b.to; b.boost=0; }
    hearts.length=0;
  } else {
    moveAgents(arr,dt);
    updateCat(dt);
  }
  room();
  scene();
  labelBoxes.length = 0;
  if (sharing) { requestAnimationFrame(frame); return; }
  drawOverlays();
  const used = [];
  arr.sort((a,b) => {
    const ap = sel == a.a.id ? 2 : state(a.a) == 0 ? 1 : 0;
    const bp = sel == b.a.id ? 2 : state(b.a) == 0 ? 1 : 0;
    if (ap != bp) return ap - bp;
    return (b.x + b.y) - (a.x + a.y);
  }).forEach(b => label(b, used));
  requestAnimationFrame(frame);
}
