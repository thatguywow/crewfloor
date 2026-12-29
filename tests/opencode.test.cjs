'use strict';
// A third agent: carrying the task store over, naming who is meant, and the OpenCode plugin with a stand-in for OpenCode.
// Throwaway folders only. The stand-in has the parts of OpenCode 2.6 that the plugin uses. No OpenCode and no model is started.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {DatabaseSync}=require('node:sqlite');
const {agent,office}=require('../bridge.cjs');
const {handle}=require('../bridge-mcp.cjs');
const {recentEdits}=require('../bridge-context.cjs');

const tmp=fs.mkdtempSync(path.join(process.platform==='win32'?os.tmpdir():fs.realpathSync(os.tmpdir()),'Crewfloor third '));
process.env.USERPROFILE=process.env.HOME=tmp; // Real child processes find this profile.
delete process.env.CREWFLOOR_RUN;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const soon=async(test,what)=>{ for (let i=0;i<200;i++) { const found=await test(); if (found) return found; await wait(50); } throw new Error('Timed out: '+what); };
const all=['codex','claude','opencode'];
let time=Date.now()-3600000;
function store(name,dir=path.join(tmp,name,'.agent-office')) {
  const cwd=path.join(tmp,name); fs.mkdirSync(cwd,{recursive:true});
  return {dir,cwd,file:path.join(dir,'bridge.sqlite'),as:(role,op,args)=>agent(dir,cwd,role,op,args,++time),user:(op,args={})=>office(dir,{op,cwd,...args},++time)};
}
const version=s=>{ const db=new DatabaseSync(s.file,{readOnly:true}); try { return db.prepare('PRAGMA user_version').get().user_version; } finally { db.close(); } };
const dump=s=>{ const db=new DatabaseSync(s.file,{readOnly:true}); try { return Object.fromEntries(['tasks','events','grants','runs','receipts','notices'].map(t=>[t,db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all().map(r=>({...r}))])); } finally { db.close(); } };

// Existing tasks in every state must survive, whichever agent leads them, and two agents alone must keep the first format.
function carriedOver() {
  const s=store('carry'); s.user('enable');
  const made=[];
  for (const lead of ['codex','claude']) for (const stop of ['offered','working','submitted','changes','approved']) {
    const worker=lead==='codex'?'claude':'codex';
    const {id}=s.as(lead,'create',{title:`${lead} ${stop} Ω`,brief:'Zeile 1\nZeile 2 🛠️',lead:'me'}).task;
    if (stop!=='offered') s.as(worker,'accept',{task_id:id,revision:1});
    if (!['offered','working'].includes(stop)) s.as(worker,'submit',{task_id:id,revision:2,summary:'done'});
    if (stop==='changes') s.as(lead,'review',{task_id:id,revision:3,decision:'request_changes',notes:'more'});
    if (stop==='approved') s.as(lead,'review',{task_id:id,revision:3,decision:'approve',notes:'ok'});
    made.push([id,lead,worker,stop]);
  }
  s.user('grant',{task:made[0][0],revision:1,runs:2,minutes:10,usd:1});
  s.as('codex','send',{body:'before'});
  assert.equal(version(s),1,'two agents keep the first format');
  const before=dump(s);
  s.user('enable',{agents:all});
  assert.equal(version(s),2);
  assert.deepEqual(dump(s),before,'nothing is lost or changed');
  for (const [id,lead,worker,state] of made) { const t=s.as('claude','get',{task_id:id}).task; assert.deepEqual([t.lead,t.worker,t.state],[lead,worker,state]); }
  assert.equal(s.as('claude','check').messages[0].body,'before');
  s.user('enable',{agents:all}); assert.equal(version(s),2,'doing it again is harmless');
  // Work that was under way goes on.
  const [id]=made.find(m=>m[1]==='claude' && m[3]==='working');
  s.as('codex','submit',{task_id:id,revision:2,summary:'late'}); assert.equal(s.as('claude','review',{task_id:id,revision:3,decision:'approve',notes:'ok'}).task.state,'approved');
  // A failure in the middle leaves everything as it was.
  const broken=store('broken'); broken.user('enable'); broken.as('codex','create',{title:'t',brief:'b',lead:'me'});
  const db=new DatabaseSync(broken.file); db.exec('CREATE TABLE tasks_next (x TEXT)'); db.close();
  const old=dump(broken);
  assert.throws(()=>broken.user('enable',{agents:all}));
  assert.equal(version(broken),1); assert.deepEqual(dump(broken),old);
  // A version nobody knows is refused, not guessed.
  const future=store('future'); future.user('enable');
  const next=new DatabaseSync(future.file); next.exec('PRAGMA user_version=3'); next.close();
  assert.throws(()=>future.as('codex','check'),/Unknown bridge format/);
}

