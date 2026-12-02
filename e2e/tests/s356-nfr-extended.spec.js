// DevOrbit / IT314: Sprint 3,5,6 NFR evidence checks.
// Only the isolated Playwright E2E API + disposable in-memory MongoDB.
// Not a replacement for full 100-virtual-user k6 load, OWASP scan or axe-core WCAG scan.
import { test, expect, request as requestFactory } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const apiBase = `http://localhost:${process.env.E2E_API_PORT || 5000}`;
const stamp = `${Date.now().toString(36)}-${process.pid}`;
const output = path.resolve(process.cwd(), 'nfr-s356', 'evidence');
let api, owner, reader, outsider, project, post;
const observations = [];

async function call(method, pathText, actor, data) {
  return api[method](`/api${pathText}`, {
    ...(actor && { headers: { Authorization: `Bearer ${actor.accessToken}` } }),
    ...(data !== undefined && { data }),
  });
}
async function status(method, target, actor, data, expected) {
  const response = await call(method, target, actor, data);
  expect(response.status(), `${method} ${target}: ${response.status()} ${await response.text()}`).toBe(expected);
  return response;
}
async function signup(name) {
  const body = {
    name: `NFR ${name} ${stamp}`,
    email: `nfr-${name.toLowerCase()}-${stamp}@example.com`,
    password: 'correct horse battery',
  };
  const res = await status('post','/auth/signup', null, body,201);
  return {...await res.json(),...body};
}
const record = (testId, result) => {
  observations.push({id:testId,...result});
  console.log(`[NFR-S356] ${testId} ${JSON.stringify(result)}`);
};

test.describe.configure({mode:'serial'});

test.beforeAll(async () => {
  fs.mkdirSync(output,{recursive:true});
  api = await requestFactory.newContext({baseURL:apiBase, timeout:20000});
  owner = await signup('Owner');
  reader = await signup('Reader');
  outsider = await signup('Outsider');
  const res = await status('post','/projects',owner,
    { name:`NFR project ${stamp}`,visibility:'Public',domain:'Education' },201);
  project=(await res.json()).project;
  const p = await status('post','/posts',owner,{text:`NFR public post ${stamp}`},201);
  post=(await p.json()).post;
});

test.afterAll(async () => {
  fs.mkdirSync(output,{recursive:true});
  fs.writeFileSync(path.join(output,'observations.json'),JSON.stringify(observations,null,2));
  await api?.dispose();
});

test('[NFR-19 S3] unlogged users cannot read project decisions',async()=>{
  await status('get',`/projects/${project._id}/decisions`,null,undefined,401);
});

test('[NFR-19 S3] outsider cannot see private project decision records',async()=>{
  await status('get',`/projects/${project._id}/decisions`,outsider,undefined,403);
});

test('[NFR-19 S3] anonymous users cannot see notification inbox',async()=>{
  await status('get','/notifications',null,undefined,401);
});

test('[NFR-21 S3] oversized decision title returns a clear 400',async()=>{
  const r=await status('post',`/projects/${project._id}/decisions`,owner,
    {title:'a'.repeat(121),description:'test',participants:[owner.user.id],date:'2026-11-30'},400);
  expect((await r.json()).message).toBeTruthy();
});

test('[NFR-19 S6] anonymous direct-message inbox denied',async()=>{
  await status('get','/direct-messages',null,undefined,401);
});

test('[NFR-19 S6] regular user cannot read moderation reports',async()=>{
  await status('get','/moderation/reports',outsider,undefined,403);
});

test('[NFR-19 S6] regular user cannot access platform admin user list',async()=>{
  await status('get','/admin/users',outsider,undefined,403);
});

test('[NFR-21 S6] report reason must match fixed allowed list',async()=>{
  await status('post',`/posts/${post._id}/report`,outsider,{reason:'SPAM'},400);
});

test('[NFR-13 S5] same person cannot add two upvotes',async()=>{
  const vote=`/posts/${post._id}/vote`;
  await status('put',vote,reader,{value:1},200);
  await status('put',vote,reader,{value:1},200);
  const response=await status('get',`/posts/${post._id}`,reader,undefined,200);
  const item=(await response.json()).post;
  expect(item.score).toBe(1);
  record('NFR-13',{scoreAfterDuplicateUpvote:item.score});
});

