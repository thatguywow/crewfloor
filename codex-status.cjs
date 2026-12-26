// Read-only desktop adapter. Project file paths from fileChange items inside
// SQLite. Never return raw items, patches, errors, prompts or message bodies.
'use strict';
const {DatabaseSync}=require('node:sqlite');
const path=require('node:path');
function open(home,file) {
  const db=new DatabaseSync(path.join(home,file),{readOnly:true});
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=100');
  return db;
}
function readStatus(home,now=Date.now()) {
  const state=open(home,'state_5.sqlite');
  let history;
  try {
    history=open(home,'thread_history_1.sqlite');
    const recent=state.prepare(
      'SELECT id,rollout_path,source,agent_nickname,agent_role,name,updated_at_ms FROM threads '+
      'WHERE archived=0 AND updated_at_ms>=? ORDER BY updated_at_ms DESC LIMIT 200'
    ).all(now-1800000);
    const turn=history.prepare('SELECT turn_id,status,started_at,completed_at FROM thread_turns WHERE thread_id=? ORDER BY rollout_ordinal DESC LIMIT 1');
    const item=history.prepare('SELECT item_type,created_at_ms,completed_at_ms FROM thread_items WHERE thread_id=? AND turn_id=? ORDER BY rollout_ordinal DESC LIMIT 1');
    let paths;
    try {
      // Older versions lack this column. Keep status available in either case.
      paths=history.prepare(`SELECT DISTINCT json_extract(c.value,'$.path') AS file
        FROM (SELECT item_json FROM thread_items
          WHERE thread_id=? AND turn_id=? AND item_type='fileChange'
          ORDER BY rollout_ordinal DESC LIMIT 32) AS edits
        JOIN json_each(edits.item_json,'$.changes') AS c
        WHERE c.type='object' AND json_type(c.value,'$.path')='text'
          AND length(json_extract(c.value,'$.path')) BETWEEN 1 AND 1024
        LIMIT 32`);
    } catch {}
    const rows=[];
    for(const thread of recent) {
      const file=path.basename(thread.rollout_path||'');
      if(!file.endsWith(thread.id+'.jsonl')||!/^rollout-[\w.-]+\.jsonl$/.test(file)) continue;
      let source;
      try { source=JSON.parse(thread.source); } catch {}
      if(source?.subagent?.other==='guardian') {rows.push({file,internal:true});continue;}
      const t=turn.get(thread.id);
      const event=t && item.get(thread.id,t.turn_id);
      const at=Math.max((t?.completed_at||t?.started_at||0)*1000,event?.created_at_ms||0,event?.completed_at_ms||0);
      if(!at||at<now-1800000) continue;
      let edits=[];
      try { if(paths) edits=paths.all(thread.id,t.turn_id).map(r=>r.file); } catch {}
      rows.push({file,edits,id:thread.id,at,started:t.started_at*1000,status:t.status,
        item:event?.item_type,finishedItem:!!event?.completed_at_ms,
        providerName:(thread.agent_nickname||thread.name||'').slice(0,128),
        role:(thread.agent_role||'').slice(0,50)});
    }
    return rows;
  } finally {history?.close();state.close();}
}
if(require.main===module) {
  try {
    const rows=readStatus(process.argv[2]);
    // Windows PowerShell may decode native stdout using an OEM code page.
    console.log(JSON.stringify({rows}).replace(/[^\x00-\x7F]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')));
  } catch {process.exitCode=1;}
}
module.exports={readStatus};
