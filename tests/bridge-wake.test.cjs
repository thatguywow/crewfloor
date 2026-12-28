'use strict';
// Waking an idle Codex chat, with synthetic profiles and a stand-in for the Codex program. No provider is started.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {agent,office}=require('../bridge.cjs');
const {turnEnd,hook,automatic,caps}=require('../bridge-turn.cjs');
const {claimQueue,release,programs,wake}=require('../bridge-wake.cjs');

const tmp=fs.mkdtempSync(path.join(process.platform==='win32'?os.tmpdir():fs.realpathSync(os.tmpdir()),'Crewfloor wake '));
const hour=3600000, id=n=>`0000000${n}-1111-4111-8111-111111111111`;

function store(name,start=Date.UTC(2026,0,1)) {
  const home=path.join(tmp,name), dir=path.join(home,'.agent-office'), cwd=path.join(home,'app');
  fs.mkdirSync(cwd,{recursive:true});
  let now=start;
  const s={home,dir,cwd,tick:ms=>{now+=ms;},now:()=>now,
    as:(role,op,args)=>agent(dir,cwd,role,op,args,++now), user:(op,args={})=>office(dir,{op,cwd,...args},++now),
    chat:(n,source='"vscode"')=>{
      const file=path.join(home,'.codex','sessions','2026','01','01',`rollout-2026-01-01T00-00-00-${id(n)}.jsonl`);
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,`{"payload":{"source":${source}}}\n{"name":"mcp__crewfloor__check"}\n`);
      return file;
    },
    event:(file,event)=>fs.writeFileSync(path.join(dir,path.basename(file,'.jsonl')+'.event'),event),
    // As hook.ps1 does: first the event file, then the question of what to say.
    end:file=>{ s.event(file,'Stop'); return turnEnd(dir,{cwd,role:'codex',transcript:file,env:{}},++now).reason; },
    prompt:(file,prompt='hello')=>{ s.event(file,'UserPromptSubmit'); return hook(dir,'codex',{hook_event_name:'UserPromptSubmit',cwd,transcript_path:file,prompt},{},++now).hookSpecificOutput?.additionalContext; },
    claim:()=>claimQueue(dir,cwd,++now)};
  return s;
}
const say=(s,body='SECRET')=>s.as('claude','send',{body});

