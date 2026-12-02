// DevOrbit IT314 — Sprint 3/5/6 requirement-based black-box & acceptance checks.
// Runs ONLY against Playwright's throw-away local E2E database. Never the live site.
// Expected outcomes are based on User Stories v2, not on implementation details.
import { test, expect, request as playwrightRequest } from '@playwright/test';

const API = `http://localhost:${process.env.E2E_API_PORT || 5000}`;
const unique = `${Date.now().toString(36)}-${process.pid}`;
let api, owner, viewer, outsider, reporter, project, privateProject, decision, post;

async function call(method, path, account = null, data = undefined) {
  const options = {
    ...(account ? { headers: { Authorization: `Bearer ${account.accessToken}` } } : {}),
    ...(data !== undefined ? { data } : {}),
  };
  return api[method.toLowerCase()](`/api${path}`, options);
}
async function checked(method, path, actor, data, status) {
  const r = await call(method, path, actor, data);
  expect(r.status(), `${method} ${path} yielded ${r.status()}: ${await r.text()}`).toBe(status);
  return r.json();
}
async function newUser(label) {
  const payload = {
    name: `BB ${label} ${unique}`,
    email: `bb-${label.toLowerCase()}-${unique}@example.com`,
    password: 'correct horse battery',
  };
  const body = await checked('post', '/auth/signup', null, payload, 201);
  expect(body.user?.id).toBeTruthy();
  expect(body.accessToken).toBeTruthy();
  return { ...body, ...payload };
}
const decisionInput = (overrides = {}) => ({
  title: 'Choose MongoDB', description: 'Flexible fields for tasks',
  participants: [owner.user.id], date: '2026-10-20', ...overrides,
});

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  api = await playwrightRequest.newContext({ baseURL: API, timeout: 15000 });
  owner = await newUser('Owner');
  viewer = await newUser('Viewer');
  outsider = await newUser('Outsider');
  reporter = await newUser('Reporter');

  const created = await checked('post', '/projects', owner, {
    name: `Public Testing ${unique}`, visibility: 'Public',
    domain: 'Education', description: 'Black-box automated test project',
  }, 201);
  project = created.project;
  const priv = await checked('post', '/projects', owner, {
    name: `Private Testing ${unique}`, visibility: 'Private', domain: 'Research',
  }, 201);
  privateProject = priv.project;
  await checked('post', `/projects/${project._id}/members`, owner, {
    identifier: viewer.email, role: 'Viewer',
  }, 201);
});

test.afterAll(async () => {
  await api?.dispose();
});

