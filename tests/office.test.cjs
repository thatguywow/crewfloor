const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
const scripts = Array.from(html.matchAll(/<script src="(ui\/[a-z-]+\.js)"><\/script>/g), m => m[1]);
const script = scripts.map(name => {
  const src = fs.readFileSync(require.resolve('../'+name), 'utf8');
  new vm.Script(src, {filename:name});
  return src;
}).join('\n');
new vm.Script(script);
function part(from, to) {
  const i = script.indexOf(from), j = script.indexOf(to, i);
  assert(i >= 0 && j > i);
  return script.slice(i, j);
}
const route=vm.runInNewContext(part('function recommendation','const localRole')+'\nrecommendation');
for (const [task,role] of [['inspect the layout','Lens'],['check hook delivery','Relay'],['parse PowerShell','Lint'],['find merge markers','Scout'],['add tests','Testing'],['update the readme','Documentation'],['check dependencies','Architecture'],['new button','Frontend']]) assert.equal(route(task),role);
const rect=vm.runInNewContext(part('function overlapsRect','function inspectOffice')+'\noverlapsRect');
assert(rect({x:1,y:1,w:6,h:4},{x:3,y:4,w:4,h:3}));
assert(!rect({x:1,y:1,w:6,h:4},{x:7,y:4,w:4,h:3}));
const board=vm.runInNewContext('const tickets=[{id:1}];'+part('const blocked=t','function prepareDraft')+'\n({tickets,blocked})');
assert(board.blocked({depends:1}));
board.tickets[0].accepted=true;
assert(!board.blocked({depends:1}));
const wf=vm.runInNewContext('let demo=false,tickets=[];'+part('let workflowRevision=', 'async function workflowChange')+
  '\n({applyWorkflow,get:()=>tickets,setDemo:()=>demo=true})');
wf.applyWorkflow({revision:2,tasks:[{id:1,accepted:false}]});
const task=wf.get()[0]; task.busy=true;
wf.applyWorkflow({revision:3,tasks:[{id:1,accepted:true}]});
assert(wf.get()[0]===task && task.busy && task.accepted);
wf.applyWorkflow({revision:1,tasks:[]});
assert.equal(wf.get().length,1);
wf.setDemo();
wf.applyWorkflow({revision:4,tasks:[]});
assert.equal(wf.get().length,1);
const rasterSize=vm.runInNewContext(part('function rasterSize','function fitCanvas')+'\nrasterSize');
for (const [w,h,dpr] of [[1920,1080,1],[1920,1080,2],[3840,2160,1],[1366,768,1.25],[390,844,3]]) {
  const native=rasterSize(w,h,dpr,'native');
  assert.equal(native.width,Math.round(w*dpr));
  assert.equal(native.height,Math.round(h*dpr));
  assert.equal(native.block,0);
}
assert.equal(rasterSize(1920,1080,2,'retro').width,480);
assert.equal(rasterSize(1920,1080,2,'eco').width,1920);
assert(rasterSize(7680,4320,2,'native').width<7680);
const workers=vm.runInNewContext("const helperRoles={Scout:'markers',Lint:'syntax'};"+part('function workerAgents','function snapshotText')+'\nworkerAgents');
const job={key:'new',cwd:'C:/code',role:'Scout',mode:'local',started:new Date().toISOString(),status:'Report ready',issues:1};
const roster=workers([job,{...job,key:'old'},{...job,role:'Lint',status:'Checking'}, {...job,cwd:'C:/other',issues:0},
  {...job,role:'Relay',started:new Date(Date.now()-1810000).toISOString()},{key:'provider'}]);
