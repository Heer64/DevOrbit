/*
 * [Testing · Sprint 4 · white box] Routes of US-31..34 (GitHub OAuth, repository, connection management,
 * webhook), US-37 (files), US-38 (docs) and US-39 (dashboard), written from the coverage report.
 * GitHub is never called: globalThis.fetch is a fake GitHub for each test. Database failures are injected
 * with test/dbFailure.js; single model methods are replaced with t.mock where a later step must fail.
 */
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import mongoose from 'mongoose';
import request from 'supertest';
import { setup, teardown, signup, authed } from './helpers.js';
import { breakDatabase } from './dbFailure.js';
import Activity from '../src/models/Activity.js';
import DocPage from '../src/models/DocPage.js';
import GithubConnection from '../src/models/GithubConnection.js';
import GithubFeedKey from '../src/models/GithubFeedKey.js';
import GithubOAuthState from '../src/models/GithubOAuthState.js';
import Project from '../src/models/Project.js';
import WebhookDelivery from '../src/models/WebhookDelivery.js';
import { encryptToken } from '../src/lib/githubCrypto.js';
import { hashState, newState } from '../src/lib/githubOAuth.js';
import { signPayload } from '../src/lib/githubWebhooks.js';
import { markNeedsReauthorization } from '../src/routes/github.js';
import { processDelivery, webhookOptions } from '../src/routes/githubWebhook.js';

const GITHUB_ENV = {
  GITHUB_CLIENT_ID: 'Iv1.sprint4wb',
  GITHUB_CLIENT_SECRET: 'sprint4-whitebox-client-secret',
  GITHUB_CALLBACK_URL: 'http://localhost:5000/api/github/callback',
  GITHUB_TOKEN_KEY: 'd'.repeat(64),
};
const WEBHOOK_SECRET = 'sprint4-whitebox-webhook-secret-0123';
const WEBHOOK_ENV = { GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET, GITHUB_WEBHOOK_URL: 'https://forge.example.com/api/github/webhook' };
const GITHUB_USER = { id: 4242, login: 'octo-owner' };
const REPO = { githubId: 101, fullName: 'octo-owner/devorbit' };
const GENERIC_500 = 'Something went wrong. Please try again.';

let app;
let owner, admin, viewer;
let projectId; // GitHub tests
let filesProject; // files, docs, dashboard
const as = (account) => authed(app, account.token);
const base = (id = projectId) => `/api/projects/${id}/github`;
const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

function setEnv(values, on = true) {
  for (const [name, value] of Object.entries(values)) {
    if (on) process.env[name] = value;
    else delete process.env[name];
  }
}

// Fake GitHub: answers by host + path; anything else fails the test.
let realFetch;
let githubCalls;
function fakeGithub(routes = {}) {
  githubCalls = [];
  globalThis.fetch = async (url, options = {}) => {
    const { host, pathname } = new URL(url);
    const key = `${options.method || 'GET'} ${host}${pathname}`;
    githubCalls.push(key);
    const answer = routes[key];
    if (answer === undefined) throw new Error(`Unexpected request ${key}`);
    if (answer instanceof Error) throw answer;
    return typeof answer === 'function' ? answer() : answer.clone();
  };
}
const TOKEN_URL = 'POST github.com/login/oauth/access_token';
const USER_URL = 'GET api.github.com/user';
const REPO_URL = `GET api.github.com/repositories/${REPO.githubId}`;
const LIST_URL = 'GET api.github.com/user/repos';