function choosing() {
  const s=store('choosing'), a=s.chat(1), b=s.chat(2), helper=s.chat(3,'{"subagent":"x"}'), script=s.chat(4,'"exec"');
  assert.equal(s.claim(),null);
  s.user('enable'); say(s);
  assert.equal(s.claim(),null,'no Codex chat is known');
  s.as('codex','check');
  for (const file of [a,b,helper,script]) s.prompt(file);
  say(s);
  assert.equal(s.claim(),null,'a busy chat hears it when its turn ends');
  s.event(b,'Interrupt');
  assert.equal(s.claim(),null,'after Esc only the user continues');
  s.event(b,'Stop'); s.event(helper,'Stop'); s.event(script,'Stop');
  fs.writeFileSync(path.join(s.dir,path.basename(b,'.jsonl')+'.fire'),'');
  assert.equal(s.claim(),null,'the user dismissed this agent');
  fs.rmSync(path.join(s.dir,path.basename(b,'.jsonl')+'.fire'));
  const got=s.claim();
  assert.equal(got.thread,id(2),'the lead chat used last, never a helper or a scripted run');
  assert.equal(got.home,path.join(s.home,'.codex').replaceAll('\\','/'));
  assert(got.text.startsWith(automatic) && /1 message/.test(got.text) && !/SECRET/.test(got.text));
  say(s);
  assert.equal(s.claim(),null,'one unread notice at a time');
  release(s.dir,got);
  assert.match(s.claim().text,/2 messages/,'a refused notice was not given');
  s.user('standby',{mode:'off'}); s.prompt(b); s.event(b,'Stop'); say(s);
  assert.equal(s.claim(),null,'the user turned it off');
  s.user('standby',{mode:'shared'}); s.tick(9*hour);
  assert.equal(s.claim(),null,'an old chat is left alone');
}
function proof() {
  const s=store('proof'), a=s.chat(1);
  s.user('enable'); s.prompt(a); s.end(a);
  const task=s.as('codex','create',{title:'t',brief:'b',lead:'me'}).task;
  assert.equal(s.as('claude','waiting').peer_listening,false);
  assert.equal(s.as('codex','waiting').wakes_you,undefined);
  s.prompt(a);
  assert.match(s.end(a),/crewfloor wait tool/,'without proof Codex listens as before');
  say(s);
  const first=s.claim();
  assert(first);
  assert.equal(s.as('claude','waiting').peer_listening,false,'a stored notice is not proof');
  assert.equal(s.prompt(a,first.text),undefined,'the notice already said it');
  assert.equal(s.as('codex','waiting').wakes_you,true);
  s.as('codex','check');
  s.as('claude','accept',{task_id:task.id,revision:1}); s.as('claude','submit',{task_id:task.id,revision:2,summary:'x'});
  s.as('codex','review',{task_id:task.id,revision:3,decision:'request_changes',notes:'more'});
  assert.equal(s.end(a),undefined,'a chat that can be woken ends its turn');
  assert.equal(s.as('claude','waiting').peer_listening,true);
  // The next notice stays unread, so the earlier way comes back.
  say(s); assert(s.claim());
  assert.equal(s.as('claude','waiting').peer_listening,false);
  s.prompt(a,'typed by the user'); s.as('codex','check');
  assert.match(s.end(a),/crewfloor wait tool/);
}
function limitsHold() {
  const s=store('limits'), a=s.chat(1);
  s.user('enable'); s.prompt(a); s.end(a);
  let sent=0;
  for (let i=0;i<caps.wake+5;i++) {
    say(s); const got=s.claim();
    if (got) { sent++; s.prompt(a,got.text); }
    s.as('codex','check'); s.event(a,'Stop');
  }
  assert.equal(sent,caps.wake);
}
// A run the user approved and a woken chat must not both take one task.
function approvedRun() {
  const s=store('run'), a=s.chat(1);
  s.user('enable'); s.prompt(a); s.end(a);
  const task=s.as('claude','create',{title:'t',brief:'b',lead:'me'}).task;
  s.user('grant',{task:task.id,revision:1,runs:1,minutes:10,usd:1,resume:false});
  assert.equal(s.claim(),null);
  assert(s.user('claim',{ready:['codex'],owner:'x'}).run,'the run starts');
  const w=store('run-woken'), b=w.chat(1);
  w.user('enable'); w.prompt(b); w.end(b); say(w); w.prompt(b,w.claim().text); w.as('codex','check'); w.event(b,'Stop');
  const next=w.as('claude','create',{title:'t',brief:'b',lead:'me'}).task;
  w.user('grant',{task:next.id,revision:1,runs:1,minutes:10,usd:1,resume:false});
  assert.equal(w.user('claim',{ready:['codex'],owner:'x'}).run,null,'an idle chat that can be woken comes first');
  assert(w.claim());
  assert(w.user('claim',{ready:['codex'],owner:'x'}).run,'it was told and did not take the task');
}
function finding() {
  const bin=path.join(tmp,'bin'), npm=path.join(tmp,'npm'), script=path.join(npm,'node_modules','@openai','codex','bin','codex.js');
  const name=process.platform==='win32'?'codex.exe':'codex';
  fs.mkdirSync(bin); fs.mkdirSync(path.dirname(script),{recursive:true});
  for (const file of [path.join(bin,name),script,path.join(npm,'codex.cmd')]) fs.writeFileSync(file,'');
  const found=[...programs({PATH:['.','relative',bin,bin,npm].join(path.delimiter),SystemRoot:tmp},process.platform==='win32'?'win32':'linux')].map(([f,a])=>[f,...a]);
  const ours=found.filter(p=>p.join().includes(tmp));
  assert.deepEqual(ours,process.platform==='win32'?[[path.join(bin,name)],[process.execPath,script]]:[[path.join(bin,name)]],'no relative folder, no .cmd file, no repeats');
}
async function realProcesses() {
  const s=store('real',Date.now()), a=s.chat(1), log=path.join(s.home,'log.json'), fake=path.join(s.home,'codex stand-in.cjs');
  fs.writeFileSync(fake,`require('fs').writeFileSync(${JSON.stringify(log)},JSON.stringify({args:process.argv.slice(2),home:process.env.CODEX_HOME}));process.exit(+process.env.FAKE_EXIT||0)`);
  s.user('enable'); s.prompt(a); s.event(a,'Stop');
  const env={...process.env,CREWFLOOR_CODEX:fake,CREWFLOOR_RUN:'',USERPROFILE:s.home,HOME:s.home};
  assert.equal(wake(s.dir,s.cwd,env),null,'nothing to say, so nothing starts');
  assert(!fs.existsSync(log));
  say(s);
  assert.deepEqual(wake(s.dir,s.cwd,{...env,FAKE_EXIT:'1'}),{stored:false}); fs.rmSync(log);
  assert.match(turnEnd(s.dir,{cwd:s.cwd,role:'codex',transcript:a,env:{}},Date.now()).reason,/1 message/,'after a refusal the turn end still tells it');
  s.as('codex','check'); s.event(a,'Stop');
  // The whole way: Claude Code calls a tool in its server, and the notice reaches the Codex program.
  const request=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'send_message',arguments:{body:'SECRET'}}})+'\n';
  const call=vars=>spawnSync(process.execPath,['--no-warnings',require.resolve('../bridge-mcp.cjs'),'--role','claude','--project',s.cwd],{encoding:'utf8',input:request,env:{...env,...vars}});
  assert.match(call({CREWFLOOR_RUN:'1'}).stdout,/queued/);
  await new Promise(done=>setTimeout(done,1500));
  assert(!fs.existsSync(log),'a launched run wakes nobody');
  assert.match(call({}).stdout,/queued/);
  for (let i=0;i<200 && !fs.existsSync(log);i++) await new Promise(done=>setTimeout(done,50));
  await new Promise(done=>setTimeout(done,200));
  const got=JSON.parse(fs.readFileSync(log,'utf8'));
  assert.deepEqual(got.args.slice(0,4),['queue','--thread',id(1),'--message']);
  assert(got.args[4].startsWith(automatic) && got.args.length===5 && !JSON.stringify(got).includes('SECRET'));
  assert.equal(path.resolve(got.home),path.join(s.home,'.codex'));
}
(async()=>{
  try {
    choosing(); proof(); limitsHold(); approvedRun(); finding(); await realProcesses();
    console.log('Passed waking Codex: choice of chat, one notice at a time, proof before relying on it, limits, approved runs, finding the program and separate processes.');
  } finally { fs.rmSync(tmp,{recursive:true,force:true,maxRetries:10,retryDelay:200}); }
})().catch(error=>{ console.error(error); process.exitCode=1; });
