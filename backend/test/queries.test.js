// [Sprint 7 · Auth: Queries] Project Queries, end to end against the API (lib/queryRules.js has the rules).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { setup, teardown, signup, authed } from './helpers.js';
import Notification from '../src/models/Notification.js';
import Project from '../src/models/Project.js';
import ProjectQuery from '../src/models/ProjectQuery.js';
import { QUERY_HOURLY_LIMIT, QUERY_MAX_REPLIES, QUERY_OPEN_LIMIT } from '../src/lib/queryRules.js';

let app;
let owner;
let admin;
let contributor;
let viewer;
let asker;
let stranger;
let publicId;
let privateId;

const as = (account) => authed(app, account.token);
const queries = (id, rest = '') => `/api/projects/${id}/queries${rest}`;

async function ask(account, body = 'Is this project still looking for help?', id = publicId) {
  return as(account).post(queries(id)).send({ body });
}

before(async () => {
  ({ app } = await setup());
  [owner, admin, contributor, viewer, asker, stranger] = await Promise.all([
    signup(app, 'Olivia Owner'),
    signup(app, 'Adam Admin'),
    signup(app, 'Casey Contributor'),
    signup(app, 'Vera Viewer'),
    signup(app, 'Asha Asker'),
    signup(app, 'Sam Stranger'),
  ]);
  const pub = await as(owner)
    .post('/api/projects')
    .send({ name: 'Open Garden', description: 'Gardening app', domain: 'Community', visibility: 'Public' });
  publicId = pub.body.project._id;
  const priv = await as(owner)
    .post('/api/projects')
    .send({ name: 'Secret Lab', description: 'Private', domain: 'Community', visibility: 'Private' });
  privateId = priv.body.project._id;
  for (const [account, role] of [
    [admin, 'Admin'],
    [contributor, 'Contributor'],
    [viewer, 'Viewer'],
  ]) {
    const added = await as(owner).post(`/api/projects/${publicId}/members`).send({ identifier: account.user.username, role });
    assert.equal(added.status, 201, JSON.stringify(added.body));
  }
});

after(teardown);

// ------------------------------------------------------------------------------- asking

test('a logged-in non-member asks a Public project a question', async () => {
  const res = await ask(asker, '  Which stack do you use?  ');
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.query.body, 'Which stack do you use?');
  assert.equal(res.body.query.status, 'open');
  assert.equal(res.body.query.mine, true);
  assert.equal(res.body.query.replyCount, 0);
});

test('login is required', async () => {
  assert.equal((await request(app).post(queries(publicId)).send({ body: 'hi' })).status, 401);
  assert.equal((await request(app).get(queries(publicId))).status, 401);
});

test('members cannot ask (they use the project chat): 409 already_member', async () => {
  for (const account of [owner, contributor, viewer]) {
    const res = await ask(account);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, 'already_member');
  }
});

test('Private projects cannot receive queries, and their list is closed to non-members', async () => {
  const res = await ask(asker, 'Hello?', privateId);
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'not_public');
  assert.equal((await as(asker).get(queries(privateId))).status, 403);
});

test('empty and too-long questions answer 400; bad IDs 400; missing project 404', async () => {
  assert.equal((await ask(asker, '   ')).status, 400);
  assert.equal((await ask(asker, 'x'.repeat(1001))).status, 400);
  assert.equal((await as(asker).post(queries('nope')).send({ body: 'x' })).status, 400);
  assert.equal((await as(asker).post(queries('0123456789abcdef01234567')).send({ body: 'x' })).status, 404);
});

test('members who can answer get a "Project query" notification; Viewers and the asker do not', async () => {
  const before = await Notification.countDocuments({ type: 'query' });
  const res = await ask(asker, 'Do you need a designer?');
  const recipients = (await Notification.find({ type: 'query', targetId: res.body.query._id }).lean())
    .map((n) => String(n.recipient))
    .sort();
  assert.deepEqual(recipients, [owner.user.id, admin.user.id, contributor.user.id].sort());
  assert.equal(await Notification.countDocuments({ type: 'query' }), before + 3);
  const note = await Notification.findOne({ type: 'query', recipient: owner.user.id, targetId: res.body.query._id }).lean();
  assert.equal(note.link, `/project/${publicId}?tab=queries&query=${res.body.query._id}`);
  assert.equal(note.summary, 'asked a question about Open Garden');
});

// ------------------------------------------------------------------------------- reading