async function connect(extra = {}, id = projectId) {
  await GithubConnection.deleteMany({ project: id });
  const doc = {
    project: new mongoose.Types.ObjectId(id),
    authorizedBy: new mongoose.Types.ObjectId(owner.user.id),
    githubUserId: GITHUB_USER.id,
    githubLogin: GITHUB_USER.login,
    scopes: ['repo'],
    encryptedToken: encryptToken('gho_sprint4_whitebox_token'),
    authorizedAt: new Date(),
    status: 'connected',
    ...extra,
  };
  await GithubConnection.collection.insertOne(doc);
  return doc;
}
const repository = (extra = {}) => ({
  githubId: REPO.githubId,
  name: 'devorbit',
  fullName: REPO.fullName,
  owner: 'octo-owner',
  private: true,
  htmlUrl: `https://github.com/${REPO.fullName}`,
  defaultBranch: 'main',
  admin: true,
  githubUserId: GITHUB_USER.id,
  connectedBy: new mongoose.Types.ObjectId(owner.user.id),
  connectedAt: new Date(),
  ...extra,
});

function assertGeneric500(res) {
  assert.equal(res.status, 500, JSON.stringify(res.body));
  assert.equal(res.body.message, GENERIC_500);
}
async function whileBroken(model, send, options) {
  const restore = breakDatabase(model, options);
  try {
    return await send();
  } finally {
    restore();
  }
}
function outsideTests(t) {
  const env = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  t.after(() => {
    process.env.NODE_ENV = env;
  });
}

before(async () => {
  ({ app } = await setup());
  realFetch = globalThis.fetch;
  setEnv(GITHUB_ENV);
  [owner, admin, viewer] = await Promise.all(['Gina Owner', 'Gus Admin', 'Val Viewer'].map((name) => signup(app, name)));
  projectId = (await as(owner).post('/api/projects').send({ name: 'GitHub box', visibility: 'Private' })).body.project._id;
  filesProject = (await as(owner).post('/api/projects').send({ name: 'Files box', visibility: 'Private' })).body.project._id;
  for (const [account, role] of [
    [admin, 'Admin'],
    [viewer, 'Viewer'],
  ]) {
    await as(owner).post(`/api/projects/${projectId}/members`).send({ identifier: account.user.username, role });
  }
  webhookOptions.sleep = async () => {};
  webhookOptions.baseDelayMs = 1;
});
after(async () => {
  globalThis.fetch = realFetch;
  setEnv(GITHUB_ENV, false);
  setEnv(WEBHOOK_ENV, false);
  await teardown();
});
beforeEach(() => {
  t0ConsoleError = console.error;
  console.error = () => {}; // the app logs expected failures; keep the test output readable
});
afterEach(() => {
  console.error = t0ConsoleError;
  globalThis.fetch = realFetch;
});
let t0ConsoleError;

// ---------------------------------------------------------------- GET /github (US-31 status)

test('US-31 status: a record without scopes, authorized by a deleted account, shows [] and nobody', async () => {
  await connect({ scopes: undefined, authorizedBy: new mongoose.Types.ObjectId() });
  await GithubConnection.collection.updateOne({ project: new mongoose.Types.ObjectId(projectId) }, { $unset: { scopes: 1 } });
  const res = await as(owner).get(base());
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.connection.scopes, []);
  assert.equal(res.body.connection.authorizedBy, null);
});

test('US-31 status, authorize, disconnect and verify answer a generic 500 when the database fails', async () => {
  await connect();
  assertGeneric500(await whileBroken('GithubConnection', () => as(owner).get(base())));
  assertGeneric500(await whileBroken('GithubConnection', () => as(owner).post(`${base()}/disconnect`).send({ confirm: true })));
  assertGeneric500(await whileBroken('GithubConnection', () => as(owner).post(`${base()}/verify`)));
  await GithubConnection.deleteMany({ project: projectId });
  assertGeneric500(await whileBroken('GithubOAuthState', () => as(owner).post(`${base()}/authorize`)));
});

// ---------------------------------------------------------------- POST /disconnect (US-33)

test('US-33 disconnect: nothing was ever connected is 409 github_not_authorized', async () => {
  await GithubConnection.deleteMany({ project: projectId });
  const res = await as(owner).post(`${base()}/disconnect`).send({ confirm: true });
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'github_not_authorized');
});