// ------------ Sprint 3: US-10/11, US-35/36, FR-13/31/34 ------------
test('[S3 BB-01 ECP] Anonymous cannot view decisions (401)', async () => {
  await checked('get', `/projects/${project._id}/decisions`, null, undefined, 401);
});
test('[S3 BB-02 ECP] Viewer may read decisions (200)', async () => {
  const data = await checked('get', `/projects/${project._id}/decisions`, viewer, undefined, 200);
  expect(Array.isArray(data.decisions)).toBe(true);
});
test('[S3 BB-03 ECP] Viewer cannot record decisions (403)', async () => {
  await checked('post', `/projects/${project._id}/decisions`, viewer, decisionInput(), 403);
});
test('[S3 BB-04 ECP] Non-member cannot read decisions (403)', async () => {
  await checked('get', `/projects/${project._id}/decisions`, outsider, undefined, 403);
});
test('[S3 BB-05 ECP] Missing decision title rejected (400)', async () => {
  await checked('post', `/projects/${project._id}/decisions`, owner, decisionInput({title:'   '}), 400);
});
test('[S3 BB-06 BVA] Decision title 120 chars accepted (201)', async () => {
  const data = await checked('post', `/projects/${project._id}/decisions`, owner,
    decisionInput({ title: 'a'.repeat(120) }), 201);
  expect(data.decision.title).toHaveLength(120);
  decision = data.decision;
});
test('[S3 BB-07 BVA] Decision title 121 chars rejected (400)', async () => {
  await checked('post', `/projects/${project._id}/decisions`, owner,
    decisionInput({ title: 'a'.repeat(121) }), 400);
});
test('[S3 BB-08 BVA] Decision description 2000 chars accepted (201)', async () => {
  const data = await checked('post', `/projects/${project._id}/decisions`, owner,
    decisionInput({ description: 'd'.repeat(2000) }), 201);
  expect(data.decision.description).toHaveLength(2000);
});
test('[S3 BB-09 BVA] Decision description 2001 chars rejected (400)', async () => {
  await checked('post', `/projects/${project._id}/decisions`, owner,
    decisionInput({ description: 'd'.repeat(2001) }), 400);
});
test('[S3 BB-10 ECP] Invalid decision date rejected (400)', async () => {
  await checked('post', `/projects/${project._id}/decisions`, owner,
    decisionInput({ date: '2026-02-30' }), 400);
});
test('[S3 BB-11 Acceptance] Owner edits decision and Viewer sees update', async () => {
  const changed = await checked('patch', `/projects/${project._id}/decisions/${decision._id}`,
    owner, { title: 'Choose PostgreSQL' }, 200);
  expect(changed.decision.title).toBe('Choose PostgreSQL');
  const visible = await checked('get', `/projects/${project._id}/decisions/${decision._id}`,
    viewer, undefined, 200);
  expect(visible.decision.title).toBe('Choose PostgreSQL');
});
test('[S3 BB-12 ECP] Invitation without identifier rejected (400)', async () => {
  await checked('post', `/projects/${project._id}/invitations`, owner,
    { identifier: ' ', role: 'Contributor' }, 400);
});
test('[S3 BB-13 Acceptance] Invite accepted; duplicate pending invitation rejected', async () => {
  const data = await checked('post', `/projects/${project._id}/invitations`,
    owner, { identifier: reporter.email, role: 'Contributor' }, 201);
  expect(data.invitation._id).toBeTruthy();
  await checked('post', `/projects/${project._id}/invitations`,
    owner, { identifier: reporter.email, role: 'Contributor' }, 409);
  const accepted = await checked('post', `/invitations/${data.invitation._id}/accept`,
    reporter, {}, 200);
  expect(accepted.joined).toBe(true);
});

// ------------ Sprint 5: US-45/46/50/51/52/54, FR-18/20/23/24/26 ------------
test('[S5 BB-01 ECP] Public Discover works without login, hides private projects', async () => {
  const data = await checked('get', '/public/projects', null, undefined, 200);
  const names = data.projects.map(x => x.name);
  expect(names).toContain(project.name);
  expect(names).not.toContain(privateProject.name);
});
test('[S5 BB-02 ECP] Public project readable; private project returns 404', async () => {
  const visible = await checked('get', `/public/projects/${project._id}`, null, undefined, 200);
  expect(visible.project.name).toBe(project.name);
  await checked('get', `/public/projects/${privateProject._id}`, null, undefined, 404);
});
test('[S5 BB-03 ECP] Discover keyword search finds matching public project', async () => {
  const data = await checked('get', `/public/projects?q=${encodeURIComponent(unique)}`,
    null, undefined, 200);
  expect(data.projects.some(x => x._id === project._id)).toBe(true);
  expect(data.projects.some(x => x._id === privateProject._id)).toBe(false);
});
test('[S5 BB-04 ECP] Anonymous visitor cannot publish a post (401)', async () => {
  await checked('post', '/posts', null, { text: 'No auth' }, 401);
});
test('[S5 BB-05 ECP] Empty public post text rejected (400)', async () => {
  await checked('post', '/posts', owner, { text: '   ' }, 400);
});
test('[S5 BB-06 BVA] Post of exactly 500 characters accepted (201)', async () => {
  const data = await checked('post', '/posts', owner, { text: 'p'.repeat(500) }, 201);
  expect(data.post.text).toHaveLength(500);
  post = data.post;
});
test('[S5 BB-07 BVA] Post of 501 characters rejected (400)', async () => {
  await checked('post', '/posts', owner, { text: 'p'.repeat(501) }, 400);
});
test('[S5 BB-08 ECP] Other user cannot edit post (403)', async () => {
  await checked('patch', `/posts/${post._id}`, outsider, { text: 'Steal text' }, 403);
});
test('[S5 BB-09 Acceptance] Author can edit their own post', async () => {
  const data = await checked('patch', `/posts/${post._id}`, owner,
    { text: 'Post updated' }, 200);
  expect(data.post.text).toBe('Post updated');
});
test('[S5 BB-10 Acceptance] One active vote even after duplicate upvote', async () => {
  const p = `/posts/${post._id}/vote`;
  await checked('put', p, outsider, { value: 1 }, 200);
  await checked('put', p, outsider, { value: 1 }, 200);
  const view = await checked('get', `/posts/${post._id}`, outsider, undefined, 200);
  expect(view.post.score).toBe(1);
  await checked('delete', p, outsider, undefined, 200);
});
test('[S5 BB-11 ECP] Self-follow refused (400); other user can follow/unfollow', async () => {
  await checked('put', `/profile/users/${owner.user.username}/follow`,
    owner, undefined, 400);
  await checked('put', `/profile/users/${owner.user.username}/follow`,
    outsider, undefined, 200);
  await checked('delete', `/profile/users/${owner.user.username}/follow`,
    outsider, undefined, 200);
});

