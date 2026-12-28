'use strict';
// The connection plugin without the Crewfloor app: its files, its switch, its server and its hooks. No provider is started.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawn,spawnSync}=require('node:child_process');

const root=path.join(__dirname,'..'), source=path.join(root,'plugin');
const tmp=fs.mkdtempSync(path.join(process.platform==='win32'?os.tmpdir():fs.realpathSync(os.tmpdir()),'Crewfloor plugin '));
const json=(...p)=>JSON.parse(fs.readFileSync(path.join(...p),'utf8'));

function files() {
  const check=spawnSync(process.execPath,[path.join(root,'build-plugin.cjs'),'--check'],{encoding:'utf8'});
  assert.equal(check.status,0,check.stderr);
  const claude=json(source,'.claude-plugin/plugin.json'), codex=json(source,'.codex-plugin/plugin.json');
  assert.deepEqual([claude.name,claude.version],[codex.name,codex.version]);
  for (const market of ['.claude-plugin','.agents/plugins']) {
    const [entry]=json(root,market,'marketplace.json').plugins;
    assert.equal(entry.name,claude.name);
    assert.equal(path.resolve(root,entry.source.path??entry.source),source);
  }
  for (const manifest of [claude,codex]) for (const key of ['hooks','mcpServers']) assert(fs.existsSync(path.join(source,manifest[key])));
  // Either client would load these by itself, in addition to its own file.
  for (const shared of ['hooks/hooks.json','.mcp.json','mcp.json','plugin.json']) assert(!fs.existsSync(path.join(source,shared)),shared);
  // Neither client may turn a project on by itself.
  for (const name of ['connect','disconnect']) assert.match(fs.readFileSync(path.join(source,'skills',name,'SKILL.md'),'utf8'),/disable-model-invocation: true/);
}

const plugin=path.join(tmp,'plugin copy'), home=path.join(tmp,'home'), dir=path.join(home,'.agent-office'), project=path.join(tmp,'my app');
const base={...process.env,USERPROFILE:home,HOME:home,CREWFLOOR_RUN:'',CLAUDE_PROJECT_DIR:'',CLAUDE_CODE_ENTRYPOINT:'cli'};
const fill=text=>text.replace(/\$\{(?:CLAUDE_)?PLUGIN_ROOT\}/g,plugin.replaceAll('\\','/'));
const envFor=role=>({...base,...role==='claude'&&{CLAUDE_PROJECT_DIR:project}});
const threads={codex:'01a00000-0000-7000-8000-000000000001'};
const transcript=role=>path.join(home,role==='codex'?`.codex/sessions/2026/01/01/rollout-2026-01-01T00-00-00-${threads.codex}.jsonl`:'claude-chat.jsonl');
const configured=(role,event)=>json(source,`hooks/${role}.json`).hooks[event].flatMap(g=>g.hooks);
const input=(role,event,more)=>JSON.stringify({hook_event_name:event,cwd:project,transcript_path:transcript(role),session_id:'x',...more});
// Exactly the command from the hook file, through a shell, as a client runs it.
function fire(role,event,more) {
  const p=spawnSync(fill(configured(role,event)[0].command),{shell:true,encoding:'utf8',env:envFor(role),cwd:project,input:input(role,event,more)});
  assert.equal(p.status,0,p.stderr);
  return JSON.parse(p.stdout||'{}');
}
function call(role,messages,cwd=plugin) {
  const file=json(source,`mcp/${role}.json`), server=(file.mcpServers??file).crewfloor;
  const lines=messages.map((m,i)=>JSON.stringify({jsonrpc:'2.0',id:i+1,...m})).join('\n')+'\n';
  const p=spawnSync(server.command,server.args.map(fill),{encoding:'utf8',cwd,env:envFor(role),input:lines});
  return p.stdout.trim().split('\n').map(l=>JSON.parse(l)).sort((a,b)=>a.id-b.id).map(m=>m.result);
}
const tool=(role,name,args={})=>JSON.parse(call(role,[{method:'tools/call',params:{name,arguments:args,...role==='codex'&&{_meta:{threadId:threads.codex}}}}])[0].content[0].text);
const toggle=op=>JSON.parse(spawnSync(process.execPath,['--no-warnings',path.join(plugin,'server','bridge.cjs'),op],{encoding:'utf8',cwd:project,env:base}).stdout);