function threeAgents() {
  const s=store('three'), text=path.join(s.cwd,'.opencode','plugins','crewfloor.js');
  assert.throws(()=>s.user('connect',{agents:['opencode']}),/at least two/);
  assert.throws(()=>s.user('connect',{agents:['codex','codex']}),/at least two/);
  assert.throws(()=>s.user('connect',{agents:['codex','gemini']}),/at least two/);
  assert(!fs.existsSync(path.join(s.cwd,'.mcp.json')),'nothing is written for a wrong choice');
  assert.deepEqual(s.user('connect',{agents:all}).changed,['.mcp.json','.codex/config.toml','.claude/settings.local.json','.opencode/plugins/crewfloor.js']);
  const shown=s.user('list'); assert.deepEqual([shown.crew,shown.configured],[all,{claude:true,codex:true,opencode:true,wake:true}]);
  assert.equal(s.user('setup').opencode,fs.readFileSync(text,'utf8'));
  assert.deepEqual(s.user('connect').changed,[],'connecting again keeps the choice');
  assert.deepEqual(s.as('opencode','status').agents,all);
  // Messages and tasks reach only the agent they name.
  assert.throws(()=>s.as('claude','send',{body:'x'}),/Several agents share this project. Name one: codex or opencode/);
  assert.throws(()=>s.as('claude','send',{body:'x',to:'claude'}),/not connected|Choose codex or opencode/);
  s.as('claude','send',{body:'for opencode',to:'opencode'}); s.as('claude','send',{body:'for codex',to:'codex'}); s.as('opencode','send',{body:'from opencode',to:'codex'});
  assert.deepEqual(s.as('opencode','waiting').waiting,{messages:1,tasks:0});
  const read=role=>s.as(role,'check').messages.map(m=>[m.sender,m.body]);
  assert.deepEqual(read('opencode'),[['claude','for opencode']]);
  assert.deepEqual(read('codex'),[['claude','for codex'],['opencode','from opencode']]);
  assert.deepEqual(read('claude'),[]);
  assert.deepEqual([read('opencode'),read('codex')],[[],[]],'read once');
  assert.deepEqual(s.as('claude','sent').items.map(i=>[i.reader,i.status]).sort(),[['codex','delivered'],['opencode','delivered']]);
  // Every pair, each way round.
  for (const lead of all) for (const worker of all.filter(r=>r!==lead)) {
    const third=all.find(r=>r!==lead && r!==worker);
    const {task}=s.as(lead,'create',{title:'pair',brief:'b',lead:'me',agent:worker}), id=task.id;
    assert.deepEqual([task.lead,task.worker,task.waiting_for],[lead,worker,worker]);
    assert.equal(s.as(third,'check').tasks.length,0); assert.equal(s.as(third,'ready').ready,false);
    assert.throws(()=>s.as(third,'accept',{task_id:id,revision:1}),/Not your task/);
    s.as(worker,'accept',{task_id:id,revision:1}); s.as(worker,'submit',{task_id:id,revision:2,summary:'done'});
    assert.throws(()=>s.as(third,'review',{task_id:id,revision:3,decision:'approve',notes:'x'}),/Only the current lead/);
    s.as(lead,'review',{task_id:id,revision:3,decision:'request_changes',notes:'x'});
    // The lead and the worker swap. The third agent stays out of it.
    const swapped=s.as(lead,'transfer',{task_id:id,revision:4}).task;
    assert.deepEqual([swapped.lead,swapped.worker,swapped.waiting_for],[worker,lead,lead]);
    assert.throws(()=>s.user('lead',{task:id,revision:5,lead:third}),/works on this task/);
    s.user('lead',{task:id,revision:5,lead});
    const back=s.as(worker,'check').tasks.find(t=>t.id===id); assert.deepEqual([back.lead,back.worker],[lead,worker]);
    s.as(lead,'cancel',{task_id:id,revision:6});
    for (const role of all) s.as(role,'check');
  }
  assert.throws(()=>s.as('codex','create',{title:'t',brief:'b',lead:'me'}),/Name one/);
  const own=s.as('codex','create',{title:'t',brief:'b',lead:'peer',agent:'opencode'}).task;
  assert.deepEqual([own.lead,own.worker,own.state],['opencode','codex','working']);
  s.as('opencode','cancel',{task_id:own.id,revision:1});
  // The user starts one, and an approved run for an agent Crewfloor cannot start says so.
  assert.throws(()=>s.user('start',{lead:'claude',brief:'b'}),/Name one/);
  assert.deepEqual(s.user('start',{lead:'claude',worker:'opencode',brief:'Build it'}),{worker:'opencode',heard:false});
  const [task]=s.user('list').tasks.filter(t=>t.state==='offered');
  s.user('grant',{task:task.id,revision:1,runs:1,minutes:5,usd:0});
  const claim=s.user('claim',{ready:['codex','claude']}); assert.equal(claim.run,null); assert.match(claim.blocked[0].reason,/cannot start OpenCode/);
  // Leaving is refused while work is open, and removes only its own file afterwards.
  assert.throws(()=>s.user('connect',{agents:['codex','claude']}),/OpenCode still has an open shared task/);
  assert(fs.existsSync(text));
  s.user('cancel',{task:task.id,revision:1});
  assert.deepEqual(s.user('connect',{agents:['codex','claude']}).changed,['.opencode/plugins/crewfloor.js']);
  assert(!fs.existsSync(text));
  assert.throws(()=>s.as('opencode','check'),/not one of the agents/);
  assert.equal(s.as('opencode','status').agents.length,2);
  s.as('claude','send',{body:'two again'}); assert.equal(s.as('codex','check').messages[0].body,'two again','no name needed with two');
  // Without Codex.
  assert.deepEqual(s.user('connect',{agents:['claude','opencode']}).changed.sort(),['.codex/config.toml','.opencode/plugins/crewfloor.js']);
  assert.equal(s.as('opencode','create',{title:'t',brief:'b',lead:'me'}).task.worker,'claude');
  // A file the user changed is never touched.
  fs.appendFileSync(text,'// mine\n');
  assert.throws(()=>s.user('disconnect'),/was edited/);
  assert(fs.readFileSync(text,'utf8').endsWith('// mine\n'));
}

