// [Sprint 7 · Auth: GitHub ID] GitHub ID + repository link on the public project page and in the members' project
// answer, end to end against the API (lib/projectGithubIdentity.js has the rules).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { setup, teardown, signup, authed } from './helpers.js';
import GithubConnection from '../src/models/GithubConnection.js';
import User from '../src/models/User.js';

let app;
let owner;
let casey;
let projectId;

const as = (account) => authed(app, account.token);
const page = (id) => `/api/public/projects/${id}`;

async function connect({ status = 'connected', privateRepo = false, withRepo = true } = {}) {
  await GithubConnection.deleteMany({ project: projectId });
  await GithubConnection.create({
    project: projectId,
    authorizedBy: owner.user.id,
    githubUserId: 7,
    githubLogin: 'heer64',
    encryptedToken: status === 'disconnected' ? undefined : 'not-a-real-ciphertext',
    status,
    repository: withRepo
      ? {
          githubId: 42,
          name: 'devorbit',
          fullName: 'heer64/devorbit',
          owner: 'heer64',
          private: privateRepo,
          htmlUrl: 'https://github.com/heer64/devorbit',
          githubUserId: 7,
          connectedBy: owner.user.id,
        }
      : null,
  });
}

before(async () => {
  ({ app } = await setup());
  [owner, casey] = await Promise.all([signup(app, 'Olivia Owner'), signup(app, 'Casey Contributor')]);
  const created = await as(owner)
    .post('/api/projects')
    .send({ name: 'Open Garden', description: 'Gardening app', domain: 'Community', visibility: 'Public' });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  projectId = created.body.project._id;
  await as(owner).post(`/api/projects/${projectId}/members`).send({ identifier: casey.user.username, role: 'Contributor' });
});

beforeEach(async () => {
  await GithubConnection.deleteMany({});
  await User.updateOne({ _id: owner.user.id }, { $set: { githubUrl: '', profileDiscoverable: true } });
});

after(teardown);

test('no GitHub connection and no profile link: the page has no github key (no broken link)', async () => {
  const res = await request(app).get(page(projectId));
  assert.equal(res.status, 200);
  assert.equal(res.body.project.github, undefined);
});

test('a connected repository: visitors see the GitHub ID and the repository link', async () => {
  await connect();
  const res = await request(app).get(page(projectId));
  assert.deepEqual(res.body.project.github, {
    login: 'heer64',
    profileUrl: 'https://github.com/heer64',
    source: 'connection',
    repository: { name: 'devorbit', fullName: 'heer64/devorbit', private: false, url: 'https://github.com/heer64/devorbit' },
  });
});

test('the GitHub token and connection internals never reach the public page', async () => {
  await connect();
  const text = JSON.stringify((await request(app).get(page(projectId))).body);
  for (const hidden of ['not-a-real-ciphertext', 'encryptedToken', 'githubUserId', 'authorizedBy', 'connectedBy', owner.user.id]) {
    assert.ok(!text.includes(hidden), hidden);
  }
});

test('a repository private on GitHub: visitors see the name with private: true but no link; members get the link', async () => {
  await connect({ privateRepo: true });
  const visitor = await request(app).get(page(projectId));
  assert.deepEqual(visitor.body.project.github.repository, { name: 'devorbit', fullName: 'heer64/devorbit', private: true, url: null });

  const member = await as(casey).get(`/api/projects/${projectId}`);
  assert.equal(member.status, 200);
  assert.equal(member.body.github.repository.url, 'https://github.com/heer64/devorbit');
});

test('after a disconnect the GitHub ID and repository are no longer shown', async () => {
  await connect({ status: 'disconnected' });
  assert.equal((await request(app).get(page(projectId))).body.project.github, undefined);
});

test("no connection: the Owner's GitHub profile link is used for the GitHub ID", async () => {
  await as(owner).patch('/api/profile/me').send({ githubUrl: 'https://github.com/olivia-owner' });
  const res = await request(app).get(page(projectId));
  assert.deepEqual(res.body.project.github, {
    login: 'olivia-owner',
    profileUrl: 'https://github.com/olivia-owner',
    source: 'owner_profile',
    repository: null,
  });
});

test("the Owner's profile link is not used when the Owner turned off collaborator search", async () => {
  await User.updateOne({ _id: owner.user.id }, { $set: { githubUrl: 'https://github.com/olivia-owner', profileDiscoverable: false } });
  assert.equal((await request(app).get(page(projectId))).body.project.github, undefined);
});

test('a non-GitHub profile link never becomes a GitHub ID', async () => {
  await User.updateOne({ _id: owner.user.id }, { $set: { githubUrl: 'https://evil.example/olivia' } });
  assert.equal((await request(app).get(page(projectId))).body.project.github, undefined);
});

test('members get github in GET /api/projects/:id (null when there is nothing to show)', async () => {
  const none = await as(owner).get(`/api/projects/${projectId}`);
  assert.equal(none.body.github, null);
  await connect();
  const res = await as(owner).get(`/api/projects/${projectId}`);
  assert.equal(res.body.github.login, 'heer64');
  assert.equal(res.body.github.repository.fullName, 'heer64/devorbit');
});

test('the US-46 fields are unchanged next to github', async () => {
  await connect();
  const { project } = (await request(app).get(page(projectId))).body;
  assert.deepEqual(Object.keys(project).sort(), ['_id', 'description', 'domain', 'github', 'memberNames', 'name', 'status']);
  assert.deepEqual(project.memberNames, ['Olivia Owner', 'Casey Contributor']);
});
