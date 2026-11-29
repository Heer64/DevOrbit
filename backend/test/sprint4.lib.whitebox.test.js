/*
 * [Testing · Sprint 4 · white box] Library code behind US-31..34 (GitHub), US-37 (files), US-39/40 (dashboard,
 * completion) written from the coverage report. GitHub is never called: every function takes a fetchImpl, or
 * globalThis.fetch is not used at all. Each test names the decision (branch) it drives.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { setup, teardown, signup } from './helpers.js';
import { breakDatabase } from './dbFailure.js';
import GithubConnection from '../src/models/GithubConnection.js';
import { isActive, isCompleted, checkCompletionChange, completionFields } from '../src/lib/projectCompletion.js';
import { summarizeTaskCounts, compareMilestones } from '../src/lib/dashboardRules.js';
import { encryptToken, decryptToken } from '../src/lib/githubCrypto.js';
import { projectsAcceptingGithubEvents, canRecordGithubEvent } from '../src/lib/githubEventGate.js';
import { mapGithubEvent } from '../src/lib/githubEvents.js';
import { connectionStatus, currentRepositoryAccess, checkRepositoryAccess, verifyConnection } from '../src/lib/githubConnection.js';
import { GithubApiError, parseRepositoryId, repositoryView, toRepository } from '../src/lib/githubRepos.js';
import { exchangeCode, fetchGithubUser } from '../src/lib/githubOAuth.js';
import {
  createRepositoryWebhook,
  defaultSleep,
  deleteRepositoryWebhook,
  shortError,
  webhookConfig,
  webhookView,
  withRateLimitBackoff,
} from '../src/lib/githubWebhooks.js';
import { removeProjectWebhook, setupProjectWebhook } from '../src/lib/githubWebhookSetup.js';
import { cleanFileName, deleteFileBytes, fileView, storeFileBytes } from '../src/lib/projectFiles.js';

const KEY = Buffer.from('c'.repeat(64), 'hex');
const WEBHOOK_ENV = {
  GITHUB_WEBHOOK_SECRET: 'sprint4-whitebox-webhook-secret-0123',
  GITHUB_WEBHOOK_URL: 'https://forge.example.com/api/github/webhook',
};
const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const notJson = (status = 200) => new Response('<html>not json</html>', { status });
const fetchSequence = (...answers) => {
  const calls = [];
  const impl = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || 'GET' });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  impl.calls = calls;
  return impl;
};
const noSleep = async () => {};

let owner;
before(async () => {
  const { app } = await setup();
  owner = await signup(app, 'Sprint Four');
});
after(teardown);

function withEnv(values, fn) {
  const saved = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]));
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  const restore = () => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
  try {
    const result = fn();
    if (result && typeof result.then === 'function') return result.finally(restore);
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

// ---------------------------------------------------------------- US-40 completion, US-39 dashboard rules

test('US-40 isCompleted / isActive: no project, a Completed one and an active one', () => {
  assert.equal(isCompleted(null), false);
  assert.equal(isCompleted({ status: 'Completed' }), true);
  assert.equal(isActive(null), false);
  assert.equal(isActive({ status: 'Completed' }), false);
  assert.equal(isActive({ status: 'Planning' }), true);
});

test('US-40 an unknown action is 400; completing an unknown status reopens to In progress later', () => {
  assert.deepEqual(checkCompletionChange('Owner', 'Planning', 'archive'), { ok: false, status: 400, message: 'Unknown action.' });
  assert.equal(completionFields(null).reopenStatus, 'In progress');
  assert.equal(completionFields({ status: 'Planning' }).reopenStatus, 'Planning');
});

test('US-39 task counts: a missing row, a junk count and a row without status are safe', () => {
  const summary = summarizeTaskCounts([null, { _id: 'Done', count: 'x' }, { count: 2 }, { _id: 'Done', count: 3 }]);
  assert.deepEqual(summary, { total: 5, open: 2, done: 3, byStatus: { 'To do': 2, 'In progress': 0, Blocked: 0, Done: 3 } });
});

test('US-39 milestone order: same due date falls back to creation time, a missing time counts as 0', () => {
  const due = '2030-01-01';
  assert.ok(compareMilestones({ dueDate: due, createdAt: '2026-01-02' }, { dueDate: due, createdAt: '2026-01-01' }) > 0);
  assert.ok(compareMilestones({ dueDate: due }, { dueDate: due, createdAt: '2026-01-01' }) < 0);
  assert.equal(compareMilestones(null, null), 0);
});

// ---------------------------------------------------------------- US-31 token encryption (NFR-4)

test('NFR-4 encryption refuses no key, an empty token and a token that is not text; decryption of nothing fails', () => {
  assert.throws(() => encryptToken('gho_x', null), /GITHUB_TOKEN_KEY is not configured/);
  assert.throws(() => encryptToken('', KEY), /Nothing to encrypt/);
  assert.throws(() => encryptToken(42, KEY), /Nothing to encrypt/);
  assert.throws(() => decryptToken(undefined, KEY), /unknown format/);
  assert.equal(decryptToken(encryptToken('gho_round_trip', KEY), KEY), 'gho_round_trip');
});

// ---------------------------------------------------------------- US-33 event gate

test('US-33 event gate: repository IDs as text, junk, zero and negative numbers', async () => {
  assert.deepEqual(await projectsAcceptingGithubEvents('abc'), []);
  assert.deepEqual(await projectsAcceptingGithubEvents('0'), []);
  assert.deepEqual(await projectsAcceptingGithubEvents(-5), []);
  assert.deepEqual(await projectsAcceptingGithubEvents(' 777 '), []); // valid, but nobody uses it
  assert.equal(await canRecordGithubEvent('not-an-id'), false);
  const someProject = new mongoose.Types.ObjectId().toString();
  assert.equal(await canRecordGithubEvent(someProject, 'junk'), false);
  assert.equal(await canRecordGithubEvent(someProject, '777'), false); // no connection
});

// ---------------------------------------------------------------- US-34 mapping GitHub events

test('US-34 push: no message, author from username / name / sender / nobody; commits that are not a list', () => {
  const base = { ref: 'refs/heads/main', repository: { full_name: 'o/r' } };
  const entries = mapGithubEvent('push', {
    ...base,
    sender: { login: 'pusher' },
    commits: [
      { id: 'a'.repeat(40), author: { username: 'byuser' } },
      { id: 'b'.repeat(40), message: 'Fix\nmore', author: { name: 'By Name' } },
      { id: 'c'.repeat(40), message: 'Third', author: {} },
    ],
  });
  assert.deepEqual(
    entries.map((e) => e.meta.author),
    ['byuser', 'By Name', 'pusher']
  );
  assert.equal(entries[0].meta.title, '(no commit message)');
  assert.equal(entries[1].meta.title, 'Fix');
  const nobody = mapGithubEvent('push', { ...base, commits: [{ id: 'd'.repeat(40), message: 'x' }] });
  assert.equal(nobody[0].meta.author, 'Someone');
  assert.deepEqual(mapGithubEvent('push', { ...base, commits: 'not a list' }), []);
});

test('US-34 issues: a number that is not whole, a missing title, author from the issue, or nobody', () => {
  assert.deepEqual(mapGithubEvent('issues', { action: 'opened', issue: { number: 1.5 } }), []);
  const [fromIssue] = mapGithubEvent('issues', { action: 'edited', issue: { number: 7, user: { login: 'reporter' } } });
  assert.equal(fromIssue.meta.title, 'Issue #7');
  assert.equal(fromIssue.meta.author, 'reporter');
  assert.match(fromIssue.summary, /^updated issue #7/);
  const [nobody] = mapGithubEvent('issues', { action: 'closed', issue: { number: 8, title: 'T' } });
  assert.equal(nobody.meta.author, 'Someone');
});

test('US-34 pull requests: the number from the payload, no number at all, author from the PR, or nobody', () => {
  const [fromPayload] = mapGithubEvent('pull_request', { action: 'opened', number: 12, pull_request: { user: { login: 'dev' } } });
  assert.equal(fromPayload.meta.number, 12);
  assert.equal(fromPayload.meta.title, 'Pull request #12');
  assert.equal(fromPayload.meta.author, 'dev');
  assert.deepEqual(mapGithubEvent('pull_request', { action: 'opened', pull_request: {} }), []);
  const [nobody] = mapGithubEvent('pull_request', { action: 'reopened', pull_request: { number: 3, title: 'T' } });
  assert.equal(nobody.meta.author, 'Someone');
});

// ---------------------------------------------------------------- US-33 connection status rules

const repoFor = (githubUserId) => ({
  githubId: 101,
  name: 'r',
  fullName: 'o/r',
  owner: 'o',
  htmlUrl: 'https://github.com/o/r',
  githubUserId,
});

test('US-33 a repository check only counts when both authorization times are known and equal', () => {
  const at = new Date('2026-11-01T00:00:00Z');
  const connection = {
    githubUserId: 9,
    authorizedAt: at,
    repository: repoFor(9),
    repositoryCheck: { githubId: 101, access: 'accessible', authorizedAt: at },
  };
  assert.equal(currentRepositoryAccess(connection), 'accessible');
  assert.equal(currentRepositoryAccess({ ...connection, authorizedAt: null }), null);
  assert.equal(currentRepositoryAccess({ ...connection, repositoryCheck: { ...connection.repositoryCheck, authorizedAt: null } }), null);
});

test('US-33 a disconnected connection names who disconnected it, or nobody when that account is gone', () => {
  const disconnected = { status: 'disconnected', githubUserId: 9, disconnectedAt: null };
  const gone = connectionStatus({ connection: { ...disconnected, disconnectedBy: null }, configured: true, role: 'Owner' });
  assert.equal(gone.disconnectedBy, null);
  assert.equal(gone.disconnectedAt, null);
  const named = connectionStatus({
    connection: { ...disconnected, disconnectedBy: { _id: 'u1', name: 'Sam', username: 'sam' } },
    configured: true,
    role: 'Owner',
  });
  assert.deepEqual(named.disconnectedBy, { _id: 'u1', name: 'Sam', username: 'sam' });
});

test('US-33 repository check: GitHub answers 200 with something that is not JSON', async () => {
  await assert.rejects(
    checkRepositoryAccess('t', 101, { fetchImpl: fetchSequence(notJson()) }),
    (error) => error instanceof GithubApiError && error.kind === 'unavailable'
  );
});

test('US-33 Check connection: GitHub answers /user with something that is not JSON', async () => {
  const connection = { githubUserId: 9, repository: repoFor(9) };
  await assert.rejects(
    verifyConnection({ accessToken: 't', connection, fetchImpl: fetchSequence(notJson()) }),
    /did not return the authorized account/
  );
});

// ---------------------------------------------------------------- US-32 repository list rules

test('US-32 toRepository fills a missing name, owner and safe link from the full name', () => {
  const repo = toRepository({ id: 5, full_name: 'acme/site', html_url: 'javascript:alert(1)' });
  assert.equal(repo.name, 'site');
  assert.equal(repo.owner, 'acme');
  assert.equal(repo.htmlUrl, 'https://github.com/acme/site');
});

test('US-32 parseRepositoryId: 16 digits above the safe integer limit is refused', () => {
  assert.equal(parseRepositoryId('9999999999999999'), null);
  assert.equal(parseRepositoryId(' 42 '), 42);
});

test('US-32 repositoryView: missing branch, time and an account that is not populated', () => {
  const view = repositoryView({ githubUserId: 9, repository: { ...repoFor(9), connectedBy: 'just-an-id' } });
  assert.equal(view.defaultBranch, '');
  assert.equal(view.connectedAt, null);
  assert.equal(view.connectedBy, null);
});

// ---------------------------------------------------------------- US-31 OAuth exchange

const oauthConfig = { clientId: 'Iv1.x', clientSecret: 'secret', callbackUrl: 'http://localhost:5000/api/github/callback' };

test('US-31 exchanging the code: GitHub unreachable, a non-JSON answer, and an error code', async () => {
  await assert.rejects(
    exchangeCode('code', oauthConfig, fetchSequence(new Error('offline'))),
    /Could not reach GitHub to finish authorization/
  );
  await assert.rejects(exchangeCode('code', oauthConfig, fetchSequence(notJson(502))), /did not issue an access token \(HTTP 502\)/);
  await assert.rejects(
    exchangeCode('code', oauthConfig, fetchSequence(json({ error: 'bad_verification_code' }))),
    /\(bad_verification_code\)/
  );
  const ok = await exchangeCode('code', oauthConfig, fetchSequence(json({ access_token: 'gho_t' })));
  assert.deepEqual(ok, { accessToken: 'gho_t', scopes: [] }); // no scope field: no scopes
});

test('US-31 reading the GitHub account: unreachable, and a non-JSON answer', async () => {
  await assert.rejects(fetchGithubUser('t', fetchSequence(new Error('offline'))), /Could not reach GitHub to read the authorized account/);
  await assert.rejects(fetchGithubUser('t', fetchSequence(notJson(500))), /HTTP 500/);
});

// ---------------------------------------------------------------- US-34 webhook helpers

test('US-34 webhookConfig: a URL that is not http(s) is reported missing', () => {
  const config = webhookConfig({
    GITHUB_WEBHOOK_SECRET: WEBHOOK_ENV.GITHUB_WEBHOOK_SECRET,
    GITHUB_WEBHOOK_URL: 'ftp://forge.example.com/hook',
  });
  assert.deepEqual(config.missing, ['GITHUB_WEBHOOK_URL']);
  assert.equal(config.configured, false);
});

test('US-34 defaultSleep really waits and resolves', async () => {
  const started = Date.now();
  await defaultSleep(5);
  assert.ok(Date.now() - started >= 4);
});

test('US-34 shortError: an API error without status, nothing at all, and a message that is not text', () => {
  assert.equal(shortError(new GithubApiError('unavailable', 'x')), 'GitHub unavailable');
  assert.equal(shortError(null), 'Error: ');
  assert.equal(shortError({ name: 'Odd', message: 42 }), 'Odd: ');
});

test('US-34 rate limit back-off: no reset time is rethrown; a 0-second reset still waits 1 s', async () => {
  const noTime = new GithubApiError('rate_limited', 'limited', { retryAfter: null });
  await assert.rejects(
    withRateLimitBackoff(
      async () => {
        throw noTime;
      },
      { sleep: noSleep }
    ),
    noTime
  );
  const waits = [];
  let first = true;
  const value = await withRateLimitBackoff(
    async () => {
      if (first) {
        first = false;
        throw new GithubApiError('rate_limited', 'limited', { retryAfter: 0 });
      }
      return 'done';
    },
    { sleep: async (ms) => waits.push(ms) }
  );
  assert.equal(value, 'done');
  assert.deepEqual(waits, [1000]);
});

const hookConfig = { ...webhookConfig(WEBHOOK_ENV) };
const create = (fetchImpl, extra = {}) =>
  createRepositoryWebhook({ accessToken: 't', fullName: 'o/r', config: hookConfig, fetchImpl, sleep: noSleep, ...extra });
const kindOf = (kind) => (error) => error instanceof GithubApiError && error.kind === kind;

test('US-34 creating the hook: bad repository name, no token, GitHub unreachable', async () => {
  await assert.rejects(create(fetchSequence(), { fullName: 'not a repo' }), /Not a GitHub repository name/);
  await assert.rejects(create(fetchSequence(), { accessToken: '' }), kindOf('unauthorized'));
  await assert.rejects(create(fetchSequence(new Error('offline'))), kindOf('unavailable'));
});

test('US-34 creating the hook: an unreadable answer, and an answer without a hook ID', async () => {
  await assert.rejects(create(fetchSequence(notJson(201))), /could not be read/);
  await assert.rejects(create(fetchSequence(json({ id: 'x' }, 201))), /did not return a webhook ID/);
  assert.deepEqual(await create(fetchSequence(json({ id: 5 }, 200))), { hookId: 5 });
});

test('US-34 a 403 that is really a rate limit is not "not admin"', async () => {
  await assert.rejects(create(fetchSequence(json({}, 403, { 'x-ratelimit-remaining': '0' }))), kindOf('rate_limited'));
  await assert.rejects(create(fetchSequence(json({}, 403, { 'retry-after': '120' }))), kindOf('rate_limited'));
  await assert.rejects(create(fetchSequence(json({}, 403))), kindOf('not_admin'));
});

test('US-34 422 (hook exists): listing fails, the list is not a list, no hook of ours, a bad ID, the refresh fails', async () => {
  const exists = () => json({ message: 'Hook already exists' }, 422);
  await assert.rejects(create(fetchSequence(exists(), json({}, 500))), kindOf('unavailable'));
  await assert.rejects(create(fetchSequence(exists(), json({ not: 'a list' }))), /refused to create the webhook/);
  await assert.rejects(create(fetchSequence(exists(), json([{ id: 1, config: { url: 'https://elsewhere' } }, null]))), /refused/);
  await assert.rejects(create(fetchSequence(exists(), json([{ id: 'x', config: { url: hookConfig.url } }]))), /refused/);
  await assert.rejects(
    create(fetchSequence(exists(), json([{ id: 9, config: { url: hookConfig.url } }]), json({}, 500))),
    kindOf('unavailable')
  );
});

test('US-34 deleting the hook: no hook ID is already done; any other GitHub answer is an error', async () => {
  assert.deepEqual(await deleteRepositoryWebhook({ accessToken: 't', fullName: 'o/r', hookId: 0, fetchImpl: fetchSequence() }), {
    removed: true,
  });
  await assert.rejects(
    deleteRepositoryWebhook({ accessToken: 't', fullName: 'o/r', hookId: 9, fetchImpl: fetchSequence(json({}, 500)), sleep: noSleep }),
    kindOf('unavailable')
  );
});

test('US-34 webhookView: no hook, no status, another repository, and missing message / time', () => {
  assert.equal(webhookView(null), null);
  assert.equal(webhookView({ webhook: { hookId: 1 } }), null);
  assert.equal(webhookView({ repository: { githubId: 2 }, webhook: { status: 'active', repositoryId: 1 } }), null);
  const view = webhookView({ webhook: { status: 'active' } });
  assert.equal(view.message, '');
  assert.equal(view.updatedAt, null);
});

// ---------------------------------------------------------------- US-34 webhook setup and removal (database)

async function insertConnection(fields) {
  const doc = {
    _id: new mongoose.Types.ObjectId(),
    project: new mongoose.Types.ObjectId(),
    authorizedBy: new mongoose.Types.ObjectId(),
    githubUserId: 9,
    githubLogin: 'octo',
    ...fields,
  };
  await GithubConnection.collection.insertOne(doc);
  return doc;
}

function quietWarnings(t) {
  const env = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development'; // logWarning() only prints outside tests
  const warn = t.mock.method(console, 'warn', () => {});
  t.after(() => {
    process.env.NODE_ENV = env;
  });
  return warn;
}

test('US-34 remove: nothing to remove, a hook of another repository, a shared hook, and a GitHub failure', async (t) => {
  assert.deepEqual(await removeProjectWebhook({ connection: null }), { removed: false, reason: 'no_webhook' });
  assert.deepEqual(await removeProjectWebhook({ connection: { webhook: { hookId: 1 }, repository: {} } }), {
    removed: false,
    reason: 'no_webhook',
  });
  assert.deepEqual(
    await removeProjectWebhook({ connection: { webhook: { hookId: 1, repositoryId: 5 }, repository: { githubId: 6, fullName: 'o/r' } } }),
    { removed: false, reason: 'other_repository' }
  );
  const mine = await insertConnection({ repository: { githubId: 303, fullName: 'o/shared' }, webhook: { hookId: 4 } });
  await insertConnection({ repository: { githubId: 303, fullName: 'o/shared' } });
  assert.deepEqual(await removeProjectWebhook({ connection: mine, accessToken: 't', fetchImpl: fetchSequence() }), {
    removed: false,
    reason: 'shared',
  });

  const warn = quietWarnings(t);
  const alone = { _id: new mongoose.Types.ObjectId(), repository: { githubId: 404, fullName: 'o/alone' }, webhook: { hookId: 4 } };
  const result = await removeProjectWebhook({
    connection: alone,
    accessToken: 't',
    fetchImpl: fetchSequence(json({}, 500)),
    sleep: noSleep,
  });
  assert.equal(result.reason, 'error');
  assert.equal(result.error, 'GitHub unavailable (HTTP 500)');
  assert.equal(warn.mock.callCount(), 1);
});

test('US-34 setup: no connection or repository; moving from another repository takes the old hook off first', async () => {
  assert.equal(await setupProjectWebhook({ connection: null }), null);
  assert.equal(await setupProjectWebhook({ connection: { _id: 'x', repository: {} } }), null);
  const connection = await insertConnection({
    repository: { githubId: 505, fullName: 'o/new', admin: true },
    webhook: { hookId: 7, repositoryId: 504 },
  });
  const fetchImpl = fetchSequence(new Response(null, { status: 204 }), json({ id: 70 }, 201));
  const webhook = await withEnv(WEBHOOK_ENV, () =>
    setupProjectWebhook({
      connection,
      accessToken: 't',
      previousRepository: { githubId: 504, fullName: 'o/old' },
      fetchImpl,
      sleep: noSleep,
    })
  );
  assert.equal(webhook.status, 'active');
  assert.equal(webhook.hookId, 70);
  assert.deepEqual(
    fetchImpl.calls.map((c) => c.method),
    ['DELETE', 'POST']
  );
});

test('US-34 setup outcomes: not configured, not admin, and each GitHub failure gets its own message', async (t) => {
  const connection = await insertConnection({ repository: { githubId: 606, fullName: 'o/six', admin: true } });
  const notConfigured = await withEnv({ GITHUB_WEBHOOK_SECRET: undefined, GITHUB_WEBHOOK_URL: undefined }, () =>
    setupProjectWebhook({ connection, accessToken: 't' })
  );
  assert.equal(notConfigured.status, 'not_configured');
  const notAdmin = await withEnv(WEBHOOK_ENV, () =>
    setupProjectWebhook({ connection: { ...connection, repository: { ...connection.repository, admin: false } }, accessToken: 't' })
  );
  assert.equal(notAdmin.status, 'not_admin');

  quietWarnings(t);
  const outcomes = {};
  for (const [name, answer] of [
    ['notAdmin', json({}, 404)],
    ['rateLimited', json({}, 429, { 'retry-after': '120' })],
    ['unauthorized', json({}, 401)],
    ['failed', json({}, 500)],
  ]) {
    outcomes[name] = await withEnv(WEBHOOK_ENV, () =>
      setupProjectWebhook({ connection, accessToken: 't', fetchImpl: fetchSequence(answer), sleep: noSleep })
    );
  }
  assert.equal(outcomes.notAdmin.status, 'not_admin');
  assert.equal(outcomes.rateLimited.status, 'failed');
  assert.match(outcomes.rateLimited.message, /rate limit/);
  assert.match(outcomes.unauthorized.message, /Re-authorize GitHub/);
  assert.match(outcomes.failed.message, /could not be reached/);
});

test('US-34 setup: if the outcome cannot be saved it is still returned', async (t) => {
  const connection = await insertConnection({ repository: { githubId: 707, fullName: 'o/seven', admin: false } });
  const warn = quietWarnings(t);
  const restore = breakDatabase('GithubConnection');
  try {
    const webhook = await withEnv(WEBHOOK_ENV, () => setupProjectWebhook({ connection, accessToken: 't' }));
    assert.equal(webhook.status, 'not_admin');
  } finally {
    restore();
  }
  assert.match(String(warn.mock.calls[0].arguments[0]), /Could not save the GitHub webhook status/);
});

// ---------------------------------------------------------------- US-37 file helpers

test('US-37 cleanFileName: a long name keeps a short extension, drops a long one, and names without a dot', () => {
  const long = 'a'.repeat(300);
  assert.ok(cleanFileName(`${long}.pdf`).endsWith('.pdf'));
  assert.ok(!cleanFileName(`${long}.${'x'.repeat(30)}`).includes('.'));
  assert.ok(cleanFileName(long).length < 300);
  assert.equal(cleanFileName(undefined), 'file');
});

test('US-37 file storage: no database connection gives 503 on upload; deleting nothing or a missing file is safe', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(mongoose.connection, 'db');
  Object.defineProperty(mongoose.connection, 'db', { configurable: true, get: () => undefined });
  try {
    await assert.rejects(
      storeFileBytes({ buffer: Buffer.from('x'), name: 'x.txt', contentType: 'text/plain' }),
      (error) => error.status === 503
    );
  } finally {
    if (descriptor) Object.defineProperty(mongoose.connection, 'db', descriptor);
    else delete mongoose.connection.db;
  }
  await deleteFileBytes(null);
  await deleteFileBytes(new mongoose.Types.ObjectId()); // GridFS says "not found": swallowed
});

test('US-37 fileView: an uploader that is not populated is shown as nobody', () => {
  const view = fileView({ _id: 'f', project: 'p', name: 'a.txt', size: 1, uploadedBy: owner.user.id, createdAt: new Date() });
  assert.equal(view.uploadedBy, null);
});

// ================================================================ final coverage pass (run 5 -> 100 %)

test('US-32 toRepository: a link that is not text at all falls back to the github.com page of the full name', () => {
  for (const html_url of [42, null, { href: 'https://evil.example' }]) {
    assert.equal(toRepository({ id: 7, full_name: 'acme/site', html_url }).htmlUrl, 'https://github.com/acme/site');
  }
});

test('US-34 removing a webhook whose repository has no GitHub ID skips the "shared" lookup and deletes the hook', async () => {
  const fetchImpl = fetchSequence(new Response(null, { status: 204 }));
  const result = await removeProjectWebhook({
    connection: { _id: new mongoose.Types.ObjectId(), webhook: { hookId: 7 }, repository: { fullName: 'o/no-id' } },
    accessToken: 't',
    fetchImpl,
    sleep: noSleep,
  });
  assert.deepEqual(result, { removed: true });
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(fetchImpl.calls[0].method, 'DELETE');
  assert.match(fetchImpl.calls[0].url, /\/repos\/o\/no-id\/hooks\/7$/);
});
