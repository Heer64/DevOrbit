// [Final fixes] Delete a project: DELETE /api/projects/:id (Owner only, project name typed to confirm).
// Covers the pure rules in lib/projectDeletion.js, the GitHub webhook clean-up paths, the API answers and
// that every record belonging to the project is removed while other projects stay untouched.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import mongoose from 'mongoose';
import { setup, teardown, signup, authed } from './helpers.js';
import { breakDatabase, SIMULATED_FAILURE } from './dbFailure.js';
import Project from '../src/models/Project.js';
import Task from '../src/models/Task.js';
import Milestone from '../src/models/Milestone.js';
import Channel from '../src/models/Channel.js';
import Message from '../src/models/Message.js';
import Activity from '../src/models/Activity.js';
import Invitation from '../src/models/Invitation.js';
import ProjectFile from '../src/models/ProjectFile.js';
import DocPage from '../src/models/DocPage.js';
import GithubConnection from '../src/models/GithubConnection.js';
import WebhookDelivery from '../src/models/WebhookDelivery.js';
import {
  CONFIRM_NAME_MESSAGE,
  OWNER_ONLY_DELETE_MESSAGE,
  checkProjectDeletion,
  membersToNotify,
  removeGithubWebhookForProject,
} from '../src/lib/projectDeletion.js';
import { fileBytesExist } from '../src/lib/projectFiles.js';

const GENERIC_500 = 'Something went wrong. Please try again.';
const NAME = 'Doomed Project';

let app;
let owner, admin, contributor, outsider;
let projectId, keptProjectId;

const as = (account) => authed(app, account.token);
const remove = (account, id, body) => as(account).delete(`/api/projects/${id}`).send(body);