// ------------ Sprint 6: US-04/19/41/55/56/57/58, FR-6/16/27/50 ------------
test('[S6 BB-01 ECP] Bad password reset email rejected (400)', async () => {
  await checked('post', '/auth/forgot-password', null, { email: 'not-an-email' }, 400);
});
test('[S6 BB-02 ECP] Invalid reset token rejected (400)', async () => {
  await checked('post', '/auth/reset-password/verify', null, { token: 'bad' }, 400);
});
test('[S6 BB-03 ECP] Anonymous report request rejected (401)', async () => {
  await checked('post', `/posts/${post._id}/report`, null,
    { reason:'spam' }, 401);
});
test('[S6 BB-04 ECP] Author cannot report their own post (400)', async () => {
  await checked('post', `/posts/${post._id}/report`, owner,
    { reason:'spam' }, 400);
});
test('[S6 BB-05 ECP] Invalid report reason rejected (400)', async () => {
  await checked('post', `/posts/${post._id}/report`, outsider,
    { reason:'SPAM' }, 400);
});
test('[S6 BB-06 ECP] Other reason needs explanation (400)', async () => {
  await checked('post', `/posts/${post._id}/report`, outsider,
    { reason:'other', details:'   ' }, 400);
});
test('[S6 BB-07 BVA] Report details 301 characters rejected (400)', async () => {
  await checked('post', `/posts/${post._id}/report`, outsider,
    { reason:'spam', details:'x'.repeat(301) }, 400);
});
test('[S6 BB-08 BVA] Report details exactly 300 accepted (201)', async () => {
  const data = await checked('post', `/posts/${post._id}/report`, outsider,
    { reason:'spam', details:'x'.repeat(300) }, 201);
  expect(data.report.details).toHaveLength(300);
});
test('[S6 BB-09 Acceptance] Duplicate report rejected (409)', async () => {
  await checked('post', `/posts/${post._id}/report`, outsider,
    { reason:'spam', details:'again' }, 409);
});
test('[S6 BB-10 Acceptance] Reporter sees existing report status', async () => {
  const data = await checked('get', `/posts/${post._id}/report`,
    outsider, undefined, 200);
  expect(data.reported).toBe(true);
});
test('[S6 BB-11 ECP] Anonymous users denied DMs and notifications (401)', async () => {
  await checked('get', '/direct-messages', null, undefined, 401);
  await checked('get', '/notifications', null, undefined, 401);
});
test('[S6 BB-12 ECP] Non-admin cannot list platform users (403)', async () => {
  await checked('get', '/admin/users', outsider, undefined, 403);
});
test('[S6 BB-13 ECP] Regular user cannot enter moderator queue (403)', async () => {
  await checked('get', '/moderation/reports', outsider, undefined, 403);
});
test('[S6 BB-14 ECP] Empty Copilot question rejected before AI call (400)', async () => {
  await checked('post', `/projects/${project._id}/copilot/ask`, owner,
    { question:'  ' }, 400);
});
test('[S6 BB-15 ECP] Non-member cannot use project Copilot (403)', async () => {
  await checked('post', `/projects/${project._id}/copilot/ask`, outsider,
    { question:'What tasks are open?' }, 403);
});