test('US-33 disconnect without a stored token, repository or webhook: nothing to revoke, plain feed line', async () => {
  await connect({ encryptedToken: undefined });
  await GithubConnection.collection.updateOne({ project: new mongoose.Types.ObjectId(projectId) }, { $unset: { encryptedToken: 1 } });
  fakeGithub({});
  const res = await as(admin).post(`${base()}/disconnect`).send({ confirm: true });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.revokedOnGithub, false);
  assert.equal(res.body.webhookRemoved, false);
  assert.deepEqual(githubCalls, []);
  const feed = await Activity.findOne({ project: projectId, 'meta.github': 'disconnected' }).sort({ createdAt: -1 }).lean();
  assert.equal(feed.summary, 'disconnected GitHub');
});

// ---------------------------------------------------------------- POST /verify (US-33 "Check connection")

test('US-33 verify: server not configured is 503', async () => {
  await connect();
  setEnv({ GITHUB_CLIENT_ID: '' }, false);
  try {
    const res = await as(owner).post(`${base()}/verify`);
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'github_not_configured');
  } finally {
    setEnv(GITHUB_ENV);
  }
});

test('US-33 verify: GitHub refused (403) is 502 github_forbidden; unreachable is logged outside tests (no status)', async (t) => {
  await connect();
  fakeGithub({ [USER_URL]: json({ message: 'SSO' }, 403) });
  const forbidden = await as(owner).post(`${base()}/verify`);
  assert.equal(forbidden.status, 502);
  assert.equal(forbidden.body.code, 'github_forbidden');

  outsideTests(t);
  const warn = t.mock.method(console, 'warn', () => {});
  fakeGithub({ [USER_URL]: new Error('offline') });
  const offline = await as(owner).post(`${base()}/verify`);
  assert.equal(offline.status, 502);
  assert.equal(offline.body.code, 'github_unavailable');
  assert.equal(warn.mock.calls[0].arguments[0], 'GitHub connection check failed: unavailable');
  fakeGithub({ [USER_URL]: json({}, 500) });
  await as(owner).post(`${base()}/verify`);
  assert.equal(warn.mock.calls[1].arguments[0], 'GitHub connection check failed: unavailable (HTTP 500)');
});

test('US-33 verify: an answer that is not a real HTTP response is an unexpected error (500)', async () => {
  await connect();
  globalThis.fetch = async () => ({ ok: false, status: 403 }); // a 403 reads the headers, which are missing: TypeError
  assertGeneric500(await as(owner).post(`${base()}/verify`));
});

test('US-33 verify: the connection is re-authorized while being checked -> 409 github_changed', async () => {
  await connect();
  fakeGithub({
    [USER_URL]: async () => {
      await GithubConnection.updateOne({ project: projectId }, { $set: { authorizedAt: new Date(Date.now() + 1000) } });
      return json(GITHUB_USER);
    },
  });
  const res = await as(owner).post(`${base()}/verify`);
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'github_changed');
});

test('US-33 recording "needs re-authorization" never throws; outside tests the failure is logged by name only', async (t) => {
  const connection = await connect();
  outsideTests(t);
  const logged = [];
  console.error = (...args) => logged.push(args);
  await whileBroken('GithubConnection', () => markNeedsReauthorization(connection, 'token_rejected'));
  assert.deepEqual(logged, [['Could not record that GitHub needs re-authorization:', 'Error']]);
});

// ---------------------------------------------------------------- GET /api/github/callback (US-31 / US-33)

const callback = (query, cookie) => {
  const req = request(app).get(`/api/github/callback?${query}`);
  return cookie ? req.set('Cookie', cookie) : req;
};
const location = (res) => res.headers.location;

