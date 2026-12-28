'use strict';
// A pull-based inbox shared by local development sessions. No network,
// provider calls, hook injection or background polling.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {projectKey,privateFolder,agentNames}=require('./memory.cjs');
const day=86400000;

class InputError extends Error {}
function requireInput(test,reason) {
  if (!test) throw new InputError(reason);
}

const roles=Object.keys(agentNames);
// Who a message is for. Only a message to or from a third agent names its reader, so the first two keep their old format.
const usual={codex:'claude',claude:'codex'};
const usualReader="CASE sender WHEN 'codex' THEN 'claude' WHEN 'claude' THEN 'codex' END";
function exchange(dir,cwd,actor,op,value,now=Date.now(),to=usual[actor]) {
  const project=projectKey(cwd);
  requireInput(roles.includes(actor),`Choose ${roles.join(', ')} as your own role.`);
  requireInput(['inbox','queued','post','ack','sent','cancel'].includes(op),'Choose inbox, queued, post, ack, sent or cancel.');
  if (op==='post') requireInput(roles.includes(to) && to!==actor,`Name who this is for: ${roles.filter(r=>r!==actor).join(' or ')}.`);
  const file=path.join(dir,'peer.sqlite');
  const readOnly=['inbox','queued','sent'].includes(op);
  const {DatabaseSync}=require('node:sqlite');
  if (op==='post') {
    requireInput(typeof value==='string' && value.trim() && value.length<=1200 && !value.includes('\0'),
      'Provide a short update on standard input, up to 1,200 characters.');
    privateFolder(dir);
  }
  if (readOnly && !fs.existsSync(file)) return {ok:true,items:[]};
  if (op!=='post' && !readOnly) {
    requireInput(fs.existsSync(file) && typeof value==='string' && /^[a-f0-9-]{36}$/.test(value),'Select a pending message ID.');
  }
  const db=new DatabaseSync(file,{readOnly});
  try {
    db.exec('PRAGMA busy_timeout=1000; PRAGMA trusted_schema=OFF;');
    const named=!!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='readers'").get();
    const reader=named?`coalesce((SELECT role FROM readers WHERE readers.id=updates.id),${usualReader})`:usualReader;
    if (readOnly) {
      // Opening the inbox does not acknowledge messages. Expose one short batch.
      const items=op==='inbox'
        ? db.prepare("SELECT id,sender,created,body FROM updates WHERE project=? AND "+reader+"=? AND status='queued' AND created>? ORDER BY created,rowid LIMIT 8").all(project,actor,now-day)
        // Every pending ID without text, so a full batch cannot hide newer messages.
        : op==='queued'
        ? db.prepare("SELECT id,sender FROM updates WHERE project=? AND "+reader+"=? AND status='queued' AND created>? ORDER BY created,rowid").all(project,actor,now-day)
        : db.prepare("SELECT id,"+reader+" AS reader,created,changed,CASE WHEN status='queued' AND created<=? THEN 'expired' ELSE status END AS status FROM updates WHERE project=? AND sender=? AND created>? ORDER BY created DESC,rowid DESC LIMIT 40").all(now-day,project,actor,now-7*day);
      return {ok:true,items};
    }
    db.exec("PRAGMA secure_delete=ON; BEGIN IMMEDIATE;"+
      "CREATE TABLE IF NOT EXISTS updates (id TEXT PRIMARY KEY,project TEXT NOT NULL,sender TEXT NOT NULL,"+
      "created INTEGER NOT NULL,changed INTEGER NOT NULL,body TEXT,status TEXT NOT NULL) STRICT;"+
      "CREATE INDEX IF NOT EXISTS queue ON updates(project,sender,created);");
    db.prepare('DELETE FROM updates WHERE created<=?').run(now-7*day);
    db.prepare("UPDATE updates SET status='expired',changed=created+?,body=NULL WHERE status='queued' AND created<=?").run(day,now-day);
    if (named) db.exec('DELETE FROM readers WHERE id NOT IN (SELECT id FROM updates)');
    const id=op==='post'?randomUUID():value;
    const status=op==='post'?'queued':op==='ack'?'acknowledged':'cancelled';
    if (op==='post') {
      const queued=db.prepare("SELECT count(*) AS n FROM updates WHERE project=? AND sender=? AND status='queued'").get(project,actor);
      requireInput(queued.n<20,'Outbox full. Check sent before posting again.');
      db.prepare('INSERT INTO updates VALUES(?,?,?,?,?,?,?)').run(id,project,actor,now,now,value.trim(),status);
      if (to!==usual[actor]) {
        db.exec('CREATE TABLE IF NOT EXISTS readers (id TEXT PRIMARY KEY, role TEXT NOT NULL) STRICT');
        db.prepare('INSERT INTO readers VALUES(?,?)').run(id,to);
      }
    } else {
      const result=db.prepare("UPDATE updates SET body=NULL,status=?,changed=? WHERE id=? AND project=? AND "+(op==='ack'?reader:'sender')+"=? AND status='queued'")
        .run(status,now,id,project,actor);
      requireInput(result.changes===1,'No matching pending update for this project and role.');
    }
    db.exec('COMMIT');
    return {ok:true,id,status};
  } finally { db.close(); }
}

module.exports={exchange};
if (require.main===module) {
  const [actor,op,id]=process.argv.slice(2);
  try {
    if (op==='post') requireInput(!process.stdin.isTTY,'Pipe the update on standard input.');
    const value=op==='post'?fs.readFileSync(0,'utf8').trim():id;
    const result=exchange(path.join(os.homedir(),'.agent-office'),process.cwd(),actor,op,value,Date.now(),op==='post'?id:undefined);
    console.log(JSON.stringify(result));
  } catch(error) {
    process.exitCode=1;
    const message=error instanceof InputError?error.message:'Inbox unavailable. Use Node 24, a local project and a writable user profile.';
    console.log(JSON.stringify({ok:false,message}));
  }
}