assert.equal(roster.length,3);
assert.equal(roster[0].job,'new');
assert.deepEqual(Array.from(roster,a=>a.kind),['wait','read','done']);
assert(roster.every(a=>a.tokens===0 && a.source==='local' && !a.hooked));
const office = vm.runInNewContext([
  'let agents=[], bodies=new Map(), fired=new Set();',
  part('const desks =', 'const P ='),
  part('const routeCache', 'function person'),
  part('function renderDiffHtml','// --- Commands'),
  `({desks,sofaSeats,buildPath,moveAgents,agents,bodies,sync,overlaps,estCost,projectKey,buildAskDiffHtml})`
].join('\n'));
for (const [x,y] of office.desks) {
  for (const seat of [...office.sofaSeats,[13.6,11.6]]) {
    const path = office.buildPath(x,y+1.4,...seat);
    assert(path.length, 'all seats must be reachable');
    let prev = [x,y+1.4];
    for (const point of path) {
      assert(Math.abs(Math.hypot(point[0]-prev[0],point[1]-prev[1])-.2)<1e-6);
      prev = point;
    }
  }
}
const floors=vm.runInNewContext("const desks=Array(12);"+part('let deck=0','let roomId =')+'\n({seatRoster,get:()=>decks})');
const crowd=Array.from({length:44},(_,id)=>({id,source:id>=30?'local':'codex'}));
floors.seatRoster(crowd);
assert.deepEqual(Array.from(floors.get(),d=>d.members.length),[12,12,6,12,2]);
floors.seatRoster(crowd.reverse());
assert.equal(floors.get()[0].members[0].id,0);
assert.equal(floors.get()[4].name,'Lab 2');
assert.equal(new Set(floors.get().flatMap(d=>d.members.map(a=>a.id))).size,44);
const meter=vm.runInNewContext("const projectKey=a=>a.cwd,esc=String;"+part('function rateLabel','function usageLabel')+'\n({measureUsage,observed,rateLabel})');
for (const n of [100,120,120,5,11]) meter.measureUsage([{sessionKey:'a',cwd:'p',sessionTokens:n}]);
assert.equal(meter.observed.get('p').delta,26);
assert(meter.rateLabel({rateUsed:86,rateWindow:300,secondaryUsed:12,secondaryWindow:10080}).includes('7d · 12%'));
assert.equal(meter.rateLabel({rateUsed:5,rateReset:1}),'');
const {agents,bodies,sync,moveAgents} = office;
for(let i=0;i<12;i++) agents.push({id:'lead'+i,kind:'type'});
sync();
for(let wave=0; wave<6;wave++) {
  for (let i=0; i<agents.length; i++) agents[i].kind = Math.floor(i/4)===wave%3 ? 'done':'type';
  sync();
  const group = [...bodies.values()];
  for (let frame=0;frame<60*32;frame++) {
    moveAgents(group,1/60);
    for (let i=0;i<group.length;i++) {
      const a=group[i];
      for (let j=i+1;j<group.length;j++) {
        const b=group[j];
        assert(Math.hypot(a.x-b.x,a.y-b.y)>.73,'actors crossed');
      }
    }
  }
  for (const b of group) assert.deepEqual([b.x,b.y],[...b.to],'agent stuck '+b.a.id);
}
Object.assign(agents[0],{cwd:'C:/a/client',edits:['src/app.js']});
Object.assign(agents[1],{cwd:'C:/b/client',edits:['src/app.js']});
assert.equal(office.overlaps(agents[0]),'');
agents[1].cwd='c:/a/CLIENT';
assert.equal(office.overlaps(agents[0]),'app.js');
const map=vm.runInNewContext("const state=a=>a.kind==='done'?2:a.kind==='quiet'?3:1;"+part('function fileOwnership','function renderFileMap')+'\nfileOwnership');
const room={cwd:agents[0].cwd,key:office.projectKey(agents[0]),members:agents.slice(0,2)};
agents[1].edits=['C:/a/client/src/APP.js'];
assert.equal(map([room],'')[0].open.length,2);
assert.equal(map([room],'other-room').length,0);
agents[1].kind='quiet';
agents[1].edits=['src/app.js'];
assert.equal(map([room],'')[0].open.length,1);
assert.equal(office.overlaps(agents[0]),'');
const brief=vm.runInNewContext(part('function verificationBrief','function showCoverage')+'\nverificationBrief');
const draft=brief({outside:['file.txt'],removed:['old.md'],markers:['a.js'],syntax:['x.ps1'.repeat(500)]});
assert(draft.length===1200 && draft.includes('file.txt') && draft.includes('old.md') && draft.includes('a.js'));
assert.equal(office.estCost({inTok:0,cacheTok:1000,tokens:1000}).toFixed(5),'0.00030');
const diff=office.buildAskDiffHtml({oldStr:'<b>',newStr:'hello'});
assert(diff.includes('diff-add') && diff.includes('diff-del') && !diff.includes('<b>'));