// One agent leads both others. The goal waits with the lead until it has split it.
function leadsBoth() {
  const s=store('orchestra'); s.user('connect',{agents:all});
  for (const lead of all) {
    const [a,b]=all.filter(r=>r!==lead), goal='Build the shop\nWith a cart and a header';
    assert.deepEqual(s.user('start',{lead,worker:'all',brief:goal}),{worker:lead,heard:false});
    assert.deepEqual([s.as(a,'waiting').waiting.tasks,s.as(b,'waiting').waiting.tasks,s.as(lead,'waiting').waiting.tasks],[0,0,2]);
    assert(s.as(lead,'ready').ready);
    const parts=s.as(lead,'check').tasks; assert.deepEqual(parts.map(t=>[t.state,t.worker,t.waiting_for]),[['planning',a,lead],['planning',b,lead]]);
    assert.match(parts[0].next_step,/assign_task/); assert(!s.as(lead,'ready').ready,'a part held back does not end every wait');
    const [one,two]=parts, base={task_id:one.id,revision:1};
    assert.throws(()=>s.as(a,'accept',base),/Not possible while the task is planning/);
    assert.throws(()=>s.as(a,'assign',{...base,title:'t',brief:'b'}),/Only the current lead/);
    assert.throws(()=>s.user('grant',{task:one.id,revision:1,runs:1,minutes:5,usd:0}),/not handed out/);
    assert.throws(()=>s.user('lead',{task:one.id,revision:1,lead:a}),/not handed out/);
    assert.throws(()=>s.as(lead,'transfer',base),/planning/);
    const given=s.as(lead,'assign',{...base,title:'Cart',brief:'Only cart.html'}).task;
    assert.deepEqual([given.state,given.title,given.waiting_for,given.next_step],['offered','Cart',a,undefined]);
    assert(given.brief.startsWith('Only cart.html') && given.brief.endsWith(goal));
    assert.throws(()=>s.as(lead,'assign',{...base,revision:2,title:'t',brief:'b'}),/Not possible while the task is offered/);
    assert.deepEqual([s.as(a,'check').tasks.length,s.as(b,'check').tasks.length],[1,0],'each helper sees only its own part');
    s.as(a,'accept',{task_id:one.id,revision:2}); s.as(a,'submit',{task_id:one.id,revision:3,summary:'done'}); s.as(lead,'review',{task_id:one.id,revision:4,decision:'approve',notes:'ok'});
    s.as(lead,'assign',{task_id:two.id,revision:1,title:'Header',brief:'Only header.html'}); assert.equal(s.as(b,'check').tasks[0].title,'Header');
    s.as(lead,'cancel',{task_id:two.id,revision:2});
    for (const role of all) s.as(role,'check');
  }
  // With two agents "all" is the one other agent, and nothing needs planning.
  const pair=store('duo'); pair.user('enable'); pair.user('start',{lead:'codex',worker:'all',brief:'b'}); assert.deepEqual(pair.user('list').tasks.map(t=>[t.state,t.worker]),[['offered','claude']]);
  // A lead that stops without handing anything out is reminded once.
  const {turnEnd}=require('../bridge-turn.cjs'), lazy=store('lazy'); lazy.user('enable',{agents:all}); lazy.user('start',{lead:'opencode',worker:'all',brief:'b'}); lazy.as('opencode','check');
  const end=()=>JSON.stringify(turnEnd(lazy.dir,{role:'opencode',cwd:lazy.cwd,joined:true,transcript:'ses_1.jsonl',plugin:true},++time));
  assert.match(end(),/no agent works on/); assert.doesNotMatch(end(),/no agent works on/);
}