async function startFlow(account = owner) {
  const res = await as(account).post(`${base()}/authorize`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const state = new URL(res.body.url).searchParams.get('state');
  return { state, cookie: `devorbit_github_state=${state}` };
}

test('callback: without CLIENT_ORIGIN the browser goes back to the local frontend', async () => {
  const saved = process.env.CLIENT_ORIGIN;
  delete process.env.CLIENT_ORIGIN;
  try {
    const res = await callback('code=x');
    assert.equal(res.status, 303);
    assert.equal(location(res), 'http://localhost:5173/dashboard?github=expired');
  } finally {
    process.env.CLIENT_ORIGIN = saved;
  }
});

test('callback: a state sent twice (array) is treated as missing', async () => {
  const res = await callback('state=a&state=b');
  assert.match(location(res), /\/dashboard\?github=expired$/);
});

test('callback: the state lookup failing goes back with "error"', async () => {
  await GithubConnection.deleteMany({ project: projectId });
  const { state, cookie } = await startFlow();
  const res = await whileBroken('GithubOAuthState', () => callback(`state=${state}&code=c`, cookie));
  assert.match(location(res), /\/dashboard\?github=error$/);
});

test('callback: a cookie that cannot be decoded does not match the state ("invalid")', async () => {
  await GithubConnection.deleteMany({ project: projectId });
  const { state } = await startFlow();
  const res = await callback(`state=${state}&code=c`, 'devorbit_github_state=%E0%A4%A');
  assert.match(location(res), new RegExp(`/project/${projectId}\\?github=invalid$`));
});

test('callback: a GitHub error other than access_denied, a missing code and a code over 200 characters', async () => {
  await GithubConnection.deleteMany({ project: projectId });
  for (const query of ['error=server_error', '', `code=${'c'.repeat(201)}`]) {
    const { state, cookie } = await startFlow();
    const res = await callback(`state=${state}${query ? `&${query}` : ''}`, cookie);
    assert.match(location(res), /\?github=error$/, query || 'no code');
  }
});

test('callback: the project was deleted during the flow -> "forbidden"', async () => {
  const gone = (await as(owner).post('/api/projects').send({ name: 'Short-lived', visibility: 'Private' })).body.project._id;
  const res0 = await as(owner).post(`/api/projects/${gone}/github/authorize`);
  const state = new URL(res0.body.url).searchParams.get('state');
  await Project.deleteOne({ _id: gone });
  const res = await callback(`state=${state}&code=c`, `devorbit_github_state=${state}`);
  assert.match(location(res), new RegExp(`/project/${gone}\\?github=forbidden$`));
});

test('callback: a state saved without a purpose counts as "connect"', async () => {
  await GithubConnection.deleteMany({ project: projectId });
  const state = newState();
  await GithubOAuthState.collection.insertOne({
    stateHash: hashState(state),
    project: new mongoose.Types.ObjectId(projectId),
    user: new mongoose.Types.ObjectId(owner.user.id),
    expiresAt: new Date(Date.now() + 60_000),
  });
  fakeGithub({ [TOKEN_URL]: json({ access_token: 'gho_new', scope: 'repo' }), [USER_URL]: json(GITHUB_USER) });
  const res = await callback(`state=${state}&code=c`, `devorbit_github_state=${state}`);
  assert.match(location(res), /\?github=connected$/);
});

test('callback: GitHub settings removed during the flow -> "error", nothing stored', async () => {
  await GithubConnection.deleteMany({ project: projectId });
  const { state, cookie } = await startFlow();
  setEnv({ GITHUB_CLIENT_SECRET: '' }, false);
  try {
    const res = await callback(`state=${state}&code=c`, cookie);
    assert.match(location(res), /\?github=error$/);
  } finally {
    setEnv(GITHUB_ENV);
  }
  assert.equal(await GithubConnection.countDocuments({ project: projectId }), 0);
});

test('callback: re-authorizing a repository whose webhook is already active does not set it up again', async () => {
  await connect({ repository: repository(), webhook: { status: 'active', hookId: 9, repositoryId: REPO.githubId, updatedAt: new Date() } });
  await Project.updateOne({ _id: projectId }, { $set: { githubRepo: REPO.fullName } });
  const { state, cookie } = await startFlow(admin);
  setEnv(WEBHOOK_ENV);
  fakeGithub({
    [TOKEN_URL]: json({ access_token: 'gho_again', scope: 'repo' }),
    [USER_URL]: json(GITHUB_USER),
    [REPO_URL]: json({ id: REPO.githubId, full_name: REPO.fullName, html_url: `https://github.com/${REPO.fullName}` }),
  });
  try {
    const res = await callback(`state=${state}&code=c`, cookie);
    assert.match(location(res), /\?github=reauthorized$/);
  } finally {
    setEnv(WEBHOOK_ENV, false);
  }
  assert.ok(!githubCalls.some((call) => call.includes('/hooks')), 'no webhook request');
  assert.equal((await Project.findById(projectId).lean()).githubRepo, REPO.fullName);
});

// ---------------------------------------------------------------- repositories (US-32)

test('US-32 list / choose: an answer that is not a real HTTP response is an unexpected error (500)', async () => {
  await connect();
  globalThis.fetch = async () => ({ ok: false, status: 403 });
  assertGeneric500(await as(owner).get(`${base()}/repositories`));
  assertGeneric500(
    await request(app).put(`${base()}/repository`).set('Authorization', `Bearer ${owner.token}`).send({ repositoryId: REPO.githubId })
  );
});

test('US-32 outside tests a failed list is logged with its kind and, when known, the HTTP status', async (t) => {
  await connect();
  outsideTests(t);
  const warn = t.mock.method(console, 'warn', () => {});
  fakeGithub({ [LIST_URL]: new Error('offline') });
  assert.equal((await as(owner).get(`${base()}/repositories`)).status, 502);
  fakeGithub({ [LIST_URL]: json({}, 503) });
  assert.equal((await as(owner).get(`${base()}/repositories`)).status, 502);
  assert.deepEqual(
    warn.mock.calls.map((c) => c.arguments[0]),
    ['GitHub repository request failed: unavailable', 'GitHub repository request failed: unavailable (HTTP 503)']
  );
});

// ---------------------------------------------------------------- webhook (US-34)

const signed = (body) => ({ body, signature: signPayload(WEBHOOK_SECRET, Buffer.from(body)) });
let deliveryCounter = 0;
function deliver(event, body, headers = {}) {
  deliveryCounter += 1;
  const { signature } = signed(body);
  return request(app)
    .post('/api/github/webhook')
    .set('Content-Type', 'application/json')
    .set('X-Hub-Signature-256', signature)
    .set('X-GitHub-Event', event)
    .set('X-GitHub-Delivery', `wb-${deliveryCounter}-${Date.now()}`)
    .set(headers)
    .send(body);
}

test('US-34 webhook: JSON that is not an object (null, a number) is 400', async () => {
  setEnv(WEBHOOK_ENV);
  try {
    for (const body of ['null', '123']) {
      const res = await deliver('push', body);
      assert.equal(res.status, 400, body);
    }
  } finally {
    setEnv(WEBHOOK_ENV, false);
  }
});

test('US-34 webhook: a ping keeps the repository name; a database failure while recording is a 500', async () => {
  setEnv(WEBHOOK_ENV);
  try {
    const ping = await deliver('ping', JSON.stringify({ zen: 'Keep it simple', repository: { id: 1, full_name: 'o/r' } }));
    assert.equal(ping.status, 200);
    const saved = await WebhookDelivery.findOne({ repoFullName: 'o/r' }).lean();
    assert.equal(saved.status, 'ignored');
    assertGeneric500(await whileBroken('WebhookDelivery', () => deliver('push', JSON.stringify({ ref: 'refs/heads/main' }))));
  } finally {
    setEnv(WEBHOOK_ENV, false);
  }
});

test('US-34 deliveries log: a bad project ID is 400; a database failure is a 500', async () => {
  assert.equal((await as(owner).get('/api/projects/not-an-id/github/deliveries')).status, 400);
  await connect();
  assertGeneric500(await whileBroken('WebhookDelivery', () => as(owner).get(`${base()}/deliveries`)));
});

const push = (sha = 'a'.repeat(40), repositoryId = REPO.githubId) => ({
  ref: 'refs/heads/main',
  repository: repositoryId ? { id: repositoryId, full_name: REPO.fullName } : undefined,
  sender: { login: 'octo' },
  commits: [{ id: sha, message: 'A commit', url: `https://github.com/${REPO.fullName}/commit/${sha}` }],
});
async function newDelivery(event = 'push') {
  deliveryCounter += 1;
  const deliveryId = `direct-${deliveryCounter}-${Date.now()}`;
  await WebhookDelivery.create({ deliveryId, event });
  return deliveryId;
}
const statusOf = async (deliveryId) => WebhookDelivery.findOne({ deliveryId }).lean();

test('US-34 processing: an unsupported event whose log update fails is still finished (logged)', async () => {
  const logged = [];
  console.error = (...args) => logged.push(args.join(' '));
  await whileBroken('WebhookDelivery', () => processDelivery({ deliveryId: 'gone-1', event: 'star', payload: {} }));
  assert.match(logged[0], /Could not update GitHub webhook delivery gone-1/);
});

test('US-34 processing: a push without a repository ID reaches no project', async () => {
  const deliveryId = await newDelivery();
  await processDelivery({ deliveryId, event: 'push', payload: push(undefined, null) });
  const saved = await statusOf(deliveryId);
  assert.equal(saved.status, 'ignored');
  assert.match(saved.reason, /No project has this repository connected/);
});

test('US-34 processing: the project lookup failing every time ends as "failed" after the retries', async () => {
  const deliveryId = await newDelivery();
  await whileBroken('GithubConnection', () => processDelivery({ deliveryId, event: 'push', payload: push() }));
  const saved = await statusOf(deliveryId);
  assert.equal(saved.status, 'failed');
  assert.equal(saved.attempts, 4);
});

test('US-34 processing: a feed key that cannot be saved (not a duplicate) is retried, then "failed"', async (t) => {
  await connect({ repository: repository() });
  t.mock.method(GithubFeedKey, 'create', async () => {
    throw new Error('disk full');
  });
  const deliveryId = await newDelivery();
  await processDelivery({ deliveryId, event: 'push', payload: push('b'.repeat(40)) });
  assert.equal((await statusOf(deliveryId)).status, 'failed');
});

test('US-34 processing: the feed entry cannot be written and its key cannot be released -> the event is lost (defect D-S4-1)', async (t) => {
  await connect({ repository: repository() });
  const sha = 'c'.repeat(40);
  let writes = 0;
  t.mock.method(Activity, 'create', async () => {
    writes += 1;
    throw new Error('disk full');
  });
  const release = t.mock.method(GithubFeedKey, 'deleteOne', () => Promise.reject(new Error('also down')));
  const deliveryId = await newDelivery();
  await processDelivery({ deliveryId, event: 'push', payload: push(sha) });
  const saved = await statusOf(deliveryId);
  // Attempt 1 fails and cannot release the key; attempt 2 sees the key as "already added" and stops.
  assert.equal(release.mock.callCount(), 1);
  assert.equal(writes, 1);
  assert.equal(saved.status, 'processed');
  assert.equal(saved.attempts, 2);
  assert.equal(saved.entries, 0, 'nothing reached the feed, yet the delivery reads as processed');
});

test('US-34 processing: linking the key to its feed entry may fail; the entry still counts', async (t) => {
  await connect({ repository: repository() });
  t.mock.method(GithubFeedKey, 'updateOne', () => Promise.reject(new Error('down')));
  const deliveryId = await newDelivery();
  await processDelivery({ deliveryId, event: 'push', payload: push('d'.repeat(40)) });
  const saved = await statusOf(deliveryId);
  assert.equal(saved.status, 'processed');
  assert.equal(saved.entries, 1);
});

// ---------------------------------------------------------------- files (US-37)

const files = (id = filesProject) => `/api/projects/${id}/files`;
const upload = (buffer = Buffer.from('hello world'), filename = 'notes.txt') =>
  request(app).post(files()).set('Authorization', `Bearer ${owner.token}`).attach('file', buffer, { filename, contentType: 'text/plain' });

test('US-37 a broken multipart body (upload cut off half way) is 400 "could not be read"', async () => {
  const res = await request(app)
    .post(files())
    .set('Authorization', `Bearer ${owner.token}`)
    .set('Content-Type', 'multipart/form-data; boundary=XYZ')
    .send('--XYZ\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\nContent-Type: text/plain\r\n\r\nabc');
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'The upload could not be read. Please try again.');
});

