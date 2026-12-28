'use strict';
// What a new session learns about earlier work, in throwaway folders with a real Git repository. No provider is started.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {agent,office}=require('../bridge.cjs');
const {memory}=require('../memory.cjs');
const {promptStart,hook}=require('../bridge-turn.cjs');
const {editedPaths,noteEdits,recentEdits}=require('../bridge-context.cjs');

const tmp=fs.mkdtempSync(path.join(process.platform==='win32'?os.tmpdir():fs.realpathSync(os.tmpdir()),'Crewfloor context '));
const dir=path.join(tmp,'.agent-office'), cwd=path.join(tmp,'app'), hour=3600000;
const git=(...args)=>{ const p=spawnSync('git',['-C',cwd,'-c','user.name=t','-c','user.email=t@example.invalid','-c','commit.gpgsign=false',...args],{encoding:'utf8'}); assert.equal(p.status,0,p.stderr); return p.stdout.trim(); };
let now=Date.now();
const as=(role,op,args)=>agent(dir,cwd,role,op,args,++now), user=(op,args={})=>office(dir,{op,cwd,...args},++now);

function paths() {
  const at=(tool_name,tool_input)=>editedPaths({tool_name,tool_input,cwd}).map(p=>path.relative(cwd,p).replaceAll('\\','/'));
  assert.deepEqual(at('Edit',{file_path:path.join(cwd,'a.js')}),['a.js']);
  assert.deepEqual(at('NotebookEdit',{notebook_path:'n.ipynb'}),['n.ipynb']);
  const patch='*** Begin Patch\r\n*** Update File: src/one.js\r\n*** Move to: src/two.js\r\n@@\n+*** Add File: fake.js\n*** Add File: new file.md\n*** Delete File: old.js\n*** End Patch';
  for (const input of [{command:patch},{command:['apply_patch',patch]},{input:patch},{patch}]) assert.deepEqual(at('apply_patch',input),['src/one.js','src/two.js','new file.md','old.js']);
  for (const [tool,input] of [['Bash',{command:patch}],['Read',{file_path:'a'}],['Edit',null],['Edit',{file_path:7}],['apply_patch',{}]]) assert.deepEqual(at(tool,input),[]);
}
function edits() {
  const file=name=>path.join(cwd,name), seen=()=>recentEdits(dir,cwd,now).map(e=>[e.agent,e.file]);
  noteEdits(dir,'one','codex',[file('a.js'),file('src/b.js')],now-1000);
  noteEdits(dir,'one','codex',[file('a.js'),path.join(tmp,'app-worktree','x.js'),path.join(tmp,'secret.txt')],now);
  noteEdits(dir,'two','claude',[file('a.js')],now-2000);
  noteEdits(dir,'old','codex',[file('old.js')],now-5*hour);
  fs.appendFileSync(path.join(dir,'two.edits'),'broken\n{"at":1}\n{"at":"x","role":"codex","file":"y"}\nnull\n');
  assert.deepEqual(seen(),[['codex','a.js'],['codex','src/b.js'],['claude','a.js']],'only this project, only recent, latest first');
  // The same project reached through a link, with a file that is gone by now. Windows needs no link support here.
  if (process.platform!=='win32') {
    fs.mkdirSync(path.join(cwd,'real')); fs.symlinkSync(cwd,path.join(tmp,'link'));
    noteEdits(dir,'three','codex',[path.join(tmp,'link','real','gone.js'),path.join(tmp,'link','no folder','x.js')],now-20);
    assert.deepEqual(seen().filter(([,f])=>/gone|x\.js/.test(f)).map(([,f])=>f).sort(),['no folder/x.js','real/gone.js']);
    assert.equal(recentEdits(dir,path.join(tmp,'link'),now).length,recentEdits(dir,cwd,now).length);
    fs.rmSync(path.join(dir,'three.edits')); fs.rmSync(path.join(cwd,'real'),{recursive:true});
  }
  // A long session keeps its file small and its latest edits.
  for (let i=0;i<60;i++) noteEdits(dir,'long','claude',Array.from({length:50},(_,n)=>file(`deep/${'x'.repeat(80)}/${i}-${n}.js`)),now-3000);
  noteEdits(dir,'long','claude',[file('last.js')],now-10);
  assert(fs.statSync(path.join(dir,'long.edits')).size<400000);
  assert(seen().some(([,f])=>f==='last.js'));
  fs.rmSync(path.join(dir,'long.edits'));
  const past=new Date(now-80*hour); fs.utimesSync(path.join(dir,'old.edits'),past,past); seen();
  assert(!fs.existsSync(path.join(dir,'old.edits')),'old records are removed');
}
function story() {
  const chat=path.join(tmp,'chat.jsonl'), start=(role='claude',name='chat')=>promptStart(dir,{cwd,role,transcript:path.join(tmp,name+'.jsonl'),env:{}},++now).context;
  fs.writeFileSync(chat,'{}');
  user('enable');
  for (const name of fs.readdirSync(dir)) if (name.endsWith('.edits')) fs.rmSync(path.join(dir,name));
  assert(!/catch_up/.test(start('claude','empty')),'a new project needs no catching up');
  git('init','-q','-b','main'); fs.writeFileSync(path.join(cwd,'a.js'),'1'); git('add','.'); git('commit','-q','-m','one');
  const first=git('rev-parse','--short','HEAD');
  const {task}=as('claude','create',{title:'SECRET title',brief:'b',lead:'me'});
  as('codex','accept',{task_id:task.id,revision:1}); as('codex','submit',{task_id:task.id,revision:2,summary:'Result '+'x'.repeat(900)});
  as('claude','review',{task_id:task.id,revision:3,decision:'approve',notes:'Checked'});
  fs.writeFileSync(path.join(cwd,'a.js'),'2'); fs.writeFileSync(path.join(cwd,'näme.txt'),'x');
  as('claude','create',{title:'Still open',brief:'b',lead:'me'});
  hook(dir,'codex',{hook_event_name:'PostToolUse',agent_id:'helper',cwd,transcript_path:path.join(tmp,'rollout-x.jsonl'),tool_name:'apply_patch',tool_input:{command:'*** Update File: a.js'}},{},now);
  const note=memory(dir,{op:'save',cwd,kind:'Decision',source:'user',title:'SECRET note',body:'Use tabs',days:0},now).id;
  const said=start();
  assert.match(said,/1 open task, 1 task finished this week, 1 file changed by Codex in the last 4 hours, 1 saved note\. .*catch_up/);
  assert(!said.includes('SECRET') && !said.includes('a.js') && said.length<900,'counts only, and short');
  assert.equal(start(),undefined,'once per session');
  const got=as('claude','catchup');
  assert.deepEqual([got.git.branch,got.git.commit,got.git.uncommitted_count],['main',first,2]);
  assert.equal(got.git.recent_commits.length,1); assert(got.git.recent_commits[0].startsWith(first+' ') && got.git.recent_commits[0].endsWith(': one'));
  assert(got.git.uncommitted.includes('a.js') && got.git.uncommitted.some(f=>f.includes('näme.txt')));
  assert.deepEqual(got.open_tasks.map(t=>[t.title,t.waiting_for]),[['Still open','codex']]);
  fs.writeFileSync(path.join(cwd,'two words.txt'),'x');
  assert(as('claude','catchup').git.uncommitted.includes('two words.txt'),'no quotes around a name with spaces');
  fs.rmSync(path.join(cwd,'two words.txt'));
  // A broken index makes status fail while the commit is still readable.
  const index=path.join(cwd,'.git','index'), saved=fs.readFileSync(index);
  fs.writeFileSync(index,'broken');
  const failed=as('claude','catchup').git;
  fs.writeFileSync(index,saved);
  assert.deepEqual([failed.commit,failed.uncommitted,failed.uncommitted_count],[first,'unknown',undefined],'a failure is not reported as no changes');
  assert.equal(got.decided[0].at_commit,first); assert.equal(got.decided[0].review,'Checked'); assert(got.decided[0].result.length<410);
  assert.deepEqual(got.recent_edits.map(e=>[e.file,e.agent]),[['a.js','codex']]);
  assert.deepEqual(got.notes.map(n=>n.id),[note]); assert(!JSON.stringify(got).includes('Use tabs'));
  assert.equal(as('codex','note',{note_id:note}).note.body,'Use tabs','either agent can read a saved note');
  assert.throws(()=>as('codex','note',{note_id:'0'.repeat(36)}),/unavailable/);
  assert(JSON.stringify(got).length<6000);
  assert.equal(as('codex','waiting').waiting.tasks,1,'catching up does not count as delivery');
  user('disable');
  assert.throws(()=>as('claude','catchup'),/not turned on/); assert.throws(()=>as('claude','note',{note_id:note}),/not turned on/);
  fs.rmSync(path.join(dir,'rollout-x.edits'),{force:true});
  hook(dir,'codex',{hook_event_name:'PostToolUse',cwd,transcript_path:path.join(tmp,'rollout-x.jsonl'),tool_name:'apply_patch',tool_input:{command:'*** Update File: a.js'}},{},now);
  assert(!fs.existsSync(path.join(dir,'rollout-x.edits')),'nothing is noted in a project that is not connected');
}
try {
  fs.mkdirSync(cwd,{recursive:true}); fs.mkdirSync(dir);
  paths(); edits(); story();
  console.log('Passed changed files, project limits, clean-up, counts in the first notice, catching up, decisions with their commit and saved notes.');
} finally { fs.rmSync(tmp,{recursive:true,force:true,maxRetries:10,retryDelay:200}); }
