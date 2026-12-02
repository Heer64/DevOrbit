// One command: browser installation -> cross-engine Playwright -> Selenium -> Cypress.
// Selenium/Cypress use a throw-away E2E backend, never the deployed Vercel app.
import { spawn } from 'node:child_process';
import { mkdirSync, createWriteStream, writeFileSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const e2e = resolve(here, '..');
const frontend = resolve(here, '../../frontend');
const evidence = join(here, 'evidence');
mkdirSync(evidence,{recursive:true});
const isWin = process.platform === 'win32';
const serverProcs = [];
const results = [];
// Use GUI_SELENIUM_ONLY=1 to re-run only Selenium after fixing a selector.
const seleniumOnly = process.env.GUI_SELENIUM_ONLY === '1';
const spawnOptions = (cwd, env = {}) => ({cwd, env:{...process.env,...env},shell:isWin, windowsHide: true});
const launch = (command, args, cwd, env = {}) => spawn(command,args,{...spawnOptions(cwd,env),stdio:['ignore','pipe','pipe']});
function streamToConsole(child, logfile) {
  const output = createWriteStream(join(evidence, logfile));
  for (const name of ['stdout','stderr']) child[name]?.on('data', chunk => {
    process.stdout.write(chunk); output.write(chunk);
  });
  child.once('close',()=>output.end());
}
async function run(label, cmd, args, cwd, env={}) {
  console.log(`\n========== ${label} ==========`);
  const p = launch(cmd,args,cwd,env);
  streamToConsole(p,`${label.replace(/[^a-z0-9-]/gi,'_')}.log`);
  const code = await new Promise((done,reject)=>{p.on('error',reject);p.on('close',code=>done(code ?? 1));});
  results.push({stage:label, status:code===0?'PASS':'FAIL',exitCode:code});
  console.log(`[GUI ${label}] ${code===0?'PASS':'FAIL'} (exit ${code})`);
  return code===0;
}
async function until(url, maxMs=120000) {
  const started=Date.now();
  while(Date.now()-started < maxMs) {
    try { const r=await fetch(url,{signal:AbortSignal.timeout(2500)}); if(r.ok)return; } catch {}
    await new Promise(r=>setTimeout(r,650));
  }
  throw new Error(`Service was not ready: ${url}`);
}
function server(label,cmd,args,cwd,env={}) {
  const p=launch(cmd,args,cwd,env);
  serverProcs.push(p);
  streamToConsole(p,`server-${label}.log`);
  return p;
}
async function endServers() {
  for(const p of serverProcs.reverse()) {
    if(p.exitCode!==null || !p.pid) continue;
    if(isWin) {
      await new Promise(resolve=>{
        const killer=spawn('taskkill',['/PID',String(p.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
        killer.on('error',resolve);killer.on('close',resolve);
      });
    } else p.kill('SIGTERM');
  }
}
let finished=false;
process.on('SIGINT',()=>{if(!finished){finished=true;void endServers().then(()=>process.exit(130));}});
process.on('SIGTERM',()=>{if(!finished){finished=true;void endServers().then(()=>process.exit(143));}});
try {
  if (!seleniumOnly) {
    await run('playwright-browser-install','npx',['playwright','install','chromium','firefox','webkit'],e2e);
    await run('playwright-crossbrowser','npx',['playwright','test','-c','playwright.s356.multibrowser.config.js'],e2e);
  }
  // Standalone production build and server for the two independent GUI frameworks.
  console.log('\n========== Isolated GUI server ==========' );
  server('backend','node',['start-backend.js'],e2e,{PORT:'5000',CLIENT_ORIGIN:'http://localhost:5173'});
  await until('http://localhost:5000/api/health');
  if(!(await run('frontend-build','npm',['run','build'],frontend,{VITE_API_URL:'http://localhost:5000/api'}))) {
    throw new Error('Frontend build failed; browser suites skipped');
  }
  server('frontend','npm',['run','preview','--','--port','5173','--strictPort'],frontend,{VITE_API_URL:'http://localhost:5000/api'});
  await until('http://localhost:5173');
  await run('selenium-chrome','npm',['run','selenium:chrome'],here);
  if (!seleniumOnly) await run('cypress-chrome','npm',['run','cypress:chrome'],here);
} catch(e) {
  console.error('[GUI setup error]',e.message);
  results.push({stage:'setup',status:'FAIL',detail:e.message});
} finally {
  finished=true;
  await endServers();
  console.log('\n========== RESULTS ==========' );
  for(const r of results) console.log(`${r.status.padEnd(5)} ${r.stage}${r.detail?': '+r.detail:''}`);
  writeFileSync(join(evidence,'summary.json'),JSON.stringify({at:new Date().toISOString(),results},null,2));
}
if(results.some(x=>x.status==='FAIL'))process.exitCode=1;
