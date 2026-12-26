'use strict';
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');
const {memory,handle}=require('../memory.cjs');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'Crewfloor memory '));
const day=86400000, now=Date.now();
const cwd='C:\\work\\client', other='C:\\other\\client', tree=cwd+'-worktree';
const list={op:'list',cwd};
const note={op:'save',cwd,kind:'Decision',source:'codex',title:'Résumé · 🛠️',body:'<script> & "quotes" \n第二行',days:7};
const dbPath=path.join(dir,'memory.sqlite');
try {
  assert.deepEqual(memory(dir,list).notes,[]);
  assert(!fs.existsSync(dbPath),'Opening a list created storage');
  for(const field of [{cwd:'relative'},{kind:'auto'},{title:' '},{title:'x'.repeat(81)},{source:'unknown'},{body:'x'.repeat(1201)},{days:-1},{days:'7'},{op:'erase'}]){
    assert.equal(handle(dir,{...note,...field}).ok,false);
  }
  assert(!fs.existsSync(dbPath),'Invalid note created storage');
  const {id}=memory(dir,note,now);
  const read={op:'read',cwd,id};
  const first=memory(dir,read,now).note;
  assert.equal(first.body,note.body);
  assert.equal(first.title,note.title);
  assert.equal(first.source,'codex');
  const titles=memory(dir,{...list,cwd:'c:/WORK/client/'},now).notes;
  assert.equal(titles.length,1);
  assert(!('body' in titles[0]));
  assert(!('project' in titles[0]));
  for(const foreign of [other,tree,cwd+'\\nested']) {
    assert.equal(memory(dir,{...list,cwd:foreign}).notes.length,0);
    assert(!handle(dir,{...read,cwd:foreign}).ok);
    assert(!handle(dir,{...note,cwd:foreign,id,revision:1}).ok);
    assert(!handle(dir,{op:'delete',cwd:foreign,id,revision:1}).ok);
  }
  const edit={...note,id,revision:1,source:'claude',days:-1,body:"edited ' ; --"};
  memory(dir,edit,now+day);
  const latest=memory(dir,read,now+day).note;
  assert.equal(latest.source,'claude');
  assert.equal(latest.body,edit.body);
  assert.equal(latest.revision,2);
  assert.equal(latest.expires,now+day*7);
  assert(!handle(dir,edit).ok,'Stale editor overwrote changes');
  assert(!handle(dir,{op:'delete',cwd,id,revision:1}).ok);
  assert.equal(memory(dir,list,now+day*7).notes.length,0);
  assert.throws(()=>memory(dir,read,now+day*7));
  const kept=memory(dir,{...note,days:0},now+day*8);
  assert.equal(memory(dir,list,now+day*365).notes.length,1);
  memory(dir,{op:'delete',cwd,id:kept.id,revision:1},now+day*365);
  assert.equal(memory(dir,list,now+day*365).notes.length,0);
  const db=new DatabaseSync(dbPath);
  assert.equal(db.prepare('SELECT count(*) AS n FROM notes').get().n,0,'Expired row not purged on write');
  db.exec('PRAGMA user_version=999');
  db.close();
  assert.equal(handle(dir,note).ok,false,'Unknown schema accepted');

  if(process.platform==='win32'){
    // Exercise independent Node processes under a disposable profile.
    const project=path.join(dir,'project');
    const storage=path.join(dir,'.agent-office');
    fs.mkdirSync(project);fs.mkdirSync(storage);
    const script=require.resolve('../memory.cjs');
    function cli(...args){
      const p=spawnSync(process.execPath,['--no-warnings',script,...args],{
        cwd:project,encoding:'utf8',env:{...process.env,USERPROFILE:dir,HOME:dir}
      });
      return JSON.parse(p.stdout);
    }
    const saved=memory(storage,{...note,cwd:project});
    const rows=cli('list').notes;
    assert.equal(rows.length,1);
    assert.equal(rows[0].id,saved.id);
    assert(!('body' in rows[0]));
    assert.equal(cli('read',saved.id).note.body,note.body);
    assert(!cli('save').ok);
    assert(!cli('delete',saved.id).ok);
    assert.equal(cli('list').notes.length,1);
  }
  console.log('Passed memory scoping, persistence, CLI, Unicode, validation, expiry, version conflicts and deletion.');
} finally {
  fs.rmSync(dir,{recursive:true,force:true});
}
