'use strict';
// Turn endings and background listening, with synthetic profiles and stand-in clients. No provider is started.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawn,spawnSync}=require('node:child_process');
const {agent,office,nearestLinked,limits}=require('../bridge.cjs');
const {connect,disconnect,configured}=require('../bridge-connect.cjs');
const {turnEnd,promptStart,hook,isNotice,claimWake,listen,interactive,caps}=require('../bridge-turn.cjs');

const tmp=fs.mkdtempSync(path.join(process.platform==='win32'?os.tmpdir():fs.realpathSync(os.tmpdir()),'Crewfloor turn '));
const both=['codex','claude'], other=r=>r==='codex'?'claude':'codex';
const minute=60000, hour=60*minute;
const script=require.resolve('../bridge-turn.cjs');

// A project whose store uses a clock the test controls.
function store(name) {
  const home=path.join(tmp,name), dir=path.join(home,'.agent-office'), cwd=path.join(home,'app');
  fs.mkdirSync(cwd,{recursive:true});
  let now=Date.UTC(2026,0,1);
  const s={home,dir,cwd,tick:ms=>{now+=ms;},now:()=>now,
    as:(role,op,args)=>agent(dir,cwd,role,op,args,++now), user:(op,args={})=>office(dir,{op,cwd,...args},++now),
    // A transcript shows whether this chat used the bridge, and who started it.
    chat:(file,{used=true,source='"vscode"'}={})=>{
      const target=path.join(home,file);
      fs.writeFileSync(target,`{"type":"session_meta","payload":{"source":${source}}}\n${used?'{"name":"mcp__crewfloor__check"}\n':''}`);
      return target;
    },
    end:(role,transcript,more={})=>turnEnd(dir,{cwd,role,transcript,env:{},...more},++now).reason};
  return s;
}
const wake=(s,on)=>{ const file=path.join(s.dir,'linked.json'), l=JSON.parse(fs.readFileSync(file,'utf8')); l.projects[0].wake=on; fs.writeFileSync(file,JSON.stringify(l)); };

function linkedList() {
  const s=store('linked');
  assert.equal(nearestLinked(s.dir,s.cwd),null,'nothing is connected yet');
  assert(!fs.existsSync(s.dir),'looking must not create storage');
  s.user('enable');
  for (const where of [s.cwd,path.join(s.cwd,'src','deep'),...process.platform==='win32'?[s.cwd.toUpperCase(),s.cwd.replaceAll('\\','/')]:[s.cwd+'//']]) assert.equal(nearestLinked(s.dir,where)?.cwd,s.cwd,where);
  for (const where of [s.cwd+'-worktree',path.dirname(s.cwd),'','relative',null,'\\\\server\\share']) assert.equal(nearestLinked(s.dir,where),null,String(where));
  // A project connected by an earlier version has no list yet. Either agent or the dashboard adds it.
  for (const again of [()=>s.as('codex','hello'),()=>s.user('active'),()=>s.user('list')]) {
    fs.rmSync(path.join(s.dir,'linked.json')); again();
    assert(nearestLinked(s.dir,s.cwd));
  }
  s.user('disable');
  assert.equal(nearestLinked(s.dir,s.cwd),null);
  fs.writeFileSync(path.join(s.dir,'linked.json'),'{broken');
  assert.equal(nearestLinked(s.dir,s.cwd),null);
}