test('[NFR-14 S5] concurrent duplicate votes are counted once',async()=>{
  const url=`/posts/${post._id}/vote`;
  const results=await Promise.all(Array.from({length:8},()=>call('put',url,reader,{value:1})));
  expect(results.map(r=>r.status())).toEqual(Array(8).fill(200));
  const result=await status('get',`/posts/${post._id}`,reader,undefined,200);
  const item=(await result.json()).post;
  expect(item.score).toBe(1);
  record('NFR-14',{simultaneousDuplicateVotes:8,scoreAfterConcurrentRequests:item.score});
});

test('[NFR-13 S5] changing and retracting a vote maintains correct score',async()=>{
  const vote=`/posts/${post._id}/vote`;
  await status('put',vote,reader,{value:-1},200);
  let v=(await (await status('get',`/posts/${post._id}`,reader,undefined,200)).json()).post;
  expect(v.score).toBe(-1);
  await status('delete',vote,reader,undefined,200);
  v=(await (await status('get',`/posts/${post._id}`,reader,undefined,200)).json()).post;
  expect(v.score).toBe(0);
});

test('[NFR-15 S5] trending feed exposes rank timestamp within five minutes',async()=>{
  const data=await (await status('get','/posts/trending',reader,undefined,200)).json();
  expect(data.rankedAt).toBeTruthy();
  const age=Math.max(0,(Date.now()-new Date(data.rankedAt).getTime())/1000);
  expect(Number.isFinite(age)).toBe(true);
  expect(age).toBeLessThanOrEqual(310); // 10s clock/network tolerance over 300s requirement
  record('NFR-15',{rankedAt:data.rankedAt,rankAgeSeconds:Math.round(age)});
});

test('[NFR-26 S5] published posts have a meaningful success message',async()=>{
  const response=await status('post','/posts',reader,{text:`Confirmation ${stamp}`},201);
  expect((await response.json()).message).toMatch(/published/i);
});

test('[PERFORMANCE] public API at 1, 20, and 100 concurrent GET requests (not 100 unique users)',async()=>{
  for(const count of [1,20,100]) {
    const t0=Date.now();
    const results=await Promise.all(Array.from({length:count},async()=>{
      const start=Date.now();
      const r=await call('get','/public/projects',null,undefined);
      return {status:r.status(),ms:Date.now()-start};
    }));
    const sorted=results.map(x=>x.ms).sort((a,b)=>a-b);
    const p95=sorted[Math.min(sorted.length-1,Math.ceil(.95*sorted.length)-1)];
    const errors=results.filter(x=>x.status!==200).length;
    record('API-CONCURRENCY',{requests:count,errors,p95Ms:p95,wallClockMs:Date.now()-t0});
    expect(errors).toBe(0);
  }
});

test('[NFR-7 S5] record 375px/390px Discover horizontal overflow with screenshots',async({page})=>{
  for(const width of [375,390]) {
    await page.setViewportSize({width,height:820});
    await page.goto('/discover');
    await expect(page.getByRole('link',{name:'Log in'})).toBeVisible();
    const scrollWidth=await page.evaluate(()=>document.documentElement.scrollWidth);
    record('NFR-7',{viewportWidth:width,scrollWidth,horizontalOverflowPx:Math.max(0,scrollWidth-width)});
    await page.screenshot({path:path.join(output,`discover-${width}px.png`),fullPage:true});
  }
});

test('[NFR-7 S6] forgot password mobile and desktop screenshots',async({page})=>{
  for(const width of [375,1440]) {
    await page.setViewportSize({width,height:900});
    await page.goto('/forgot-password');
    await expect(page.getByLabel('Email address')).toBeVisible();
    await page.screenshot({path:path.join(output,`forgot-password-${width}px.png`),fullPage:true});
  }
});

// Important limits: NFR-2 requires 100 different, realistic virtual users (e.g. k6);
// 100 simultaneous GETs above only measure API concurrency. No claim of NFR-2 PASS.
// NFR-4 TLS/security headers must be inspected on deployed domain separately.
// NFR-10 provider speed requires a configured real or simulated LLM.
// NFR-17 cold-start behaviour requires controlled 3+ second stalled requests.
// Accessibility observations here do not substitute for axe-core WCAG 2.1 A/AA scan.
