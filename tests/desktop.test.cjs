const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const {readStatus}=require('../codex-status.cjs');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'office-presence-'));
const state=new DatabaseSync(path.join(dir,'state_5.sqlite'));
const history=new DatabaseSync(path.join(dir,'thread_history_1.sqlite'));
try {
  state.exec(`CREATE TABLE threads(id,rollout_path,source,agent_nickname,agent_role,name,updated_at_ms,archived);
    INSERT INTO threads VALUES ('one','rollout-one.jsonl','vscode','Rook','tester','Thread title',2000000,0),
    ('two','rollout-two.jsonl','{"subagent":{"other":"guardian"}}',null,null,'Internal',2000000,0),
    ('old','rollout-old.jsonl','vscode',null,null,'Old',500,0);`);
  history.exec(`CREATE TABLE thread_turns(thread_id,turn_id,status,started_at,completed_at,rollout_ordinal);
    INSERT INTO thread_turns VALUES ('one','a','completed',1900,1901,1),('one','b','inProgress',1999,null,2);
    CREATE TABLE thread_items(thread_id,turn_id,item_type,created_at_ms,completed_at_ms,rollout_ordinal);
    INSERT INTO thread_items VALUES ('one','b','fileChange',1999900,null,3);`);
  const rows=readStatus(dir,2000000);
  assert.equal(rows.length,2);
  assert.equal(rows.filter(r=>r.internal).length,1);
  const a=rows.find(r=>!r.internal);
  assert.equal(a.providerName,'Rook');
  assert.equal(a.status,'inProgress');
  assert.equal(a.item,'fileChange');
  assert.equal(a.edits.length,0);
  history.exec('ALTER TABLE thread_items ADD COLUMN item_json TEXT');
  const body=path=>JSON.stringify({changes:[{path,diff:'private patch text'}]});
  history.prepare('UPDATE thread_items SET item_json=?').run(body('src/current.js'));
  const insert=history.prepare("INSERT INTO thread_items VALUES ('one',?,?,1999800,1999800,2,?)");
  insert.run('a','fileChange',body('old.js'));
  insert.run('b','agentMessage',body('private-message'));
  insert.run('b','fileChange',body('src/current.js'));
  const metadata=readStatus(dir,2000000);
  assert.deepEqual(metadata.find(r=>!r.internal).edits,['src/current.js']);
  assert(!JSON.stringify(metadata).includes('private'));
  history.exec("UPDATE thread_turns SET status='completed',completed_at=2000 WHERE turn_id='b'");
  assert.equal(readStatus(dir,2000000).find(r=>!r.internal).status,'completed');
  console.log('Passed desktop activity, identity and internal filtering.');
} finally {
  state.close();history.close();
  for(const name of ['state_5.sqlite','thread_history_1.sqlite']) fs.unlinkSync(path.join(dir,name));
  fs.rmdirSync(dir);
}
