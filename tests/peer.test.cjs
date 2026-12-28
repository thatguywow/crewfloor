'use strict';
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');
const {exchange}=require('../peer.cjs');

const tmp=fs.mkdtempSync(path.join(process.platform==='win32'?os.tmpdir():fs.realpathSync(os.tmpdir()),'Crewfloor inbox '));
try {
  // The same checks run on Windows, Mac and Linux with folders of that system.
  const windows=process.platform==='win32', place=name=>windows?'C:\\'+name.replaceAll('/','\\'):'/'+name;
  // Windows reaches one folder with other case and slashes. Elsewhere only extra slashes are the same folder.
  const variant=name=>windows?'c:/'+name.replace(/^\w+/,w=>w.toUpperCase())+'/':'//'+name+'/';
  const folder=place('work/atlas'), other=place('elsewhere/atlas');
  const ask=(who,op,value,where=folder,now=100)=>exchange(tmp,where,who,op,value,now);
  const read=(who,where,now)=>ask(who,'inbox',null,where,now).items;
  assert.deepEqual(read('codex'),[]);
  assert.equal(fs.readdirSync(tmp).length,0);
  assert.throws(()=>ask('unknown','inbox'));
  assert.throws(()=>ask('claude','post',' '));
  assert.throws(()=>ask('codex','post','x'.repeat(1201)));
  const text='Fixture: check G10 🛠️ — Ω';
  const first=ask('codex','post',text);
  const second=ask('codex','post',text);
  assert.notEqual(first.id,second.id);
  assert.deepEqual(read('codex'),[]);
  assert.deepEqual(read('claude',other),[]);
  assert.deepEqual(read('claude',folder+'-worktree'),[]);
  assert.equal(read('claude',variant('work/atlas'))[0].body,text);
  assert.equal(read('claude')[0].id,first.id);
  assert.equal(ask('codex','sent').items[0].status,'queued');
  assert.throws(()=>ask('codex','ack',first.id));
  assert.throws(()=>ask('claude','ack',first.id,other));
  assert.throws(()=>ask('claude','cancel',first.id));
  ask('claude','ack',first.id);
  assert.throws(()=>ask('claude','ack',first.id));
  assert.equal(read('claude')[0].id,second.id);
  ask('codex','cancel',second.id);
  assert.equal(read('claude').length,0);
  assert.deepEqual(ask('codex','sent').items.map(i=>i.status),['cancelled','acknowledged']);
  const db=new DatabaseSync(path.join(tmp,'peer.sqlite'),{readOnly:true});
  assert.equal(db.prepare('SELECT count(*) AS n FROM updates WHERE body IS NOT NULL').get().n,0);
  db.close();
  const reply=ask('claude','post','fixture response');
  assert.equal(read('codex')[0].id,reply.id);
  const later=86400100;
  assert.equal(read('codex',folder,later).length,0);
  assert.equal(ask('claude','sent',null,folder,later).items[0].status,'expired');
  assert.throws(()=>ask('codex','ack',reply.id,folder,later));
  {
    // Two independent processes sharing one synthetic profile.
    const options={encoding:'utf8',cwd:tmp,env:{...process.env,USERPROFILE:tmp,HOME:tmp}};
    const home=spawnSync(process.execPath,['-p','require("os").homedir()'],options);
    assert.equal(home.stdout.trim(),tmp);
    function run(args,input) {
      const p=spawnSync(process.execPath,['--no-warnings',require.resolve('../peer.cjs'),...args],{...options,input});
      assert.equal(p.status,0,p.stdout);
      return JSON.parse(p.stdout);
    }
    const queued=run(['claude','post'],text);
    const received=run(['codex','inbox']).items[0];
    assert.equal(received.id,queued.id);
    assert.equal(received.body,text);
    run(['codex','ack',queued.id]);
    assert.equal(run(['claude','sent']).items[0].status,'acknowledged');
  }
  console.log('Passed peer inbox isolation, separate CLI processes, Unicode, expiry, cancellation and explicit acknowledgement.');
} finally { fs.rmSync(tmp,{recursive:true,force:true,maxRetries:10,retryDelay:200}); }