// The user can choose who leads without a task. Agents learn it once with the next prompt, and nobody is woken.
function leadsWithoutTask() {
  const {promptStart}=require('../bridge-turn.cjs'), s=store('calm'); s.user('enable',{agents:all});
  const says=(role,file)=>promptStart(s.dir,{role,cwd:s.cwd,transcript:file,plugin:true},++time).context||'';
  assert.doesNotMatch(says('opencode','ses_a.jsonl'),/to lead here/); assert.equal(s.user('list').lead,null);
  for (const brief of [undefined,'','  \n ']) assert.deepEqual(s.user('start',{lead:'claude',worker:'all',brief}),{lead:'claude',helpers:['codex','opencode'],heard:false});
  assert.deepEqual([s.user('list').lead,s.user('list').tasks.length,s.as('codex','status').usual_lead],['claude',0,'claude']);
  for (const role of all) assert(!s.as(role,'ready').ready,'nobody is woken');
  const told=says('opencode','ses_a.jsonl'); assert.match(told,/chose Claude Code to lead here/); assert.doesNotMatch(told,/is connected to/); assert.equal(says('opencode','ses_a.jsonl'),'');
  s.user('start',{lead:'opencode',worker:'all',brief:''}); assert.match(says('opencode','ses_a.jsonl'),/chose you to lead here/);
  time++; s.user('start',{lead:'claude',worker:'all'}); s.user('start',{lead:'claude',worker:'all'});
  assert.deepEqual(promptStart(s.dir,{role:'opencode',cwd:s.cwd,transcript:'ses_a.jsonl',plugin:true,auto:true},++time),{},'a notice does not count as told');
  assert.match(says('opencode','ses_a.jsonl'),/chose Claude Code to lead/,'choosing an earlier lead again is told again'); assert.equal(says('opencode','ses_a.jsonl'),'');
  assert.throws(()=>s.user('start',{lead:'nobody',brief:''}),/Choose who leads/); assert.throws(()=>s.user('start',{lead:'claude',brief:7}));
  s.user('start',{lead:'opencode',worker:'all'}); s.user('connect',{agents:['codex','claude']}); assert.equal(s.user('list').lead,null,'an agent that left does not lead');
  s.user('start',{lead:'codex',worker:'claude',brief:'Do it'}); assert.equal(s.user('list').lead,'codex','a task sets it too');
}

function warnsOthers() {
  const dir=path.join(tmp,'shared','.agent-office'), one=store('one',dir), two=store('two',dir);
  one.user('connect');
  assert.match(two.user('connect',{agents:all}).notes.join(' '),/another project, restart that session/);
  assert.deepEqual(two.user('connect',{agents:all}).notes,[]);
  assert.deepEqual([one.user('list').crew,two.user('list').crew],[['codex','claude'],all],'each project has its own agents');
  one.as('claude','send',{body:'no name needed'}); assert.equal(one.as('codex','check').messages.length,1);
}