test('every member sees every query; the asker sees only their own; others see none', async () => {
  await ask(stranger, 'Is the repo open source?');
  const forOwner = await as(owner).get(queries(publicId));
  assert.equal(forOwner.status, 200);
  assert.equal(forOwner.body.role, 'Owner');
  assert.equal(forOwner.body.canAnswer, true);
  assert.equal(forOwner.body.canAsk, false);
  const bodies = forOwner.body.queries.map((q) => q.body);
  assert.ok(bodies.includes('Is the repo open source?'));
  assert.ok(bodies.includes('Which stack do you use?'));

  const forViewer = await as(viewer).get(queries(publicId));
  assert.equal(forViewer.body.queries.length, forOwner.body.queries.length);
  assert.equal(forViewer.body.canAnswer, false);

  const forAsker = await as(asker).get(queries(publicId));
  assert.ok(forAsker.body.queries.every((q) => q.mine));
  assert.ok(!forAsker.body.queries.some((q) => q.body === 'Is the repo open source?'));
  assert.equal(forAsker.body.canAsk, true);

  const outsider = await signup(app, 'Olly Outsider');
  assert.deepEqual((await as(outsider).get(queries(publicId))).body.queries, []);
});

test('members see the asker with username (to open their profile); askers never see member usernames', async () => {
  const forOwner = await as(owner).get(queries(publicId));
  const mine = forOwner.body.queries.find((q) => q.body === 'Which stack do you use?');
  assert.equal(mine.author.username, asker.user.username);
  const forAsker = await as(asker).get(queries(publicId));
  assert.ok(!JSON.stringify(forAsker.body).includes(owner.email));
});

test('?status filters open / answered; a bad filter answers 400', async () => {
  assert.ok((await as(owner).get(queries(publicId, '?status=open'))).body.queries.every((q) => q.status === 'open'));
  assert.equal((await as(owner).get(queries(publicId, '?status=deleted'))).status, 400);
});

// ------------------------------------------------------------------------------- replies

test('a Contributor answers; the asker is notified and sees the team reply', async () => {
  const ana = await signup(app, 'Ana Asker'); // fresh accounts below keep the spam limits out of the way
  const { query } = (await ask(ana, 'How often do you meet?')).body;
  const reply = await as(contributor)
    .post(queries(publicId, `/${query._id}/replies`))
    .send({ body: 'Every Friday.' });
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  assert.equal(reply.body.query.replyCount, 1);
  assert.equal(reply.body.query.replies[0].fromTeam, true);

  const note = await Notification.findOne({ type: 'query_reply', recipient: ana.user.id, targetId: query._id }).lean();
  assert.ok(note, 'asker notified');
  assert.equal(note.link, `/discover/${publicId}?tab=queries&query=${query._id}`);
  // The asker is not a member, but personal notifications still reach them.
  const list = await as(ana).get('/api/notifications');
  assert.ok(list.body.notifications.some((n) => n.type === 'query_reply'));

  const forAsker = (await as(ana).get(queries(publicId))).body.queries.find((q) => q._id === query._id);
  assert.deepEqual(
    forAsker.replies.map((r) => [r.body, r.fromTeam, r.author]),
    [['Every Friday.', true, { name: 'Casey Contributor' }]]
  );
});

test('Viewers and strangers cannot reply (403 / 404)', async () => {
  const dev = await signup(app, 'Dev Docs');
  const { query } = (await ask(dev, 'Can I help with docs?')).body;
  assert.equal(
    (
      await as(viewer)
        .post(queries(publicId, `/${query._id}/replies`))
        .send({ body: 'Hi' })
    ).status,
    403
  );
  assert.equal(
    (
      await as(stranger)
        .post(queries(publicId, `/${query._id}/replies`))
        .send({ body: 'Hi' })
    ).status,
    404
  );
  assert.equal((await as(owner).post(queries(publicId, '/0123456789abcdef01234567/replies')).send({ body: 'Hi' })).status, 404);
  assert.equal(
    (
      await as(owner)
        .post(queries(publicId, `/${query._id}/replies`))
        .send({ body: '  ' })
    ).status,
    400
  );
});

