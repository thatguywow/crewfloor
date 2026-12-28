'use strict';
// The plugin folder must work alone, so it carries copies of the connection files. Run this after changing one of them.
// With --check it changes nothing and reports copies that differ.
const fs=require('node:fs');
const path=require('node:path');
const files=['memory.cjs','peer.cjs','bridge.cjs','bridge-connect.cjs','bridge-context.cjs','bridge-turn.cjs','bridge-wake.cjs','bridge-mcp.cjs','bridge-opencode.mjs'];
const target=path.join(__dirname,'plugin','server');
const read=file=>{ try { return fs.readFileSync(file,'utf8').replaceAll('\r\n','\n'); } catch { return null; } };
const stale=files.filter(name=>read(path.join(__dirname,name))!==read(path.join(target,name)));
if (!process.argv.includes('--check')) {
  fs.mkdirSync(target,{recursive:true});
  for (const name of stale) fs.copyFileSync(path.join(__dirname,name),path.join(target,name));
  console.log(stale.length?'Updated '+stale.join(', ')+'.':'The plugin is up to date.');
} else if (stale.length) { console.error('Run node build-plugin.cjs. These copies differ: '+stale.join(', ')); process.exitCode=1; }