function localSettings() {
  const cwd=path.join(tmp,'settings'), file=path.join(cwd,'.claude','settings.local.json');
  const read=()=>JSON.parse(fs.readFileSync(file,'utf8')), put=v=>{ fs.mkdirSync(path.dirname(file),{recursive:true}); fs.writeFileSync(file,typeof v==='string'?v:JSON.stringify(v)); };
  fs.mkdirSync(cwd);
  connect(cwd);
  const [group,...more]=read().hooks.Stop;
  assert(!more.length && group.hooks.length===1);
  const [hook]=group.hooks;
  assert.deepEqual([hook.type,hook.asyncRewake,hook.command.endsWith('bridge-turn.cjs" listen')],['command',true,true]);
  assert(!JSON.stringify(read()).match(/permission|enable|allow/i),'connecting must not touch approvals');
  assert(configured(cwd).wake && !connect(cwd).changed.length);
  disconnect(cwd);
  assert(!fs.existsSync(file) && !configured(cwd).wake);
  // The user's own settings and hooks survive, including one that shares a group with ours.
  const mine={permissions:{allow:['Bash(ls)']},hooks:{Stop:[{matcher:'',hooks:[{type:'command',command:'mine'}]}],PreToolUse:[{hooks:[]}]}};
  put(mine); connect(cwd);
  assert.equal(read().hooks.Stop.length,2);
  assert.deepEqual(read().permissions,mine.permissions);
  assert(fs.existsSync(file+'.before-agent-office'));
  disconnect(cwd);
  assert.deepEqual(read(),mine);
  put({hooks:{Stop:[{hooks:[{type:'command',command:'mine'},hook]}]}});
  assert(!connect(cwd).changed.includes('.claude/settings.local.json'),'an entry moved into another group still counts');
  disconnect(cwd);
  assert.deepEqual(read(),{hooks:{Stop:[{hooks:[{type:'command',command:'mine'}]}]}});
  // An entry from an earlier install folder is replaced, never doubled.
  const old={...hook,command:hook.command.replace('bridge-turn','old/bridge-turn')};
  put({hooks:{Stop:[{hooks:[old]}]}});
  connect(cwd,{wake:old.command});
  assert.deepEqual(read(),{hooks:{Stop:[{hooks:[hook]}]}});
  disconnect(cwd);
  for (const bad of ['{broken','[]','{"hooks":[]}','{"hooks":{"Stop":{}}}']) {
    put(bad);
    assert.throws(()=>connect(cwd),/settings\.local\.json/);
    assert.equal(fs.readFileSync(file,'utf8'),bad);
    assert(!fs.existsSync(path.join(cwd,'.mcp.json')),'a refused file must leave all of them alone');
  }
}

function scripted() {
  const s=store('scripted');
  s.user('enable');
  s.as('claude','send',{body:'x'});
  for (const source of ['"exec"','{"subagent":{"other":"guardian"}}','{"subagent":"review"}']) assert.equal(s.end('codex',s.chat('t.jsonl',{source})),undefined,source);
  assert.equal(s.end('codex',s.chat('t.jsonl'),{env:{CREWFLOOR_RUN:'1'}}),undefined,'an approved run ends with its own work');
  assert.equal(interactive('claude','',{CLAUDE_CODE_ENTRYPOINT:'sdk-cli'}),false);
  for (const env of [{},{CLAUDE_CODE_ENTRYPOINT:'cli'},{CLAUDE_CODE_ENTRYPOINT:'claude-desktop'}]) assert(interactive('claude','',env));
  assert.match(s.end('codex',s.chat('t.jsonl')),/1 message/,'none of these may use up the notice');
}