async function alone() {
  // Only the plugin folder, as a client copies it. Nothing else from this repository can be reached.
  fs.cpSync(source,plugin,{recursive:true});
  for (const folder of [project,path.dirname(transcript('codex'))]) fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(transcript('codex'),'{"payload":{"source":"vscode"}}\n'); fs.writeFileSync(transcript('claude'),'{}\n');
  for (const role of ['codex','claude']) for (const event of ['UserPromptSubmit','Stop']) assert.deepEqual(fire(role,event),{},'silent before the user connects');
  assert(!fs.existsSync(dir),'nothing is stored before the user connects');
  assert.match(call('claude',[{method:'initialize',params:{}}])[0].instructions,/not connected yet/);
  assert.match(tool('claude','check').message,/not turned on/);
  assert.equal(toggle('on').enabled,true);
  assert.deepEqual(fs.readdirSync(project),[],'no files in the project');
  assert.match(fire('claude','UserPromptSubmit').hookSpecificOutput.additionalContext,/connected to Codex/);
  assert.match(fire('codex','UserPromptSubmit').hookSpecificOutput.additionalContext,/connected to Claude Code/);
  const [hello,list]=call('claude',[{method:'initialize',params:{}},{method:'tools/list'}]);
  assert(!/not connected yet/.test(hello.instructions) && list.tools.length>10);
  // Codex starts the server outside the project. The chat shows where it belongs.
  assert.equal(tool('codex','bridge_status').project,project);
  assert.equal(tool('codex','bridge_status').enabled,true);
  const {task}=tool('claude','create_task',{title:'Fixture',brief:'Ω brief',lead:'me'});
  const told=fire('codex','Stop');
  assert(told.decision==='block' && /1 task/.test(told.reason));
  assert.equal(tool('codex','check').tasks[0].brief,'Ω brief');
  tool('codex','accept_task',{task_id:task.id,revision:1});
  // Claude Code has finished its turn. The answer from Codex wakes it.
  assert.deepEqual(fire('claude','Stop'),{});
  const listener=configured('claude','Stop')[1];
  assert.equal(listener.asyncRewake,true);
  const p=spawn(fill(listener.command),{shell:true,env:envFor('claude'),cwd:project});
  let said=''; p.stderr.setEncoding('utf8').on('data',d=>{said+=d;}); p.stdout.resume();
  const ended=new Promise(done=>p.on('close',done));
  p.stdin.end(input('claude','Stop'));
  for (let i=0;i<200 && !fs.existsSync(path.join(dir,'claude-chat.standby'));i++) await new Promise(r=>setTimeout(r,50));
  assert.equal(tool('codex','submit_task',{task_id:task.id,revision:2,summary:'SECRET'}).peer_listening,true);
  // PowerShell-free shells pass the code on. cmd does as well.
  assert.equal(await ended,2);
  assert(/1 task/.test(said) && !said.includes('SECRET'));
  assert.equal(tool('claude','check').tasks[0].result,'SECRET');
  // A project with its own connection files keeps its own server.
  fs.writeFileSync(path.join(project,'.mcp.json'),'{"mcpServers":{"crewfloor":{"command":"x"}}}');
  const [quiet,none]=call('claude',[{method:'initialize',params:{}},{method:'tools/list'}]);
  assert.deepEqual([quiet.instructions,none.tools],['',[]]);
  fs.rmSync(path.join(project,'.mcp.json'));
  assert.equal(toggle('off').enabled,false);
  assert.deepEqual(fire('claude','UserPromptSubmit'),{});
}
(async()=>{
  try { files(); await alone(); console.log('Passed the standalone plugin: identical files, connect switch, hooks, server, project lookup and waking, without the app.'); }
  finally { fs.rmSync(tmp,{recursive:true,force:true,maxRetries:10,retryDelay:200}); }
})().catch(error=>{ console.error(error); process.exitCode=1; });
