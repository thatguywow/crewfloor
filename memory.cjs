'use strict';
// Private to Crewfloor. Never open a provider's own SQLite files here.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

// Every agent that can take part in a connected project, with the name people know it by.
const agentNames={codex:'Codex',claude:'Claude Code',opencode:'OpenCode'};

class MemoryInputError extends Error {}
function check(ok, message) {
  if (!ok) throw new MemoryInputError(message);
}
// One stable name per folder. Windows ignores case. On Mac and Linux a folder can be reached through links,
// so the real path counts, and on a Mac that also settles case.
function projectKey(cwd,platform=process.platform) {
  const local=platform==='win32'?/^[a-z]:[\\/].+/i:/^\/+[^/]/;
  check(typeof cwd==='string' && local.test(cwd) && !cwd.includes('\0'), 'Choose a local project folder.');
  if (platform==='win32') return path.win32.normalize(cwd).replace(/\\+$/,'').toLowerCase();
  if (platform===process.platform) try { cwd=fs.realpathSync.native(cwd); } catch {}
  const key=path.posix.normalize(cwd).replace(/^\/+/,'/').replace(/\/+$/,'');
  check(key,'Choose a local project folder.');
  return key;
}
const within=(key,parent,platform=process.platform)=>key===parent || key.startsWith(parent+(platform==='win32'?'\\':'/'));
// Other accounts on a shared Mac or Linux computer must not read notes and messages.
const privateFolder=dir=>fs.mkdirSync(dir,{recursive:true,mode:0o700});
function text(value, limit, field) {
  check(typeof value==='string' && value.trim() && value.length<=limit && !value.includes('\0'),
    'Check the '+field+' (1–'+limit+' characters).');
  return value.trim();
}
function validate(q) {
  check(['list','save','delete','read'].includes(q.op), 'Unknown memory action.');
  if (q.op==='save') {
    check(['Checkpoint','Decision','Verification','Blocker','Note'].includes(q.kind), 'Choose a note type.');
    check(['user','codex','claude'].includes(q.source), 'Choose a source.');
    check((q.id!=null && q.days===-1) || [0,7,30,90].includes(q.days), 'Choose a retention period.');
    q.title=text(q.title,80,'title');
    check(!/[\r\n]/.test(q.title), 'Keep the title on one line.');
    q.body=text(q.body,1200,'note');
  }
  if (q.op==='delete' || q.op==='read' || (q.op==='save' && q.id!=null)) {
    check(typeof q.id==='string' && /^[0-9a-f-]{36}$/.test(q.id),'Select a saved note.');
    if (q.op!=='read') check(Number.isSafeInteger(q.revision) && q.revision>0,'Reload before editing.');
  }
}
function memory(dir, request, now=Date.now()) {
  const q={...request};
  const key=projectKey(q.cwd);
  validate(q);
  const {DatabaseSync}=require('node:sqlite');
  const file=path.join(dir,'memory.sqlite');
  const writing=q.op==='save' || q.op==='delete';
  if (!fs.existsSync(file)) {
    if (q.op==='list') return {ok:true,notes:[]};
    check(q.op==='save' && q.id==null,'Note unavailable. Refresh the project.');
  }
  if (writing) privateFolder(dir);
  const db=new DatabaseSync(file,{readOnly:!writing});
  try {
    db.exec('PRAGMA busy_timeout=500; PRAGMA trusted_schema=OFF;');
    if (writing) db.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE;');
    const version=db.prepare('PRAGMA user_version').get().user_version;
    if (version===0 && writing) {
      db.exec('CREATE TABLE notes ('+
        'id TEXT PRIMARY KEY, project TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL,'+
        'title TEXT NOT NULL, body TEXT NOT NULL, updated INTEGER NOT NULL, expires INTEGER, revision INTEGER NOT NULL) STRICT;'+
        'CREATE INDEX by_project ON notes(project, updated DESC); PRAGMA user_version=1;');
    } else check(version===1,'Unknown memory format. Use a compatible Crewfloor version.');
    if (writing) {
      db.prepare('DELETE FROM notes WHERE project=? AND expires<=?').run(key,now);
      let result;
      if (q.op==='delete') {
        result=db.prepare('DELETE FROM notes WHERE project=? AND id=? AND revision=?').run(key,q.id,q.revision);
      } else {
        const expiry=q.days===-1
          ? db.prepare('SELECT expires FROM notes WHERE project=? AND id=?').get(key,q.id)?.expires ?? null
          : q.days ? now+q.days*86400000 : null;
        const fields=[q.kind,q.source,q.title,q.body,now,expiry];
        if (q.id==null) {
          check(db.prepare('SELECT count(*) AS n FROM notes WHERE project=?').get(key).n<60,
            'Project memory full. Delete an old note before adding another.');
          q.id=randomUUID();
          result=db.prepare('INSERT INTO notes(kind,source,title,body,updated,expires,project,id,revision) VALUES(?,?,?,?,?,?,?,?,1)')
            .run(...fields,key,q.id);
        } else {
          result=db.prepare('UPDATE notes SET kind=?,source=?,title=?,body=?,updated=?,expires=?,revision=revision+1 WHERE project=? AND id=? AND revision=?')
            .run(...fields,key,q.id,q.revision);
        }
      }
      check(result.changes===1,'Note changed, expired or was deleted. Refresh before editing.');
      db.exec('COMMIT');
      return {ok:true,id:q.id};
    }
    const columns='id,kind,source,title,updated,expires,revision';
    const where=' FROM notes WHERE project=? AND (expires IS NULL OR expires>?)';
    if (q.op==='read') {
      const note=db.prepare('SELECT '+columns+',body'+where+' AND id=?').get(key,now,q.id);
      check(note,'Note unavailable in this project.');
      return {ok:true,note};
    }
    const notes=db.prepare('SELECT '+columns+where+' ORDER BY updated DESC,id LIMIT 60').all(key,now);
    return {ok:true,notes};
  } finally {
    // Closing also rolls back a failed write, including any schema change.
    db.close();
  }
}

function handle(dir, request) {
  try { return memory(dir,request); }
  catch (error) {
    const message=error instanceof MemoryInputError ? error.message :
      error.code==='ERR_UNKNOWN_BUILTIN_MODULE' ? 'Project memory requires Node 24 with SQLite support.' :
      'Local memory unavailable. Check storage and retry.';
    return {ok:false,message};
  }
}
module.exports={agentNames,memory,handle,projectKey,within,privateFolder};

if (require.main===module) {
  const [op,id]=process.argv.slice(2);
  let result;
  if (op==='--office') {
    try {
      const {dir,request}=JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF+/,''));
      result=handle(dir,request);
    } catch { result={ok:false,message:'Could not read the memory request.'}; }
  } else if (op==='list' || op==='read') {
    result=handle(path.join(os.homedir(),'.agent-office'),{op,id,cwd:process.cwd()});
    if (!result.ok) process.exitCode=1;
  } else {
    result={ok:false,message:'Run memory.cjs list or memory.cjs read <note-id> from the project folder.'};
    process.exitCode=1;
  }
  process.stdout.write(JSON.stringify(result));
}