test('US-37 list, upload and download answer a generic 500 when the database fails', async () => {
  const fileId = (await upload()).body.file._id;
  assertGeneric500(await whileBroken('ProjectFile', () => as(owner).get(files())));
  assertGeneric500(await whileBroken('ProjectFile', () => as(owner).get(`${files()}/${fileId}/download`)));
  const before = (await as(owner).get(files())).body.files.length;
  assertGeneric500(await whileBroken('ProjectFile', () => upload(Buffer.from('never saved'), 'never.txt')));
  assert.equal((await as(owner).get(files())).body.files.length, before, 'no record was created');
});

test('US-37 file storage refusing the bytes is a 500 and nothing is listed', async (t) => {
  t.mock.method(mongoose.mongo.GridFSBucket.prototype, 'openUploadStream', () => {
    throw new Error('storage down');
  });
  assertGeneric500(await upload(Buffer.from('x'), 'refused.txt'));
});

test('US-37 a download stream that fails before anything was sent is a 500, but labelled as the file (defect D-S4-2)', async (t) => {
  const fileId = (await upload(Buffer.from('some bytes'), 'broken.txt')).body.file._id;
  t.mock.method(mongoose.mongo.GridFSBucket.prototype, 'openDownloadStream', () => {
    const stream = new PassThrough();
    setImmediate(() => stream.destroy(new Error('read failed')));
    return stream;
  });
  const res = await as(owner)
    .get(`${files()}/${fileId}/download`)
    .buffer(true)
    .parse((response, done) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        text += chunk;
      });
      response.on('end', () => done(null, text));
    });
  assert.equal(res.status, 500);
  assert.equal(JSON.parse(res.body).message, GENERIC_500, 'the error text itself is safe and generic');
  // Defect: the headers for the file were already set, so the JSON error goes out as "application/octet-stream"
  // with "Content-Disposition: attachment; filename=broken.txt" - a browser saves the error as the file.
  assert.match(res.headers['content-type'], /^application\/octet-stream/);
  assert.match(res.headers['content-disposition'], /attachment/);
});