async function createProject(name) {
  const res = await as(owner).post('/api/projects').send({ name, visibility: 'Private' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const id = res.body.project._id;
  for (const [account, role] of [[admin, 'Admin'], [contributor, 'Contributor']]) {
    const added = await as(owner).post(`/api/projects/${id}/members`).send({ identifier: account.user.username, role });
    assert.equal(added.status, 201, JSON.stringify(added.body));
  }
  return id;
}

// Fills a project with one record of most kinds (through the API where possible).
async function fill(id) {
  assert.equal((await as(owner).post(`/api/projects/${id}/tasks`).send({ title: 'Write tests' })).status, 201);
  assert.equal((await as(owner).post(`/api/projects/${id}/milestones`).send({ title: 'Beta' })).status, 201);
  const channels = await as(owner).get(`/api/projects/${id}/channels`);
  const channelId = channels.body.channels[0]._id;
  assert.equal((await as(owner).post(`/api/projects/${id}/channels/${channelId}/messages`).send({ body: 'Hello team' })).status, 201);
  assert.equal((await as(owner).post(`/api/projects/${id}/docs`).send({ title: 'Readme', content: '# Hi' })).status, 201);
  const uploaded = await request(app)
    .post(`/api/projects/${id}/files`)
    .set('Authorization', `Bearer ${owner.token}`)
    .attach('file', Buffer.from('meeting notes'), { filename: 'notes.txt', contentType: 'text/plain' });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
  assert.equal((await as(owner).post(`/api/projects/${id}/invitations`).send({ identifier: outsider.user.username })).status, 201);
}

before(async () => {
  ({ app } = await setup());
  [owner, admin, contributor, outsider] = await Promise.all(
    ['Dora Owner', 'Abe Admin', 'Cy Contributor', 'Otto Outsider'].map((name) => signup(app, name))
  );
  projectId = await createProject(NAME);
  keptProjectId = await createProject('Kept Project');
  await fill(projectId);
  await fill(keptProjectId);
});

after(teardown);

// ---- Pure rules ----------------------------------------------------------------------------------

test('rules: only the Owner may delete', () => {
  for (const role of ['Admin', 'Contributor', 'Viewer', null, undefined]) {
    assert.deepEqual(checkProjectDeletion(role, NAME, NAME), { ok: false, status: 403, message: OWNER_ONLY_DELETE_MESSAGE });
  }
  assert.deepEqual(checkProjectDeletion('Owner', NAME, NAME), { ok: true });
});

test('rules: the typed name must match (outer spaces ignored)', () => {
  assert.deepEqual(checkProjectDeletion('Owner', NAME, `  ${NAME} `), { ok: true });
  for (const typed of [undefined, null, 42, '', 'doomed project', 'Doomed']) {
    assert.deepEqual(checkProjectDeletion('Owner', NAME, typed), { ok: false, status: 400, message: CONFIRM_NAME_MESSAGE });
  }
  // A project without a name (old data) is confirmed with an empty string.
  assert.deepEqual(checkProjectDeletion('Owner', undefined, ''), { ok: true });
});

test('rules: every member except the person deleting is told, once each', () => {
  const members = [
    { user: 'owner1', role: 'Owner' },
    { user: { _id: 'admin1' }, role: 'Admin' },
    { user: 'admin1', role: 'Admin' },
    { user: null, role: 'Viewer' },
    null,
  ];
  assert.deepEqual(membersToNotify(members, 'owner1'), ['admin1']);
  assert.deepEqual(membersToNotify(undefined, 'owner1'), []);
});

test('github: nothing to do without a webhook or a readable token', async () => {
  let calls = 0;
  const removeHook = async () => { calls += 1; return { removed: true }; };
  assert.deepEqual(await removeGithubWebhookForProject(null, { remove: removeHook }), { attempted: false, reason: 'no_webhook' });
  assert.deepEqual(await removeGithubWebhookForProject({ webhook: { hookId: null } }, { remove: removeHook }), { attempted: false, reason: 'no_webhook' });
  assert.deepEqual(await removeGithubWebhookForProject({ webhook: { hookId: 5 } }, { remove: removeHook }), { attempted: false, reason: 'no_token' });
  const unreadable = await removeGithubWebhookForProject(
    { webhook: { hookId: 5 }, encryptedToken: 'x' },
    { decrypt: () => { throw new Error('bad key'); }, remove: removeHook }
  );
  assert.deepEqual(unreadable, { attempted: false, reason: 'no_token' });
  assert.equal(calls, 0);
});

test('github: the webhook is removed with the decrypted token; failures never throw', async () => {
  const connection = { webhook: { hookId: 5 }, encryptedToken: 'cipher' };
  const decrypt = (value) => `token-for-${value}`;
  let seen = null;
  const done = await removeGithubWebhookForProject(connection, {
    decrypt,
    remove: async (args) => { seen = args; return { removed: true }; },
  });
  assert.deepEqual(done, { attempted: true, removed: true, reason: undefined });
  assert.equal(seen.accessToken, 'token-for-cipher');
  assert.equal(seen.connection, connection);

  const shared = await removeGithubWebhookForProject(connection, { decrypt, remove: async () => ({ removed: false, reason: 'shared' }) });
  assert.deepEqual(shared, { attempted: true, removed: false, reason: 'shared' });
  const empty = await removeGithubWebhookForProject(connection, { decrypt, remove: async () => undefined });
  assert.deepEqual(empty, { attempted: true, removed: false, reason: undefined });
  const failed = await removeGithubWebhookForProject(connection, { decrypt, remove: async () => { throw new Error('network'); } });
  assert.deepEqual(failed, { attempted: true, removed: false, reason: 'error' });
});

// ---- API ------------------------------------------------------------------------------------------

test('needs sign-in, a valid id and an existing project', async () => {
  assert.equal((await request(app).delete(`/api/projects/${projectId}`).send({ confirmName: NAME })).status, 401);
  assert.equal((await remove(owner, 'not-an-id', { confirmName: NAME })).status, 400);
  assert.equal((await remove(owner, new mongoose.Types.ObjectId().toString(), { confirmName: NAME })).status, 404);
});

test('non-members, Contributors and Admins cannot delete', async () => {
  assert.equal((await remove(outsider, projectId, { confirmName: NAME })).status, 403);
  for (const account of [contributor, admin]) {
    const res = await remove(account, projectId, { confirmName: NAME });
    assert.equal(res.status, 403);
    assert.equal(res.body.message, OWNER_ONLY_DELETE_MESSAGE);
  }
  assert.ok(await Project.exists({ _id: projectId }));
});

test('the Owner must type the project name', async () => {
  for (const body of [{}, { confirmName: 'doomed project' }, { confirmName: 'Something else' }]) {
    const res = await remove(owner, projectId, body);
    assert.equal(res.status, 400);
    assert.equal(res.body.message, CONFIRM_NAME_MESSAGE);
  }
  assert.ok(await Project.exists({ _id: projectId }));
});

test('a database failure answers the generic 500 and deletes nothing', async () => {
  const log = console.error;
  console.error = () => {};
  const restore = breakDatabase('Project');
  let res;
  try {
    res = await remove(owner, projectId, { confirmName: NAME });
  } finally {
    restore();
    console.error = log;
  }
  assert.equal(res.status, 500);
  assert.equal(res.body.message, GENERIC_500);
  assert.ok(!JSON.stringify(res.body).includes(SIMULATED_FAILURE));
  assert.ok(await Project.exists({ _id: projectId }));
});

test('a project that disappears between the checks answers 404', async () => {
  // The first Project query (loading it) works; the delete then finds nothing, as if another tab deleted it first.
  const restore = breakDatabase('Project', { skip: 1, mode: 'missing' });
  let res;
  try {
    res = await remove(owner, projectId, { confirmName: NAME });
  } finally {
    restore();
  }
  assert.equal(res.status, 404);
  assert.ok(await Project.exists({ _id: projectId }));
});

test('the Owner deletes the project and everything in it; other projects stay', async () => {
  // A GitHub connection with a webhook whose token cannot be read: removed without calling GitHub.
  await GithubConnection.create({
    project: projectId,
    authorizedBy: owner.user.id,
    githubUserId: 7,
    githubLogin: 'dora',
    encryptedToken: 'not-a-real-ciphertext',
    status: 'connected',
    webhook: { status: 'active', hookId: 99, repositoryId: 42 },
  });
  await WebhookDelivery.create({ deliveryId: 'del-1', event: 'push', projects: [projectId, keptProjectId] });
  const files = await ProjectFile.find({ project: projectId }).lean();
  assert.equal(files.length, 1);

  const res = await remove(owner, projectId, { confirmName: NAME });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.deleted, true);
  assert.equal(res.body.projectId, projectId);
  assert.equal(res.body.removed.tasks, 1);
  assert.equal(res.body.removed.files, 1);
  assert.equal(res.body.removed.githubConnections, 1);
  assert.ok(res.body.removed.messages >= 1);
  assert.ok(res.body.removed.activity >= 1);

  assert.equal(await Project.exists({ _id: projectId }), null);
  for (const Model of [Task, Milestone, Channel, Message, Activity, Invitation, ProjectFile, DocPage, GithubConnection]) {
    assert.equal(await Model.countDocuments({ project: projectId }), 0, `${Model.modelName} left behind`);
  }
  assert.equal(await fileBytesExist(files[0].storageId), false);
  const delivery = await WebhookDelivery.findOne({ deliveryId: 'del-1' }).lean();
  assert.deepEqual(delivery.projects.map(String), [keptProjectId]);

  // The other project is untouched.
  assert.ok(await Project.exists({ _id: keptProjectId }));
  assert.equal(await Task.countDocuments({ project: keptProjectId }), 1);
  assert.equal(await ProjectFile.countDocuments({ project: keptProjectId }), 1);

  // It is gone for everyone, and from the Owner's list.
  assert.equal((await as(owner).get(`/api/projects/${projectId}`)).status, 404);
  assert.equal((await as(admin).get(`/api/projects/${projectId}/tasks`)).status, 404);
  const mine = await as(owner).get('/api/projects');
  assert.ok(!mine.body.projects.some((p) => p._id === projectId));
  // Deleting again: 404.
  assert.equal((await remove(owner, projectId, { confirmName: NAME })).status, 404);
});
