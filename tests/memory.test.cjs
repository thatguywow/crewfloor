'use strict';
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');
const {memory,handle,projectKey,within}=require('../memory.cjs');
const dir=fs.mkdtempSync(path.join(process.platform==='win32'?os.tmpdir():fs.realpathSync(os.tmpdir()),'Crewfloor memory '));
const day=86400000, now=Date.now();
// The same checks run on Windows, Mac and Linux with folders of that system.
const windows=process.platform==='win32', place=name=>windows?'C:\\'+name.replaceAll('/','\\'):'/'+name;
// Windows reaches one folder with other case and slashes. Elsewhere only extra slashes are the same folder.
const variant=name=>windows?'c:/'+name.replace(/^\w+/,w=>w.toUpperCase())+'/':'//'+name+'/';
const cwd=place('work/client'), other=place('other/client'), tree=cwd+'-worktree';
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
  const titles=memory(dir,{...list,cwd:variant('work/client')},now).notes;
  assert.equal(titles.length,1);
  assert(!('body' in titles[0]));
  assert(!('project' in titles[0]));
  for(const foreign of [other,tree,path.join(cwd,'nested')]) {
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

  {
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
  // Each system's rules, checked on every system.
  const key=(p,os)=>projectKey(p,os);
  assert.equal(key('C:\\Work\\App\\','win32'),key('c:/work/x/../app','win32'));
  const posix=process.platform==='linux'?'darwin':'linux'; // Never the current system, so no real folder is looked up.
  assert.equal(key('//work/./app//',posix),'/work/app');
  assert.notEqual(key('/work/App',posix),key('/work/app',posix));
  assert.equal(key('/work/a\\b',posix),'/work/a\\b','a backslash is part of a name there');
  for (const [bad,os] of [['/work/app','win32'],['C:','win32'],['\\\\server\\share','win32'],['C:\\work',posix],['/',posix],['//',posix],['work/app',posix],['~/app',posix],['/a\0b',posix]]) assert.throws(()=>key(bad,os),/local project folder/);
  assert(within('/a/b','/a',posix) && within('/a','/a',posix) && !within('/ab','/a',posix) && within('c:\\a\\b','c:\\a','win32') && !within('c:\\ab','c:\\a','win32'));
  // The first note on a new computer, before anything else created the folder.
  assert(memory(path.join(dir,'new','folder'),note,now).id);
  if (!windows) {
    // One folder, reached directly and through a link. Nobody else on this computer can read the storage.
    const real=path.join(dir,'real'), link=path.join(dir,'link'), store=path.join(dir,'private');
    fs.mkdirSync(real); fs.symlinkSync(real,link);
    assert.equal(projectKey(link),projectKey(real));
    memory(store,{...note,cwd:real});
    assert.equal(fs.statSync(store).mode&0o777,0o700);
  }
  console.log('Passed memory scoping, persistence, CLI, Unicode, validation, expiry, version conflicts and deletion.');
} finally {
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:200});
}