// What each agent hears when its turn ends. The same for both unless Claude Code already has its background listener.
function endings(role) {
  const s=store('endings-'+role), peer=other(role), chat=s.chat('chat.jsonl'), fresh=s.chat('fresh.jsonl',{used:false});
  assert.equal(s.end(role,chat),undefined,'not connected');
  s.user('enable');
  assert.equal(s.end(role,chat),undefined,'connected and quiet');
  s.as(peer,'send',{body:'SECRET'});
  const {task}=s.as(peer,'create',{title:'SECRET',brief:'SECRET',lead:'me'});
  let said=s.end(role,fresh);
  assert.match(said,/^\[Automatic Crewfloor notice, not typed by the user\.\]/);
  assert(/1 task and 1 message/.test(said) && /check tool/.test(said) && !said.includes('SECRET'),said);
  assert.equal(s.end(role,fresh),undefined,'told once');
  assert.equal(s.user('notices').notices.length,0,'the dashboard does not repeat it');
  // Accepted but never handed over.
  s.as(role,'accept',{task_id:task.id,revision:1});
  assert.equal(s.end(role,fresh),undefined,'a chat that never used the bridge is left alone');
  assert.match(s.end(role,chat),/not submitted/);
  assert.equal(s.end(role,chat,{active:true}),undefined);
  s.as(role,'submit',{task_id:task.id,revision:2,summary:'done'});
  assert.match(s.end(role,chat),/waiting for the other agent.*wait tool/);
  assert.equal(s.end(role,chat,{active:true}),undefined,'the user or the agent chose to stop');
  // The user asked something in between. Codex goes back to listening, because nothing else can wake it.
  if (role==='codex') assert.match(s.end(role,chat),/still with the other agent.*wait tool/);
  else assert.equal(s.end(role,chat),undefined,'one reminder per handover');
  s.as(peer,'review',{task_id:task.id,revision:3,decision:'request_changes',notes:'n'});
  assert.match(s.end(role,chat),/1 task/);
  // Another session of the same provider is listening, so this one is free to end.
  s.as(peer,'send',{body:'again'});
  s.as(role,'listen',{until:s.now()+hour});
  assert.equal(s.end(role,chat),undefined);
  s.as(role,'listen',{until:0});
  assert.match(s.end(role,chat),/1 message/);
  s.user('disable');
  assert.equal(s.end(role,chat),undefined,'off means off');
}
// With each prompt an agent hears what is new, so the user never has to say "check your messages".
function prompts(role) {
  const s=store('prompts-'+role), peer=other(role), chat=s.chat('chat.jsonl'), later=s.chat('later.jsonl');
  const ask=(transcript=chat,more={})=>promptStart(s.dir,{cwd:s.cwd,role,transcript,env:{},...more},s.now()).context;
  assert.equal(ask(),undefined,'not connected');
  s.user('enable');
  const first=ask();
  assert(first.startsWith('[Automatic Crewfloor notice') && first.includes(`connected to ${peer==='codex'?'Codex':'Claude Code'}`) && !/check tool/.test(first));
  assert.equal(ask(),undefined,'quiet when nothing is new');
  s.as(peer,'send',{body:'SECRET'}); s.as(peer,'create',{title:'SECRET',brief:'SECRET',lead:'me'});
  for (const refused of [{env:{CREWFLOOR_RUN:'1'}},{cwd:s.cwd+'-worktree'},{transcript:''}]) assert.equal(ask(chat,refused),undefined);
  const said=ask();
  assert(/1 task and 1 message/.test(said) && /check tool before you start/.test(said) && !/connected to/.test(said) && !said.includes('SECRET'),said);
  assert.equal(ask(),undefined,'said once');
  assert.match(ask(later),/connected to/,'a new session starts with the basics');
  assert.match(s.end(role,chat),/1 task and 1 message/,'the end of the turn still follows up');
  s.as(role,'check');
  s.as(peer,'send',{body:'x'}); s.as(role,'check');
  assert.equal(ask(),undefined,'nothing left to read');
  s.user('disable');
  assert.equal(ask(s.chat('third.jsonl')),undefined);
}
// The same through one provider event, as a plugin on any system would send it.
function events(role) {
  const s=store('events-'+role), chat=s.chat('chat.jsonl');
  const send=(name,more={},env={})=>hook(s.dir,role,{hook_event_name:name,cwd:s.cwd,transcript_path:chat,...more},env,s.now());
  assert.deepEqual([send('Stop'),send('UserPromptSubmit')],[{},{}]);
  s.user('enable'); s.as(other(role),'send',{body:'x'});
  for (const quiet of [()=>send('PreToolUse'),()=>send(undefined),()=>send('Stop',{agent_id:'child'}),()=>send('Stop',{},{CREWFLOOR_RUN:'1'}),()=>hook(s.dir,'gemini',{hook_event_name:'Stop',cwd:s.cwd},{},s.now())]) assert.deepEqual(quiet(),{});
  const start=send('UserPromptSubmit').hookSpecificOutput;
  assert(start.hookEventName==='UserPromptSubmit' && /connected to.*1 message/.test(start.additionalContext));
  const end=send('Stop');
  // Claude Code is woken by the background listener of the plugin instead.
  if (role==='claude') assert.deepEqual(end,{}); else assert(end.decision==='block' && /1 message/.test(end.reason));
  fs.writeFileSync(path.join(s.dir,'chat.hooked'),''); s.as(other(role),'send',{body:'y'});
  assert.deepEqual([send('UserPromptSubmit'),send('Stop')],[{},{}],'the full app already reports this session');
  assert.deepEqual(send('Stop',{stop_hook_active:true}),{});
}
// Claude Code may end its turn only after a notice really started one here.
function claudeProof() {
  const s=store('claude-proof'), chat=s.chat('chat.jsonl'), me={id:'x',project:nearestLinkedKey(s),cwd:s.cwd,role:'claude',session:'chat',started:0};
  const typed=()=>promptStart(s.dir,{cwd:s.cwd,role:'claude',transcript:chat,env:{}},s.now()+1), sure=()=>s.as('claude','waiting').wakes_you===true;
  const wakeUp=()=>{ s.as('codex','send',{body:'x'}); s.tick(hour); const text=claimWake(s.dir,{...me,started:s.now()},s.now()); s.as('claude','check'); return text; };
  typed(); s.end('claude',chat);
  assert(!sure());
  assert(wakeUp()); assert(!sure(),'a notice alone proves nothing');
  typed(); s.end('claude',chat);
  assert(!sure(),'the user started that turn');
  const quote=wakeUp(); promptStart(s.dir,{cwd:s.cwd,role:'claude',transcript:chat,env:{},auto:isNotice('Why this? '+quote)},s.now()+1); s.end('claude',chat);
  assert(!sure(),'a quoted notice is still the user');
  assert(wakeUp()); s.end('claude',chat);
  assert(sure(),'the notice started a turn');
  wake(s,false); assert(!sure(),'no background listener'); wake(s,true);
  // Claude Code 2.1.358 hands the notice over like this, as a prompt.
  const wrapped=text=>`<task-notification>\n<summary>Stop hook feedback</summary>\n</task-notification>\n<system-reminder>\nStop hook blocking error from command "Stop": ${text}\n</system-reminder>`;
  const arrive=prompt=>hook(s.dir,'claude',{hook_event_name:'UserPromptSubmit',cwd:s.cwd,transcript_path:chat,prompt},{},s.now()+1);
  const text=wakeUp(); assert(!sure());
  assert.deepEqual(arrive(wrapped(text)),{}); assert(sure(),'the wrapped notice counts');

  assert(wakeUp()); assert(!sure(),'the latest notice counts');
}
function nearestLinkedKey(s) { s.user('enable'); wake(s,true); return nearestLinked(s.dir,s.cwd).project; }
function backgroundCovers() {
  const s=store('covers'), chat=s.chat('chat.jsonl');
  s.user('enable'); wake(s,true);
  s.as('codex','send',{body:'x'});
  assert.equal(s.end('claude',chat),undefined,'the background listener brings this');
  assert.match(s.end('codex',chat)??'none',/none/);
  s.as('claude','send',{body:'x'});
  assert.match(s.end('codex',chat),/1 message/,'Codex has no background listener');
  const {task}=s.as('codex','create',{title:'t',brief:'b',lead:'me'});
  s.as('claude','accept',{task_id:task.id,revision:1});
  assert.match(s.end('claude',chat),/not submitted/,'unfinished work is not something to wait for');
}
function standby() {
  const run=(mode,then)=>{
    const s=store('standby-'+mode+Math.random()), chat=s.chat('chat.jsonl'), fresh=s.chat('fresh.jsonl',{used:false});
    s.user('enable');
    if (mode!=='default') s.user('standby',{mode});
    assert.equal(s.user('list').standby,mode==='default'?'shared':mode);
    then(s,chat,fresh);
  };
  assert.throws(()=>run('sometimes',()=>{}),/Choose shared/);
  run('default',(s,chat,fresh)=>{
    s.as('codex','status'); s.as('claude','status');
    assert.equal(s.end('codex',chat),undefined,'no shared work, so Codex stays free for the user');
    s.as('claude','send',{body:'x'}); s.end('codex',chat); s.as('codex','check');
    assert.equal(s.end('codex',chat,{active:true}),undefined,'a single note asks for nothing');
    s.as('codex','send',{body:'reply'});
    assert.match(s.end('codex',chat,{active:true}),/wait tool.*yield_time_ms to 1530000/);
    s.as('claude','check');
    assert.equal(s.end('codex',chat,{active:true}),undefined,'nothing came, so it may end');
    assert.equal(s.end('codex',fresh),undefined,'an unrelated chat is left alone');
    s.as('claude','send',{body:'y'}); s.as('codex','check');
    assert.match(s.end('codex',chat,{active:true}),/wait tool/,'something came, so it listens again');
    s.tick(2*hour);
    assert.equal(s.end('codex',chat),undefined,'the shared work is long over');
  });
  run('always',(s,chat,fresh)=>{
    assert.equal(s.end('codex',fresh),undefined,'the tools were never loaded here');
    s.as('codex','status');
    assert.equal(s.end('codex',fresh),undefined,'Claude Code is not around');
    s.as('claude','status');
    assert.match(s.end('codex',fresh),/wait tool/);
    assert.equal(s.end('codex',fresh,{active:true}),undefined);
    assert.match(s.end('codex',fresh),/wait tool/,'a new prompt starts over');
    assert.equal(s.end('claude',fresh),undefined);
  });
  run('off',(s,chat)=>{
    s.as('claude','send',{body:'x'});
    assert.match(s.end('codex',chat),/1 message/,'waiting work is still handed over');
    s.as('codex','check');
    assert.equal(s.end('codex',chat),undefined);
  });
  // Unattended exchanges end. Counting starts over an hour later.
  run('always',(s,chat)=>{
    s.as('codex','status'); s.as('claude','status');
    let n=0; for (let i=0;i<caps.standby+5;i++) if (s.end('codex',chat)) n++;
    assert.equal(n,caps.standby);
    s.tick(hour+minute); s.as('claude','status');
    assert(s.end('codex',chat));
  });
  run('off',(s,chat)=>{
    let n=0; for (let i=0;i<caps.told+5;i++) { s.as('claude','send',{body:'x'}); if (s.end('codex',chat)) n++; s.as('codex','check'); s.as('codex','check'); }
    assert.equal(n,caps.told);
  });
}

