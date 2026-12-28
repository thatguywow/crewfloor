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
const statusSource=fs.readFileSync(require.resolve('../ui/status.js'),'utf8');
const st=vm.runInNewContext(statusSource+'\n({agentStatus,isIdle,statusSvg,statusLegend,toneColor,STATUS,TONES,GROUP})');
const keyOf=a=>st.agentStatus(a).key;
for (const [kind,key] of Object.entries({type:'writing',run:'running',read:'reading',web:'searching',think:'thinking',delegate:'delegating',wait:'attention',done:'finished',quiet:'quiet'})) {
  assert.equal(keyOf({kind}),key);
  assert.equal(keyOf({kind,listening:true}),key,'a background wait does not hide the real activity');
  assert.equal(keyOf({kind,listening:true,awaiting:true}),kind==='wait'?key:'listening');
}
for (const [kind,reasons] of [['wait',['approval','question','stuck']],['done',['finished','stopped','failed']]]) for (const reason of reasons) {
  assert.equal(keyOf({kind,reason}),reason);
  assert.equal(keyOf({kind,reason,listening:true}),reason);
  assert.equal(keyOf({kind,reason,listening:true,awaiting:true}),['approval','question'].includes(reason)?reason:'listening');
}
assert.equal(keyOf({}),'thinking');
assert.equal(keyOf({kind:'wait',ask:'Bash: npm test'}),'approval');
assert.equal(keyOf({kind:'wait',reason:'finished'}),'attention');
for (const ask of [{ask:'Bash: npm test'},{requests:[{}]}]) assert.equal(keyOf({kind:'wait',reason:'stuck',awaiting:true,...ask}),'approval','a real request is never hidden');
assert.equal(keyOf({kind:'done',reason:'constructor'}),'finished');
assert.equal(keyOf({kind:'run',reason:'approval'}),'running');
const states=Object.entries(st.STATUS);
for (const field of ['word','icon','note']) assert.equal(new Set(states.map(([,s])=>s[field])).size,states.length,field+' must be distinct');
for (const [key,s] of states) {
  assert(s.key===key && Number.isInteger(s.group) && /^M[-\d.\sa-z]+$/i.test(s.icon) && st.TONES[s.tone]);
  assert(st.statusLegend().includes(st.statusSvg(s)+'<span>'+s.word+'<span class="vh">. '+s.note));
}
assert.equal(states.filter(([,s])=>s.group===st.GROUP.listening).length,1);
assert.notEqual(st.toneColor('listening','loft'),st.toneColor('listening','night'));
assert(st.isIdle({kind:'done'}) && !st.isIdle({kind:'done',listening:true}) && !st.isIdle({kind:'run'}));
for (const [jobStatus,kind,word,group] of [['Failed','wait','Failed',0],['Report ready','wait','Findings',0],['Report ready','done','Ready',3],['Checking','read','Checking',1],['Timed out','done','Timed out',3]]) {
  const s=st.agentStatus({job:'x',jobStatus,kind,listening:true,awaiting:true});
  assert.deepEqual([s.word,s.group],[word,group]);
}
// New work stays with the provider in use. A second one is never assumed.
const prefer=(agents,projects,clis,cwd='C:\\a',source='',openCode=false)=>vm.runInNewContext('const demo=false,projectKey=a=>a.cwd;'+part('function preferredProvider','// Two unnamed sessions')+'\n({pick:preferredProvider(cwd,source),both:bothProviders()})',{agents,projects,clis,cwd,source,openCode,Set});
for (const [mine,other] of [['claude','codex'],['codex','claude']]) {
  const run={source:mine,cwd:'C:\\a',age:9}, none={}, two={claude:true,codex:true};
  assert.equal(prefer([run],[],two).pick,mine);
  assert.equal(prefer([run],[],none).pick,mine,'without any CLI, still name the provider in use');
  assert.equal(prefer([],[{source:mine,cwd:'C:\\b'}],two).pick,mine);
  assert.equal(prefer([{source:other,cwd:'C:\\b',age:1},run],[],two).pick,mine,'this folder comes first');
  assert.equal(prefer([run],[],two,'C:\\a',other).pick,other,'an explicit choice wins');
  assert.equal(prefer([run],[],{[other]:true}).pick,other,'only offer what can start');
  assert.equal(prefer([],[{source:'user',cwd:'C:\\a'}],{[mine]:true}).pick,mine,'an added folder has no provider');
  assert.equal(prefer([run],[{source:'user',cwd:'C:\\a'}],two).both,false);
  assert.equal(prefer([run],[],two,'C:\\a','',true).both,true,'OpenCode is a second agent to connect');
  assert.equal(prefer([],[],two,'C:\\a','',true).both,false,'OpenCode alone has nobody to connect to');
  assert.equal(prefer([run],[{source:other,cwd:'C:\\b'}],two).both,true);
}
// Offer only what the server accepts: a restart never for a session that may still be open, a pass only while it works.
{
  const can=vm.runInNewContext(part('const isIdle','const toneColor')+'\n({isIdle,canRestart})');
  const handoff=vm.runInNewContext('const demo=false,projectKey=a=>a.cwd;'+part('const isIdle','const toneColor')+part('function handoffEligible','function showHandoff')+'\nhandoffEligible');
  const from={id:'x',cwd:'a'}, lead=more=>({id:'y',cwd:'a',kind:'done',...more});
  for (const [more,restart,target] of [[{},true,true],[{listening:true},false,false],[{listening:true,hooked:true},false,true],
    [{mayListen:true},false,false],[{mayListen:true,hooked:true},false,true],[{kind:'quiet',mayListen:true,hooked:true},false,false]]) {
    assert.equal(can.canRestart(lead(more)),restart);
    assert.equal(!!handoff(lead(more),from),target,JSON.stringify(more));
  }
  assert(part('async function act','const reply = await cmd({id:a.id').includes('if (canRestart(a)) {'));
  const show=(a)=>{ let html=''; vm.runInNewContext("const rules=[],esc=String,fmtTime=String,projectKey=a=>a.cwd,agentName=a=>a.id,providerName=String,$=()=>null,$$=()=>[];"
    +part('function showPass','function renderPasses')+'\nshowPass()',{sessionById:()=>a,toast(){},showPanel:(t,h)=>{html=h;}}); return html; };
  const grant={until:1,commands:[]};
  for (const kind of ['done','quiet']) for (const more of [{},{listening:true},{mayListen:true}]) {
    const html=show({id:'y',cwd:'a',sessionKey:'k',kind,hooked:true,hookVersion:'2.2',grant,...more});
    assert(!html.includes('enablePass') && html.includes('id="revoke"'),'no new pass, but an existing one can be revoked');
  }
  assert(show({id:'y',cwd:'a',sessionKey:'k',kind:'run',hooked:true,hookVersion:'2.2'}).includes('enablePass'));
}
// The untouched hire form starts on the provider in use, even when both CLIs are installed.
{
  const openHire=({agents,src='claude',task='',project='',chosen=false,room=''})=>{
    const el={'#hire':{hidden:true},'#bcast':{},'#rules':{},'#hSrc':{value:src},'#hTask':{value:task,focus(){}},'#hProj':{value:project},'#hCwd':{value:''}};
    vm.runInNewContext('const demo=false,projectKey=a=>a.cwd,syncHireProjects=()=>{},roomList=()=>[{key:"r",cwd:"room"}];'+part('function preferredProvider','// Two unnamed sessions')
      +part('let hireChosen',"$('#hireBtn').onclick").replace('hireChosen=false','hireChosen='+chosen)+"\ntoggleDrawer('#hire')",
      {$:id=>el[id],agents,projects:[],clis:{claude:true,codex:true},roomId:room,queueMicrotask(){},Set});
    return el['#hSrc'].value;
  };
  for (const [mine,other] of [['codex','claude'],['claude','codex']]) {
    const agents=[{source:mine,cwd:'a',age:1}];
    assert.equal(openHire({agents,src:other}),mine);
    for (const keep of [{chosen:true},{task:'draft'},{project:'{}'}]) assert.equal(openHire({agents,src:other,...keep}),other);
    assert.equal(openHire({agents:[...agents,{source:other,cwd:'room',age:9}],src:mine,room:'r'}),other,'the open room decides');
  }
}
// The page published on the web must go straight to the demo and never look for a server.
{
  const run=(hostname,hash='')=>{ const did=[]; const el={}; 
    vm.runInNewContext(part("const REPO=",'let demo = false, sel')+'let TOKEN="";'+part('async function startOffice','\nconst ')+'\nstartOffice()',
      {location:{hostname,hash,pathname:'/'},history:{replaceState(){}},sessionStorage:{getItem:()=>'',setItem(){}},$:id=>el[id]??={click:()=>did.push('demo')},
       fetch:async()=>{did.push('fetch');return {ok:false};},poll:()=>did.push('poll'),setInterval(){},Worker:class{},Blob:class{},URL:{createObjectURL(){}},URLSearchParams}); return did; };
  assert.deepEqual(run('thatguywow.github.io','#connect=x'),['demo']);
  assert.deepEqual(run('127.0.0.1','#connect=x'),['fetch']);
  assert.deepEqual(run('127.0.0.1'),['poll']);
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
  statusSource,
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
// A warning survives a new prompt, until neither agent touches the file in its current turn.
Object.assign(agents[0],{edits:[],earlierEdits:['src/APP.js']});
assert.equal(office.overlaps(agents[0]),'app.js');
assert.equal(office.overlaps(agents[1]).toLowerCase(),'app.js');
Object.assign(agents[1],{edits:[],earlierEdits:['src/app.js']});
assert.equal(office.overlaps(agents[0]),'');
Object.assign(agents[0],{edits:['src/app.js'],earlierEdits:[]});
Object.assign(agents[1],{edits:['src/app.js'],earlierEdits:[]});
// A lead with an open wait stays at its desk. It holds a file claim only while it also works.
for (const [change,shared] of [[{kind:'done',awaiting:true},''],[{kind:'done',awaiting:false},''],[{kind:'type',awaiting:true},''],[{kind:'type',awaiting:false},'app.js']]) {
  Object.assign(agents[1],{listening:true,...change});
  sync();
  assert(bodies.get('lead1').targetPose==='desk' && bodies.get('lead1').seat===undefined);
  assert.equal(office.overlaps(agents[0]),shared);
}
agents[1].listening=false;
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
  evaluate(`var rings=0; chime=()=>{rings++;}; alertMode=1;
    const lead={id:'lead',source:'claude',cwd:'C:/project',now:''};
    function step(change) { agents=[{...lead,...change}]; const before=rings; observeShifts(); checkAlerts(); return rings-before; }`);
  evaluate('step({kind:"run"})');
  const shiftCount=evaluate('shifts.length');
  evaluate('const open={listening:true},only={listening:true,awaiting:true}');
  for (const change of ['kind:"run",...only','kind:"done",...only','kind:"quiet",...only','kind:"run"','kind:"type",...open','kind:"run",...only'])
    assert.equal(evaluate('step({'+change+'})'),0,'listening must stay silent');
  assert.equal(evaluate('shifts.length'),shiftCount);
  assert.deepEqual(Array.from(evaluate('tally()')),[0,0,1,0,0]);
  evaluate('renderStatus();renderAgents()');
  assert(get('#status').innerHTML.includes('1 listening') && !get('#status').innerHTML.includes('quiet'));
  assert(get('#list').innerHTML.includes('</svg>Listening</span>'));
  evaluate('step({kind:"type",...open});renderStatus();renderAgents()');
  assert(!get('#status').innerHTML.includes('listening') && get('#status').innerHTML.includes('1 working'));
  assert(get('#list').innerHTML.includes('</svg>Writing</span>') && get('#list').innerHTML.includes('Also listening'));
  // Each row is two polls in a row, and whether the second one is news.
  for (const [from,to,rings] of [
    ['kind:"done",...only','kind:"done"',0],['kind:"wait",reason:"stuck",...only','kind:"wait",reason:"stuck"',0],
    ['kind:"run",...only','kind:"done"',1],['kind:"run",...only','kind:"done",reason:"failed"',1],['kind:"quiet",...only','kind:"done"',1],
    ['kind:"type",...open','kind:"done"',1],['kind:"done",...open','kind:"done"',0],
    ['kind:"run",...only','kind:"wait",reason:"stuck"',1],['kind:"wait",reason:"stuck",...only','kind:"wait",reason:"approval",...only',1],
    ['kind:"done",...only','kind:"wait",reason:"question"',1]
  ]) {
    evaluate('step({kind:"run"});step({'+from+'})');
    assert.equal(evaluate('step({'+to+'})'),rings,from+' then '+to);
  }
  evaluate('renderStatus()');
  assert(!get('#status').innerHTML.includes('listening'));
  assert.equal(evaluate('step({kind:"run"})+step({kind:"done"})'),1);
  assert(evaluate('fakeAgents().filter(a=>a.awaiting&&a.listening).length===1 && new Set(fakeAgents().map(a=>agentStatus(a).key)).size>=5'));
  assert(brief.includes('test.js') && !brief.includes('private command') && !brief.includes('src/'));
  // An agent that needs the user says what it did last and where to decide. Everyone else stays compact.
  const held=more=>evaluate('blockedHtml({id:"h<",source:"codex",kind:"wait",log:["one","two","<three>","four"],'+more+'})');
  assert(/data-decide="h(&lt;|&#60;)">Decide</.test(held('reason:"approval",ask:"Bash: x"')) && /two.*(&lt;|&#60;)three.*four/.test(held('reason:"approval",ask:"x"')) && !/one/.test(held('reason:"approval",ask:"x"')));
  assert(/Decide · 2 requests/.test(held('reason:"approval",requests:[{},{}]')));
  assert(/Answer it in Codex/.test(held('reason:"question"')) && /send it a message/.test(held('reason:"stuck"')));
  for (const more of ['kind:"run"','kind:"done",reason:"failed"','job:"j"','reason:"stuck",awaiting:true']) assert.equal(held(more),'',more);
  evaluate('agents.length=0;for (const id of ["p","q"]) agents.push({id,source:"claude",kind:"wait",reason:"approval",log:[],files:[],requests:[{requestId:id+1,text:"ask "+id}]});approvalKey="p1";appIdx=0;showRequest("q")');
  assert.deepEqual([evaluate('approvalKey'),get('#appCmd').textContent],['q1','ask q'],'the button opens the right request');
  evaluate('showRequest("gone")');
  assert.equal(evaluate('approvalKey'),'q1');
  // The Review tab always shows a number. It stands out only when something needs review.
  evaluate('agents.length=0;agents.push({id:"r",source:"codex",kind:"done",log:[],files:[],now:"Done"});renderReview()');
  assert.deepEqual([String(get('#tReview').textContent),get('#tReview').className],['1','tab-badge ready']);
  evaluate('reviewed.add(reviewKey(agents[0]));renderReview()');
  assert.deepEqual([String(get('#tReview').textContent),get('#tReview').className],['0','tab-badge']);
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
console.log('Passed status icons, routing, dependencies, layout checks, local roster, HD sizing, routes, collision simulation, shared edits, usage and diff checks.');