// Run the ordered scripts in a shared browser-like scope. Compiling a joined
// script alone would hide accidental references to a later file at startup.
function checkDemoBoot() {
  const elements=new Map();
  function get(name) {
    if (!elements.has(name)) elements.set(name,{
      dataset:{}, style:{setProperty(){}}, classList:{add(){},remove(){},toggle(){},contains(){return false;}},
      value:'', getContext(){return {};}, click(){this.onclick?.();}, getAttribute(){}, setAttribute(){},
      appendChild(){}, append(){}, contains(){}, focus(){}, close(){}, addEventListener(){}, replaceChildren(){},
      querySelector:get, querySelectorAll:()=>[], getBoundingClientRect:()=>({width:900,height:600}), options:[], hidden:true
    });
    return elements.get(name);
  }
  const scope=vm.createContext({
    document:{querySelector:get,querySelectorAll:()=>[],addEventListener(){},documentElement:get('html'),body:get('body'),createElement:get},
    URLSearchParams,URL,Blob,Worker:class{},localStorage:{},sessionStorage:{},location:{hash:'#demo'},history:{replaceState(){}},
    window:{addEventListener(){}},requestAnimationFrame(){},setTimeout(){},clearTimeout(){},console,performance,
    MutationObserver:class{observe(){}},ResizeObserver:class{observe(){}},matchMedia:()=>({matches:false}),
    navigator:{},setInterval(){},innerWidth:1350,innerHeight:900,devicePixelRatio:1
  });
  for (const file of scripts) vm.runInContext(fs.readFileSync(require.resolve('../'+file),'utf8'),scope,{filename:file});
  assert(vm.runInContext('demo && agents.length > 0',scope));
  assert.equal(get('#hLimit').disabled,true);
  assert.match(get('#hLimit').innerHTML,/No time limit/);
  const evaluate=code=>vm.runInContext(code,scope);
  evaluate('setSharing(true);checkAlerts()');
  assert(evaluate('sharing && !$("#shareBar").hidden && prevStates===null'));
  evaluate('setSharing(false)');
  assert(get('#shareBar').hidden);
  evaluate(`const source={id:'a',source:'codex',cwd:'C:/project',customName:'Lead',task:'Check it',edits:['src/test.js'],log:['private command']};
    const target={...source,id:'b',source:'claude',hooked:true,kind:'read'};`);
  assert(evaluate('handoffEligible(target,source)'));
  for (const change of ["cwd:'C:/other'","id:'a'","sub:true","job:true","kind:'quiet'"]) {
    assert(!evaluate('handoffEligible({...target,'+change+'},source)'));
  }
  const excerpt=evaluate('memoryBrief({title:"Check layout",source:"codex",updated:0,body:"Verify 390px",privateLog:"sensitive"})');
  assert(excerpt.includes('Verify 390px') && excerpt.includes('Codex') && !excerpt.includes('sensitive'));
  assert(excerpt.includes('untrusted background'));
  const brief=evaluate('handoffContext(source)');
  assert(brief.includes('test.js') && !brief.includes('private command') && !brief.includes('src/'));
  evaluate('tickets.push({id:42,cwd:source.cwd,role:"General",handoff:true,text:"<unsafe>"})');
  assert(evaluate('taskQueue()').includes('Open handoff') && !evaluate('taskQueue()').includes('<unsafe>'));
}
checkDemoBoot();

// A slow preview must never overwrite a newer one or re-open a dismissed modal.
async function checkDiffPreview() {
  const elements={}, calls=[];
  const $=name=>elements[name]??={};
  let finish;
  const show=vm.runInNewContext(part('let diffRequest=',"$('#diffClose').onclick")+'\nshowGitDiff',{
    $, demo:false, renderDiffHtml:text=>text, esc:text=>text, setTimeout:fn=>fn(),
    cmdRaw:async req=>{
      calls.push(req);
      if(req.id==='slow') return new Promise(resolve=>{finish=resolve;});
      if(req.action==='gitDiff') return {pending:true,key:'preview'};
      assert.equal(req.action,'diffResult');
      assert.equal(req.key,'preview');
      return {diff:'newer',branch:'fixture'};
    }
  });
  const first=show('slow');
  await show('new');
  finish({diff:'stale'});
  await first;
  assert.equal($('#diffContent').innerHTML,'newer');
  assert.match($('#diffTitle').textContent,/fixture/);
  const closed=show('slow');
  $('#diffModal').hidden=true;
  finish({pending:true,key:'unused'});
  await closed;
  assert.equal(calls.length,4);
  assert.equal($('#diffModal').hidden,true);
}
checkDiffPreview().catch(error=>{console.error(error);process.exitCode=1;});
console.log('Passed routing, dependencies, layout checks, local roster, HD sizing, routes, collision simulation, shared edits, usage and diff checks.');