function protocol() {
  const s=store('words'); s.user('enable',{agents:all});
  const ask=(role,method,params)=>handle({jsonrpc:'2.0',id:1,method,params},{dir:s.dir,cwd:s.cwd,role}).result;
  assert.match(ask('opencode','initialize',{}).instructions,/^Crewfloor connects the Codex, Claude Code and OpenCode sessions in this project\./);
  const list=ask('opencode','tools/list').tools, schema=name=>list.find(t=>t.name===name).inputSchema;
  assert.deepEqual([schema('send_message').required,schema('create_task').required],[['body'],['title','brief','lead']]);
  const call=(name,args)=>JSON.parse(ask('opencode','tools/call',{name,arguments:args}).content[0].text);
  assert.match(call('send_message',{body:'x'}).message,/Name one: codex or claude/);
  assert.match(call('send_message',{body:'x',to:'gemini'}).message,/Choose codex or claude or opencode for to/);
  assert.match(call('send_message',{body:'x',to:5}).message,/invalid argument: to/);
  const sent=call('send_message',{body:'x',to:'codex'}); assert(sent.ok); assert.deepEqual(sent.listening,{codex:false,claude:false});
  const two=store('two words'); two.user('enable');
  assert.match(handle({jsonrpc:'2.0',id:1,method:'initialize',params:{}},{dir:two.dir,cwd:two.cwd,role:'claude'}).result.instructions,/^Crewfloor connects the Codex and the Claude Code session in this project\./);
}