test('US-37 a download stream that fails half way closes the connection', async (t) => {
  const fileId = (await upload(Buffer.from('0123456789'), 'half.txt')).body.file._id;
  const opened = t.mock.method(mongoose.mongo.GridFSBucket.prototype, 'openDownloadStream', () => {
    const stream = new PassThrough();
    stream.write('01234');
    setTimeout(() => stream.destroy(new Error('read failed')), 20);
    return stream;
  });
  let failed = false;
  try {
    const res = await as(owner).get(`${files()}/${fileId}/download`).buffer(true);
    failed = res.body?.length !== 10;
  } catch {
    failed = true;
  }
  assert.equal(opened.mock.callCount(), 1);
  assert.ok(failed, 'the client never gets the whole file');
});

// ---------------------------------------------------------------- docs (US-38) and dashboard (US-39)

test('US-38 every docs route answers a generic 500 when the database fails', async () => {
  const docs = `/api/projects/${filesProject}/docs`;
  const docId = (await as(owner).post(docs).send({ title: 'Guide', content: '# Hi' })).body.doc._id;
  assertGeneric500(await whileBroken('DocPage', () => as(owner).get(docs)));
  assertGeneric500(await whileBroken('DocPage', () => as(owner).get(`${docs}/${docId}`)));
  assertGeneric500(await whileBroken('DocPage', () => as(owner).post(docs).send({ title: 'Never', content: 'x' })));
  assertGeneric500(await whileBroken('DocPage', () => as(owner).patch(`${docs}/${docId}`).send({ title: 'Never' })));
});