test('marking answered, and a follow-up from the asker reopens it and notifies the team', async () => {
  const { query } = (await ask(stranger, 'Is there a roadmap?')).body;
  await as(owner)
    .post(queries(publicId, `/${query._id}/replies`))
    .send({ body: 'Yes, in Docs.' });
  const marked = await as(admin)
    .patch(queries(publicId, `/${query._id}`))
    .send({ status: 'answered' });
  assert.equal(marked.status, 200);
  assert.equal(marked.body.query.status, 'answered');
  assert.equal(marked.body.query.answeredBy.name, 'Adam Admin');

  const followUp = await as(stranger)
    .post(queries(publicId, `/${query._id}/replies`))
    .send({ body: 'Where in Docs exactly?' });
  assert.equal(followUp.status, 201);
  assert.equal(followUp.body.query.status, 'open');
  assert.equal(followUp.body.query.answeredBy, null);
  const teamNotes = await Notification.countDocuments({
    type: 'query',
    targetId: query._id,
    summary: 'followed up on a query about Open Garden',
  });
  assert.equal(teamNotes, 3);

  assert.equal(
    (
      await as(stranger)
        .patch(queries(publicId, `/${query._id}`))
        .send({ status: 'answered' })
    ).body.query.status,
    'answered'
  );
  assert.equal(
    (
      await as(viewer)
        .patch(queries(publicId, `/${query._id}`))
        .send({ status: 'open' })
    ).status,
    403
  );
  assert.equal(
    (
      await as(owner)
        .patch(queries(publicId, `/${query._id}`))
        .send({ status: 'closed' })
    ).status,
    400
  );
});

test('a query cannot be read or changed through another project', async () => {
  const cross = await signup(app, 'Cara Cross');
  const { query } = (await ask(cross, 'Cross-project check')).body;
  const other = await as(owner).post('/api/projects').send({ name: 'Other', description: '', domain: 'Community', visibility: 'Public' });
  assert.equal(
    (
      await as(owner)
        .post(queries(other.body.project._id, `/${query._id}/replies`))
        .send({ body: 'x' })
    ).status,
    404
  );
  assert.equal(
    (
      await as(owner)
        .patch(queries(other.body.project._id, `/${query._id}`))
        .send({ status: 'answered' })
    ).status,
    404
  );
});

test('a query has at most 50 replies (409 after that)', async () => {
  const { query } = (await ask(stranger, 'Long thread')).body;
  const replies = Array.from({ length: QUERY_MAX_REPLIES }, () => ({
    author: owner.user.id,
    body: 'x',
    fromTeam: true,
    createdAt: new Date(),
  }));
  await ProjectQuery.updateOne({ _id: query._id }, { $set: { replies } });
  const res = await as(owner)
    .post(queries(publicId, `/${query._id}/replies`))
    .send({ body: 'one more' });
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'too_many_replies');
});

test('if the project turns Private, the asker loses access; members keep it', async () => {
  const project = await as(owner)
    .post('/api/projects')
    .send({ name: 'Turns Private', description: '', domain: 'Community', visibility: 'Public' });
  const id = project.body.project._id;
  const tara = await signup(app, 'Tara Turn');
  const { query } = (await ask(tara, 'Still open?', id)).body;
  await Project.updateOne({ _id: id }, { $set: { visibility: 'Private' } });
  assert.equal((await as(tara).get(queries(id))).status, 403);
  assert.equal(
    (
      await as(tara)
        .post(queries(id, `/${query._id}/replies`))
        .send({ body: 'hello?' })
    ).status,
    404
  );
  assert.equal((await as(owner).get(queries(id))).body.queries.length, 1);
});

// ------------------------------------------------------------------------------- spam limits

test(`at most ${QUERY_OPEN_LIMIT} open queries per person per project (429 too_many_open)`, async () => {
  const project = await as(owner)
    .post('/api/projects')
    .send({ name: 'Open Limit', description: '', domain: 'Community', visibility: 'Public' });
  const id = project.body.project._id;
  const person = await signup(app, 'Paula Person');
  for (let i = 0; i < QUERY_OPEN_LIMIT; i += 1) assert.equal((await ask(person, `Q${i}`, id)).status, 201);
  const res = await ask(person, 'One too many', id);
  assert.equal(res.status, 429);
  assert.equal(res.body.code, 'too_many_open');
});

test(`at most ${QUERY_HOURLY_LIMIT} new queries per person per hour (429 rate_limited)`, async () => {
  const person = await signup(app, 'Rita Rapid');
  const ids = [];
  for (let i = 0; i < QUERY_HOURLY_LIMIT; i += 1) {
    const project = await as(owner)
      .post('/api/projects')
      .send({ name: `Rate ${i}`, description: '', domain: 'Community', visibility: 'Public' });
    ids.push(project.body.project._id);
    assert.equal((await ask(person, `Q${i}`, project.body.project._id)).status, 201);
  }
  const res = await ask(person, 'Too fast', ids[0]);
  assert.equal(res.status, 429);
  assert.equal(res.body.code, 'rate_limited');
});