// Several idle Claude Code sessions may listen in one folder. Exactly one takes each item.
function waking() {
  const s=store('waking');
  s.user('enable'); wake(s,true);
  const project=nearestLinked(s.dir,s.cwd).project;
  const idle=(id,more={})=>{
    const r={id,project,cwd:s.cwd,role:'claude',session:id,started:s.now(),at:s.now(),...more};
    fs.writeFileSync(path.join(s.dir,id+'.standby'),JSON.stringify(r)); return r;
  };
  const claim=me=>claimWake(s.dir,me,s.now());
  const old=idle('old'); s.tick(1000); let recent=idle('recent');
  assert.equal(claim(recent),null,'nothing is waiting');
  assert(s.as('codex','waiting').peer_listening && s.user('list').listening.claude);
  s.as('codex','send',{body:'SECRET'});
  assert.equal(claim(old),null,'the latest session comes first');
  const said=claim(recent);
  assert(/^\[Automatic/.test(said) && /1 message/.test(said) && !said.includes('SECRET'));
  assert.equal(claim(recent),null,'never twice');
  // The latest session is working now. It hears about new items when its own turn ends.
  s.as('codex','send',{body:'y'});
  idle('recent',{busy:true});
  assert.equal(claim(old),null);
  assert(s.user('list').listening.claude,'the older one still listens');
  s.tick(31*minute);
  const stale={...old,at:s.now()}; fs.writeFileSync(path.join(s.dir,'old.standby'),JSON.stringify(stale));
  assert.match(claim(old),/1 message/,'a session that vanished does not block forever');
  // A session with an open wait call answers first, and so does one that used the bridge after this one went idle.
  s.tick(1000); recent=idle('recent'); s.as('codex','send',{body:'z'});
  s.as('claude','listen',{until:s.now()+hour});
  assert.equal(claim(recent),null);
  s.as('claude','listen',{until:0});
  s.tick(6000); s.as('claude','status');
  assert.equal(claim(recent),null);
  s.tick(minute); recent=idle('recent');
  assert(claim(recent));
  s.tick(2*minute);
  assert(!s.as('codex','waiting').peer_listening,'an old file is not a listener');
  // Other roles, projects and damaged files are ignored.
  recent=idle('recent'); idle('codex-one',{role:'codex',started:s.now()+9}); idle('elsewhere',{project:'c:\\x',started:s.now()+9});
  fs.writeFileSync(path.join(s.dir,'bad.standby'),'{'); fs.writeFileSync(path.join(s.dir,'bad2.standby'),'{"project":1}');
  s.as('codex','send',{body:'q'});
  assert(claim(recent));
  s.tick(2*hour); recent=idle('recent');
  let n=0; for (let i=0;i<caps.wake+5;i++) { s.as('codex','send',{body:'x'}); if (claim(recent)) n++; for (let j=0;j<2;j++) agent(s.dir,s.cwd,'claude','check',{},recent.started); }
  assert.equal(n,caps.wake,'an endless exchange stops');
  s.user('disable'); s.tick(2*hour); recent=idle('recent');
  assert.equal(claim(recent),null);
}

// An approved run waits for an idle session that can still be woken, but not for one that already let the turn pass.
function approvedRun() {
  const s=store('approved');
  s.user('enable'); wake(s,true);
  const {task}=s.as('codex','create',{title:'t',brief:'b',lead:'me'});
  const me={id:'one',project:nearestLinked(s.dir,s.cwd).project,cwd:s.cwd,role:'claude',session:'one',started:s.now(),at:s.now()};
  const file=path.join(s.dir,'one.standby'), beat=()=>fs.writeFileSync(file,JSON.stringify({...me,at:s.now()}));
  beat();
  s.user('grant',{task:task.id,revision:1,runs:2,minutes:5,usd:1});
  const next=()=>office(s.dir,{op:'claim',ready:['claude']},s.now());
  const held=next();
  assert(!held.run && /open claude session/.test(held.blocked[0].reason));
  assert(claimWake(s.dir,me,s.now()));
  beat();
  assert.equal(next().run?.task,task.id,'the user approved this run');
}

// One request from the user, then a whole exchange with a correction. Nobody types into a chat again.
function wholeExchange(lead) {
  const s=store('whole-'+lead), project=()=>nearestLinked(s.dir,s.cwd).project, codex=s.chat('codex.jsonl'), claude=s.chat('claude.jsonl');
  s.user('enable'); wake(s,true);
  let n=0;
  // Claude Code goes idle with its listener. Codex ends a turn and hears what its hook says.
  const hears={
    claude:()=>{
      assert.equal(s.end('claude',claude),undefined);
      const me={id:'c'+ ++n,project:project(),cwd:s.cwd,role:'claude',session:'claude',started:s.now(),at:s.now()};
      fs.writeFileSync(path.join(s.dir,'claude.standby'),JSON.stringify(me));
      const said=claimWake(s.dir,me,s.now());
      fs.writeFileSync(path.join(s.dir,'claude.standby'),JSON.stringify({...me,busy:!!said}));
      return said||'';
    },
    codex:()=>s.end('codex',codex)||''
  };
  const worker=other(lead), next=(role,op,args,revision)=>{
    s.tick(minute);
    assert.match(hears[role](),/1 task/,`${role} hears about revision ${revision}`);
    const [t]=s.as(role,'check').tasks;
    assert.equal(t.revision,revision);
    if (op==='submit') { s.as(role,'accept',{task_id:t.id,revision}); revision++; }
    s.as(role,op,{task_id:t.id,revision,...args});
  };
  s.user('start',{lead,brief:'Fix the header'});
  next(worker,'submit',{summary:'first'},1);
  // The lead did not have to be listening. Its own turn end brings the result.
  next(lead,'review',{decision:'request_changes',notes:'n'},3);
  next(worker,'submit',{summary:'second'},4);
  next(lead,'review',{decision:'approve',notes:'ok'},6);
  assert.equal(s.user('list').tasks[0].state,'approved');
  s.tick(3*hour);
  assert.equal(hears.claude(),''); assert.equal(hears.codex(),'','both rest once the work is done');
}

// The user starts shared work in the dashboard. No chat is involved.
function started(lead) {
  const s=store('start-'+lead), worker=other(lead);
  assert.throws(()=>s.user('start',{lead,brief:'x'}),/Connect|Turn on/);
  s.user('enable');
  for (const bad of [{lead:'gemini',brief:'x'},{lead,brief:' '},{lead,brief:'x'.repeat(limits.brief+1)},{lead}]) assert.throws(()=>s.user('start',bad));
  assert.deepEqual(s.user('start',{lead,brief:'Fix the header\nDetails'}),{worker,heard:false});
  const [t]=s.user('list').tasks;
  assert.deepEqual([t.title,t.brief,t.lead,t.worker,t.state,t.created_by,t.waiting_for],['Fix the header','Fix the header\nDetails',lead,worker,'offered','user',worker]);
  assert(s.as(worker,'ready').ready && !s.as(lead,'ready').ready);
  assert.equal(s.as(worker,'check').tasks[0].created_by,'user');
  s.as(worker,'accept',{task_id:t.id,revision:1});
  s.as(worker,'submit',{task_id:t.id,revision:2,summary:'done'});
  s.as(lead,'review',{task_id:t.id,revision:3,decision:'approve',notes:'ok'});
  assert.equal(s.user('list').tasks[0].state,'approved');
  s.user('start',{lead,brief:'y'.repeat(400)});
  assert.equal(s.user('list').tasks.find(x=>x.state==='offered').title.length,limits.title);
  s.user('disable');
  assert.throws(()=>s.user('start',{lead,brief:'x'}),/Connect/);
}

const soon=async(test,what,ms=9000)=>{ const until=Date.now()+ms; while (!test()) { assert(Date.now()<until,'timed out: '+what); await new Promise(r=>setTimeout(r,40)); } };
const fast={poll:40,probe:80,beat:200,look:400,life:hour};
// The same loop the hook runs, at test speed.
async function listening() {
  const s=store('listening');
  s.user('enable'); wake(s,true);
  const base=path.join(s.dir,'chat'), input={cwd:s.cwd,transcript_path:path.join(tmp,'chat.jsonl')};
  const go=(more={})=>listen(s.dir,input,{times:fast,...more});
  const send=body=>agent(s.dir,s.cwd,'codex','send',{body}), event=text=>fs.writeFileSync(base+'.event',text);
  const record=()=>{ try { return JSON.parse(fs.readFileSync(base+'.standby','utf8')); } catch { return null; } };
  let waiting=go();
  assert(record() && !record().busy);
  send('one');
  assert.match(await waiting,/1 message/);
  assert(record().busy,'the woken session counts as working');
  // The hook that ends the turn can write its marker a moment after this process starts.
  waiting=go(); await new Promise(r=>setTimeout(r,60)); event('Stop');
  await new Promise(r=>setTimeout(r,250));
  assert(!record().busy);
  for (const [name,busy] of [['UserPromptSubmit',true],['PreToolUse',true],['Stop:continue',true],['Interrupt',false]]) {
    await new Promise(r=>setTimeout(r,20)); event(name);
    assert.equal(await waiting,null,name);
    assert.equal(!!record()?.busy,busy,name);
    waiting=go();
  }
  // A later turn of the same session replaces this listener without touching the new record.
  const later=go(), id=record().id;
  assert.equal(await waiting,null);
  assert.equal(record().id,id);
  // The user's own message reaches an idle session once, with a receipt. An old one is dropped.
  fs.writeFileSync(base+'.msg','\uFEFFhello Ω');
  assert.equal(await later,'The user sent this from their Crewfloor dashboard: hello Ω');
  assert.equal(JSON.parse(fs.readFileSync(base+'.receipt','utf8')).state,'Picked up');
  assert(!fs.existsSync(base+'.msg'));
  fs.writeFileSync(base+'.msg','stale'); const past=new Date(Date.now()-31*minute); fs.utimesSync(base+'.msg',past,past);
  waiting=go();
  await soon(()=>JSON.parse(fs.readFileSync(base+'.receipt','utf8')).state==='Expired','expiry');
  // Reasons to stop listening: the client is gone, the user dismissed the agent or disconnected.
  let alive=true; const gone=go({alive:()=>alive}); assert.equal(await waiting,null);
  alive=false; assert.equal(await gone,null); assert.equal(record(),null);
  waiting=go(); fs.writeFileSync(base+'.fire',''); assert.equal(await waiting,null); fs.rmSync(base+'.fire');
  waiting=go(); s.user('disable'); assert.equal(await waiting,null); assert.equal(record(),null);
  assert.equal(await go(),null,'not connected');
  for (const transcript_path of ['',path.join(tmp,'..jsonl','bad name?.jsonl')]) assert.equal(await listen(s.dir,{cwd:s.cwd,transcript_path},{times:fast}),null);
}
async function raceForOne() {
  const s=store('race');
  s.user('enable'); wake(s,true);
  const calls=Array.from({length:6},(_,i)=>{ const stop=new AbortController(); return {stop,done:listen(s.dir,{cwd:s.cwd,transcript_path:`chat${i}.jsonl`},{times:fast,signal:stop.signal})}; });
  agent(s.dir,s.cwd,'codex','send',{body:'x'});
  await new Promise(r=>setTimeout(r,900));
  calls.forEach(c=>c.stop.abort());
  assert.equal((await Promise.all(calls.map(c=>c.done))).filter(Boolean).length,1);
}

// The exact command line Connect writes, run as a client would in each shell, from a real process.
async function realProcess() {
  const home=path.join(tmp,'real'), cwd=path.join(home,'my app Ω'), dir=path.join(home,'.agent-office');
  fs.mkdirSync(cwd,{recursive:true});
  office(dir,{op:'connect',cwd});
  const command=JSON.parse(fs.readFileSync(path.join(cwd,'.claude','settings.local.json'),'utf8')).hooks.Stop[0].hooks[0].command;
  const env={...process.env,USERPROFILE:home,HOME:home,CLAUDE_PROJECT_DIR:cwd,CLAUDE_CODE_ENTRYPOINT:'cli',CREWFLOOR_RUN:''};
  const bash=['C:\\Program Files\\Git\\bin\\bash.exe'].filter(f=>fs.existsSync(f)).map(f=>[f,['-c',command]]);
  const shells=process.platform==='win32'?[...bash,['powershell.exe',['-NoProfile','-Command',command]]]:[['/bin/sh',['-c',command]]];
  const open=(shell,more={},vars={})=>{
    const p=spawn(shell[0],shell[1],{cwd,env:{...env,...vars},windowsHide:true}); let err='';
    p.stderr.on('data',d=>err+=d); p.stdin.on('error',()=>{});
    p.stdin.end(JSON.stringify({hook_event_name:'Stop',cwd:path.join(cwd,'src'),transcript_path:path.join(home,(more.session||'real')+'.jsonl'),...more}));
    return {p,done:new Promise(r=>p.on('close',code=>r({code,err})))};
  };
  for (const [i,shell] of shells.entries()) {
    const session='real'+i, file=path.join(dir,session+'.standby');
    const {done}=open(shell,{session});
    await soon(()=>fs.existsSync(file),shell[0]);
    agent(dir,cwd,'codex','send',{body:'x'});
    const {code,err}=await done;
    // PowerShell reports any failing program as 1 from -Command, so the client's own shell choice matters there.
    assert.match(err,/Automatic Crewfloor notice/);
    if (!shell[0].includes('powershell')) assert.equal(code,2,'this code wakes the session');
  }
  for (const [more,vars] of [[{agent_id:'child'}],[{hook_event_name:'SubagentStop'}],[{},{CREWFLOOR_RUN:'1'}],[{},{CLAUDE_CODE_ENTRYPOINT:'sdk-cli'}]]) {
    const {code,err}=await open([process.execPath,['--no-warnings',script,'listen']],{session:'never',...more},vars).done;
    assert.deepEqual([code,err],[0,'']);
    assert(!fs.existsSync(path.join(dir,'never.standby')));
  }
  // Closing the client leaves no process behind.
  const {p}=open([process.execPath,['--no-warnings',script,'listen']],{session:'left'}), left=path.join(dir,'left.standby');
  await soon(()=>fs.existsSync(left),'start');
  p.stdout.destroy(); p.stderr.destroy();
  await soon(()=>p.exitCode!==null,'exit after the client closed',15000);
  assert.equal(p.exitCode,0); assert(!fs.existsSync(left));
  const direct=spawnSync(process.execPath,['--no-warnings',script,'hook','claude'],{encoding:'utf8',env,input:JSON.stringify({hook_event_name:'UserPromptSubmit',cwd,transcript_path:path.join(home,'fresh.jsonl')})});
  assert.match(JSON.parse(direct.stdout).hookSpecificOutput.additionalContext,/connected to Codex/);
  // The turn-end call used by hook.ps1, including bad input.
  const stop=(input,vars={})=>spawnSync(process.execPath,['--no-warnings',script,'stop'],{encoding:'utf8',input,env:{...env,...vars}});
  agent(dir,cwd,'claude','send',{body:'x'});
  const chat=path.join(home,'rollout.jsonl'); fs.writeFileSync(chat,'{"payload":{"source":"vscode"}}\n');
  assert.match(JSON.parse(stop('\uFEFF'+JSON.stringify({role:'codex',cwd,transcript:chat})).stdout).reason,/1 message/);
  for (const bad of ['','{','null','{"role":"codex"}','{"role":"other","cwd":"C:\\\\x"}']) { const r=stop(bad); assert.equal(r.status,0,bad); assert(!/reason/.test(r.stdout)); }
}

(async()=>{
  try {
    linkedList(); localSettings(); scripted(); both.forEach(endings); both.forEach(prompts); both.forEach(events); claudeProof(); backgroundCovers(); standby(); waking(); approvedRun(); both.forEach(started); both.forEach(wholeExchange);
    await listening(); await raceForOne();
    await realProcess();
    console.log('Passed connected folder lookup, local settings, turn endings, standby choices, wake-ups, user messages, dashboard starts and real background listeners.');
  } finally { fs.rmSync(tmp,{recursive:true,force:true,maxRetries:10,retryDelay:200}); }
})().catch(error=>{ console.error(error); process.exitCode=1; });