// The parts of OpenCode the plugin talks to, with the shapes published for version 2.6.7.
function fakeOpenCode(directory,sessions) {
  const queue=[], hooks={}, servers={}, heard=[]; let next=null;
  const push=value=>{ if (next) { next({done:false,value}); next=null; } else queue.push(value); };
  const context={location:{directory},
    mcp:{transform:async edit=>edit({get:name=>servers[name],set:(name,value)=>{ servers[name]=value; }})},
    tool:{hook:async(name,work)=>{ hooks['tool.'+name]=work; }},
    session:{hook:async(name,work)=>{ hooks[name]=work; },get:async({sessionID})=>sessions[sessionID],synthetic:async input=>{ heard.push(input); }},
    event:{subscribe:()=>({[Symbol.asyncIterator]:()=>({next:()=>queue.length?Promise.resolve({done:false,value:queue.shift()}):new Promise(r=>{ next=r; }),return:async()=>{ next?.({done:true}); return {done:true}; }})})}};
  return {context,servers,heard,hooks,event:(type,sessionID)=>push({type:'session.execution.'+type,data:{sessionID}}),
    step:async(sessionID,first=true)=>{ const e={sessionID,first,messages:[]}; await hooks['experimental.step'](e); return e.messages.map(m=>m.text); },
    used:(sessionID,tool,input,status='completed')=>hooks['tool.execute.after']({sessionID,tool,input,status})};
}
async function plugin() {
  const s=store('open code',path.join(tmp,'.agent-office')); // The profile that real child processes read.
  const now=()=>Date.now(), as=(role,op,args)=>agent(s.dir,s.cwd,role,op,args,now()), user=(op,args={})=>office(s.dir,{op,cwd:s.cwd,...args},now());
  user('connect',{agents:['claude','opencode']});
  // Exactly the file Crewfloor writes, loaded the way OpenCode does it.
  const {default:definition}=await import(pathToFileURL(path.join(s.cwd,'.opencode','plugins','crewfloor.js')).href);
  assert.equal(definition.id,'crewfloor.bridge');
  const place={directory:s.cwd}, open=fakeOpenCode(s.cwd,{main:{location:place},child:{location:place,parentID:'main'},far:{location:{directory:tmp}}});
  const close=await definition.setup(open.context);
  assert.deepEqual([open.servers.crewfloor.type,open.servers.crewfloor.codemode,open.servers.crewfloor.command.slice(-4)],['local',false,['--role','opencode','--project',s.cwd]]);
  assert(fs.existsSync(open.servers.crewfloor.command[2]));
  const mine=fakeOpenCode(s.cwd,{}); mine.servers.crewfloor='mine'; (await definition.setup(mine.context))(); assert.equal(mine.servers.crewfloor,'mine','an entry of the user stays');

  const listening=()=>!!user('list').listening.opencode;
  open.event('started','main');
  const [hello,...more]=await open.step('main');
  assert(!more.length); assert.match(hello,/connected to Claude Code through the crewfloor tools/);
  assert.deepEqual(await open.step('main',false),[]); assert.deepEqual(await open.step('child'),[]); assert.deepEqual(await open.step('far'),[]);
  assert.deepEqual(await open.step('main'),[],'said once');
  // Changed files, also by a helper, and never their content.
  fs.writeFileSync(path.join(s.cwd,'a.js'),'1');
  await open.used('main','edit',{path:'a.js',newString:'SECRET'}); await open.used('child','patch',{patchText:'*** Begin Patch\n*** Add File: src/b.js\n+SECRET\n*** End Patch'});
  await open.used('main','write',{path:'no.js'},'error'); await open.used('main','shell',{command:'x'}); await open.used('far','edit',{path:'a.js'});
  assert.deepEqual((await soon(()=>{ const e=recentEdits(s.dir,s.cwd); return e.length===2 && e; },'edits')).map(e=>[e.agent,e.file]).sort(),[['opencode','a.js'],['opencode','src/b.js']]);
  assert(!fs.readdirSync(s.dir).filter(n=>n.endsWith('.edits')).some(n=>fs.readFileSync(path.join(s.dir,n),'utf8').includes('SECRET')));

  assert(!listening());
  open.event('succeeded','main'); open.event('succeeded','child'); open.event('succeeded','far');
  await soon(listening,'listening');
  assert.equal(fs.readdirSync(s.dir).filter(n=>n.endsWith('.standby')).length,1,'helpers and other folders do not listen');
  as('claude','create',{title:'SECRET title',brief:'SECRET brief',lead:'me'});
  const call=await soon(()=>open.heard[0],'wake-up');
  assert.equal(call.sessionID,'main'); assert.match(call.text,/^\[Automatic Crewfloor notice.* left 1 task for you/); assert(!JSON.stringify(call).includes('SECRET'));
  // The woken turn: no second notice about the same thing, and only then waking counts as proven.
  assert(!as('opencode','waiting').wakes_you);
  open.event('started','main'); assert.deepEqual(await open.step('main'),[]);
  const [task]=as('opencode','check').tasks; as('opencode','accept',{task_id:task.id,revision:1});
  await open.used('main','crewfloor_accept_task',{});
  assert.equal(as('opencode','waiting').wakes_you,true);
  // It ends without submitting and is reminded once.
  open.event('succeeded','main');
  assert.match((await soon(()=>open.heard[1],'reminder')).text,/have not submitted it/);
  open.event('started','main'); await open.step('main');
  as('opencode','submit',{task_id:task.id,revision:2,summary:'done'}); open.event('succeeded','main');
  await soon(listening,'listening again');
  as('claude','review',{task_id:task.id,revision:3,decision:'request_changes',notes:'again'});
  assert.match((await soon(()=>open.heard[2],'second wake-up')).text,/1 task/);
  // After Esc it stays quiet until the user returns.
  open.event('started','main'); await open.step('main'); open.event('interrupted','main');
  await soon(()=>!listening(),'quiet after Esc');
  as('claude','send',{body:'x'}); await wait(3000);
  assert.equal(open.heard.length,3); assert(!listening());
  open.event('started','main'); assert.match((await open.step('main'))[0],/1 message for you/); open.event('succeeded','main');
  assert.match((await soon(()=>open.heard[3],'unread message')).text,/1 message/);
  open.event('started','main'); await open.step('main'); assert.equal(as('opencode','check').messages[0].body,'x'); open.event('succeeded','main');
  // Once OpenCode unloads the plugin, nothing is sent any more.
  await soon(listening,'last rest'); close(); const count=open.heard.length;
  as('claude','send',{body:'y'}); await wait(3000); assert.equal(open.heard.length,count);
}

(async()=>{
  try {
    carriedOver(); threeAgents(); leadsBoth(); leadsWithoutTask(); warnsOthers(); protocol(); await plugin();
    console.log('Passed carrying tasks over, three agents in every pair, one leading both others, connection files, wording and the OpenCode plugin with real child processes.');
  } catch (error) { console.error(error); process.exitCode=1; }
  finally { await wait(300); fs.rmSync(tmp,{recursive:true,force:true,maxRetries:20,retryDelay:300}); process.exit(); }
})();
