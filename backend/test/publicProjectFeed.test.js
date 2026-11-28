// [Sprint 7 · Auth: Public feed] Public project feed, end to end against the API (lib/publicProjectFeed.js has the rules).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { setup, teardown, signup, authed } from './helpers.js';
import Activity from '../src/models/Activity.js';
import GithubConnection from '../src/models/GithubConnection.js';

let app;
let owner;
let casey;
let publicId;
let privateId;
let channelId;

const as = (account) => authed(app, account.token);
const feed = (id, query = '') => `/api/public/projects/${id}/feed${query}`;

before(async () => {
  ({ app } = await setup());
  [owner, casey] = await Promise.all([signup(app, 'Olivia Owner'), signup(app, 'Casey Contributor')]);

  const pub = await as(owner)
    .post('/api/projects')
    .send({ name: 'Open Garden', description: 'Gardening app', domain: 'Community', visibility: 'Public' });
  publicId = pub.body.project._id;
  const priv = await as(owner)
    .post('/api/projects')
    .send({ name: 'Secret Lab', description: 'Private', domain: 'Community', visibility: 'Private' });
  privateId = priv.body.project._id;

  await as(owner).post(`/api/projects/${publicId}/members`).send({ identifier: casey.user.username, role: 'Contributor' });

  // A task that is created and finished, and one that only moves to In progress.
  const done = await as(owner).post(`/api/projects/${publicId}/tasks`).send({ title: 'Secret task title' });
  assert.equal(done.status, 201, JSON.stringify(done.body));
  await as(owner).patch(`/api/projects/${publicId}/tasks/${done.body.task._id}`).send({ status: 'Done' });
  const moving = await as(owner).post(`/api/projects/${publicId}/tasks`).send({ title: 'Another hidden title' });
  await as(owner).patch(`/api/projects/${publicId}/tasks/${moving.body.task._id}`).send({ status: 'In progress' });

  // A chat message (members only).
  const channels = await as(owner).get(`/api/projects/${publicId}/channels`);
  channelId = channels.body.channels?.[0]?._id;
  if (channelId) await as(owner).post(`/api/projects/${publicId}/channels/${channelId}/messages`).send({ body: 'Secret chat message' });

  // A milestone.
  await as(owner).post(`/api/projects/${publicId}/milestones`).send({ title: 'Public beta' });
});

after(teardown);

test('a visitor (no login) gets the public feed, newest first', async () => {
  const res = await request(app).get(feed(publicId));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.headers['cache-control'], 'no-store');
  const types = res.body.feed.map((entry) => entry.type);
  assert.ok(types.includes('project.created'), types.join());
  assert.ok(types.includes('member.added'), types.join());
  assert.ok(types.includes('milestone.created'), types.join());
  assert.ok(types.includes('task.created'), types.join());
  assert.ok(types.includes('task.status_changed'), types.join());
  const times = res.body.feed.map((entry) => new Date(entry.createdAt).getTime());
  assert.deepEqual(
    times,
    [...times].sort((a, b) => b - a)
  );
});

test('task titles, chat messages, emails, usernames and IDs are never in the public feed', async () => {
  const res = await request(app).get(feed(publicId, '?limit=50'));
  const text = JSON.stringify(res.body);
  for (const hidden of [
    'Secret task title',
    'Another hidden title',
    'Secret chat message',
    owner.email,
    casey.email,
    `"${owner.user.username}"`,
    owner.user.id,
    'message.posted',
  ]) {
    assert.ok(!text.includes(hidden), `"${hidden}" leaked: ${text}`);
  }
  const done = res.body.feed.filter((entry) => entry.type === 'task.status_changed');
  assert.deepEqual(
    done.map((entry) => entry.summary),
    ['completed a task']
  ); // the In progress move is not shown
  assert.ok(res.body.feed.every((entry) => entry.actor === 'Olivia Owner' || entry.actor === 'Casey Contributor'));
});

test('a Private project has no public feed (404, same as a missing project); bad IDs answer 400', async () => {
  const priv = await request(app).get(feed(privateId));
  assert.equal(priv.status, 404);
  assert.equal(priv.body.message, 'This project is not public or does not exist.');
  assert.equal((await request(app).get(feed('0123456789abcdef01234567'))).status, 404);
  assert.equal((await request(app).get(feed('not-an-id'))).status, 400);
  // A member of the Private project gets the same answer: this is the public feed only.
  assert.equal((await as(owner).get(feed(privateId))).status, 404);
});

test('paging with limit and nextBefore; a bad before date answers 400', async () => {
  const first = await request(app).get(feed(publicId, '?limit=2'));
  assert.equal(first.body.feed.length, 2);
  assert.ok(first.body.nextBefore);
  const second = await request(app).get(feed(publicId, `?limit=2&before=${encodeURIComponent(first.body.nextBefore)}`));
  assert.equal(second.status, 200);
  const firstIds = new Set(first.body.feed.map((entry) => entry._id));
  assert.ok(second.body.feed.every((entry) => !firstIds.has(entry._id)));
  assert.equal((await request(app).get(feed(publicId, '?before=yesterday-ish'))).status, 400);
});

test('GitHub events: titles and links for a public repository, generic for a private one', async () => {
  await GithubConnection.create({
    project: publicId,
    authorizedBy: owner.user.id,
    githubUserId: 7,
    githubLogin: 'heer64',
    encryptedToken: 'x',
    repository: {
      githubId: 42,
      name: 'devorbit',
      fullName: 'heer64/devorbit',
      owner: 'heer64',
      private: false,
      htmlUrl: 'https://github.com/heer64/devorbit',
      githubUserId: 7,
      connectedBy: owner.user.id,
    },
  });
  // Written straight to the collection (the webhook pipeline is tested in githubWebhook.test.js).
  await Activity.create({
    project: publicId,
    actor: null,
    type: 'github.commit',
    summary: 'pushed commit "Add garden map" to main',
    targetType: 'github',
    meta: { author: 'heer64', url: 'https://github.com/heer64/devorbit/commit/abc1234' },
  });

  const open = (await request(app).get(feed(publicId))).body.feed.find((entry) => entry.type === 'github.commit');
  assert.deepEqual(
    [open.actor, open.summary, open.url],
    ['heer64', 'pushed commit "Add garden map" to main', 'https://github.com/heer64/devorbit/commit/abc1234']
  );

  await GithubConnection.updateOne({ project: publicId }, { $set: { 'repository.private': true } });
  const hidden = (await request(app).get(feed(publicId))).body.feed.find((entry) => entry.type === 'github.commit');
  assert.deepEqual([hidden.summary, hidden.url], ['pushed a commit', null]);
});

test('the public router still has no write routes on the feed', async () => {
  for (const method of ['post', 'patch', 'put', 'delete']) {
    assert.equal((await request(app)[method](feed(publicId)).send({})).status, 404, method);
  }
});

test('the members Activity tab is unchanged: it still shows everything, members only', async () => {
  const members = await as(owner).get(`/api/projects/${publicId}/activity?limit=100`);
  assert.equal(members.status, 200);
  assert.ok(JSON.stringify(members.body).includes('Secret task title'));
  const stranger = await signup(app, 'Sam Stranger');
  assert.equal((await as(stranger).get(`/api/projects/${publicId}/activity`)).status, 403);
});