test('US-38 a page saved without content (older data) is listed with length 0', async () => {
  await DocPage.collection.insertOne({
    project: new mongoose.Types.ObjectId(filesProject),
    title: 'Empty legacy page',
    createdBy: new mongoose.Types.ObjectId(owner.user.id),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const res = await as(owner).get(`/api/projects/${filesProject}/docs`);
  const legacy = res.body.docs.find((doc) => doc.title === 'Empty legacy page');
  assert.equal(legacy.length, 0);
});

test('US-39 the project dashboard answers a generic 500 when the database fails', async () => {
  assertGeneric500(await whileBroken('Task', () => as(owner).get(`/api/projects/${filesProject}/dashboard`)));
});

// ================================================================ final coverage pass (run 5 -> 100 %)

test('US-33 recording "needs re-authorization": an error without a name is logged as "Error"', async (t) => {
  const connection = await connect();
  outsideTests(t);
  const logged = [];
  console.error = (...args) => logged.push(args); // afterEach puts the real console.error back
  t.mock.method(GithubConnection, 'updateOne', async () => {
    throw Object.assign(new Error('nameless'), { name: '' });
  });
  await markNeedsReauthorization(connection, 'token_rejected'); // must resolve
  assert.deepEqual(logged, [['Could not record that GitHub needs re-authorization:', 'Error']]);
});

test('callback: a state whose project is not a valid ID at all goes back "forbidden" without a lookup', async () => {
  const state = newState();
  await GithubOAuthState.collection.insertOne({
    stateHash: hashState(state),
    project: 'not-an-id',
    user: new mongoose.Types.ObjectId(owner.user.id),
    purpose: 'connect',
    expiresAt: new Date(Date.now() + 60_000),
  });
  const res = await callback(`state=${state}&code=c`, `devorbit_github_state=${state}`);
  assert.equal(res.status, 303);
  assert.match(location(res), /\/project\/not-an-id\?github=forbidden$/);
});

test('callback: re-authorizing a project stored without a name logs the event with an empty label', async () => {
  await connect({ repository: repository(), webhook: { status: 'active', hookId: 9, repositoryId: REPO.githubId, updatedAt: new Date() } });
  await Project.updateOne({ _id: projectId }, { $set: { githubRepo: REPO.fullName } });
  const { state, cookie } = await startFlow(admin);
  await Project.collection.updateOne({ _id: new mongoose.Types.ObjectId(projectId) }, { $unset: { name: '' } });
  setEnv(WEBHOOK_ENV);
  fakeGithub({
    [TOKEN_URL]: json({ access_token: 'gho_nameless', scope: 'repo' }),
    [USER_URL]: json(GITHUB_USER),
    [REPO_URL]: json({ id: REPO.githubId, full_name: REPO.fullName, html_url: `https://github.com/${REPO.fullName}` }),
  });
  try {
    const res = await callback(`state=${state}&code=c`, cookie);
    assert.match(location(res), /\?github=reauthorized$/);
  } finally {
    setEnv(WEBHOOK_ENV, false);
    await Project.collection.updateOne({ _id: new mongoose.Types.ObjectId(projectId) }, { $set: { name: 'GitHub box' } });
  }
  const event = await Activity.findOne({ project: projectId, 'meta.github': 'reauthorized' }).sort({ createdAt: -1, _id: -1 }).lean();
  assert.equal(event.targetLabel, '');
});
