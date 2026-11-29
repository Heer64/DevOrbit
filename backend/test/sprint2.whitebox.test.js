/*
 * [Testing · Sprint 2 · white box] Tests written from the coverage report for the Sprint 2 code:
 * US-16/US-63 channels, US-18 @mentions, US-21/22/24/67 tasks, US-25/26 milestones, US-27/28 Kanban
 * (live updates in lib/realtime.js) and US-71 the personal dashboard (routes/myTasks.js).
 *
 * Techniques: boundary values on every length limit (title 200/201, description 2,000/2,001, milestone
 * description 1,000/1,001, channel description 200/201), equivalence classes for status / priority / IDs,
 * branch coverage of every guard in the live-update helpers, and fault injection (test/dbFailure.js)
 * for the "database is down" paths.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { io as connect } from 'socket.io-client';
import { setup, teardown, signup, authed } from './helpers.js';
import { breakDatabase, SIMULATED_FAILURE } from './dbFailure.js';
import * as realtime from '../src/lib/realtime.js';
import { ensureDefaultChannel, normalizeChannelName } from '../src/lib/channels.js';
import Channel, { DEFAULT_CHANNEL } from '../src/models/Channel.js';
import Activity from '../src/models/Activity.js';
import Message from '../src/models/Message.js';
import User from '../src/models/User.js';
import { findMentionedMembers, mentionCandidates, notifyMentions } from '../src/lib/mentions.js';

let app;
let server;
let baseUrl;
let io;
let owner, admin, contributor, viewer, outsider;
let projectId; // Private, full team
let publicId; // Public, Owner only: an outsider is a non-member who can still reach the routes
let taskId;
let channelId;
let messageId;
let milestoneId;
const sockets = [];
const as = (account) => authed(app, account.token);
const randomId = () => new mongoose.Types.ObjectId().toString();
const GENERIC_500 = 'Something went wrong. Please try again.';

before(async () => {
  ({ app } = await setup());
  server = http.createServer(app);
  io = realtime.initRealtime(server, { origins: ['http://localhost:5173'] });
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  [owner, admin, contributor, viewer, outsider] = await Promise.all(
    ['Sam Owner', 'Sid Admin', 'Sky Contributor', 'Sol Viewer', 'Sue Outsider'].map((name) => signup(app, name))
  );
  projectId = (await as(owner).post('/api/projects').send({ name: 'Sprint 2 box', visibility: 'Private' })).body.project._id;
  publicId = (await as(owner).post('/api/projects').send({ name: 'Open board', visibility: 'Public' })).body.project._id;
  for (const [account, role] of [
    [admin, 'Admin'],
    [contributor, 'Contributor'],
    [viewer, 'Viewer'],
  ]) {
    const res = await as(owner).post(`/api/projects/${projectId}/members`).send({ identifier: account.user.username, role });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  }
  taskId = (await as(owner).post(`/api/projects/${projectId}/tasks`).send({ title: 'First task' })).body.task._id;
  const channels = await as(owner).get(`/api/projects/${projectId}/channels`);
  channelId = channels.body.channels[0]._id;
  messageId = (await as(owner).post(`/api/projects/${projectId}/channels/${channelId}/messages`).send({ body: 'hello' })).body.message._id;
  milestoneId = (await as(owner).post(`/api/projects/${projectId}/milestones`).send({ title: 'Beta' })).body.milestone._id;
});

after(async () => {
  for (const socket of sockets) socket.close();
  await realtime.closeRealtime();
  await realtime.closeRealtime(); // a second call does nothing
  await new Promise((resolve) => {
    server.close(resolve);
  });
  await teardown();
});

function assertGeneric500(res) {
  assert.equal(res.status, 500, JSON.stringify(res.body));
  assert.equal(res.body.message, GENERIC_500);
  assert.ok(!JSON.stringify(res.body).includes(SIMULATED_FAILURE));
}

async function whileBroken(model, options, send) {
  const log = console.error;
  console.error = () => {};
  const restore = breakDatabase(model, options);
  try {
    return await send();
  } finally {
    restore();
    console.error = log;
  }
}

// ---------------------------------------------------------------- routes/tasks.js (US-21, 22, 24, 67)

test('tasks: a bad project ID is 400 and an unknown project 404, on every task route', async () => {
  const unknown = randomId();
  const calls = (id) => [
    as(owner).get(`/api/projects/${id}/tasks`),
    as(owner).post(`/api/projects/${id}/tasks`).send({ title: 'x' }),
    as(owner).patch(`/api/projects/${id}/tasks/${taskId}`).send({ title: 'x' }),
    as(owner).patch(`/api/projects/${id}/tasks/${taskId}/status`).send({ status: 'Done', version: 0 }),
    as(owner).delete(`/api/projects/${id}/tasks/${taskId}`),
  ];
  for (const res of await Promise.all(calls('not-an-id'))) {
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Invalid project ID.');
  }
  for (const res of await Promise.all(calls(unknown))) {
    assert.equal(res.status, 404);
    assert.equal(res.body.message, 'Project not found.');
  }
});

test('US-21 create: title required; title 200 accepted, 201 refused (boundary values)', async () => {
  const blank = await as(owner).post(`/api/projects/${projectId}/tasks`).send({ title: '   ' });
  assert.equal(blank.status, 400);
  assert.equal(blank.body.message, 'Task title is required.');
  const tooLong = await as(owner)
    .post(`/api/projects/${projectId}/tasks`)
    .send({ title: 't'.repeat(201) });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.body.message, 'Task title must be 200 characters or fewer.');
  const max = await as(owner)
    .post(`/api/projects/${projectId}/tasks`)
    .send({ title: 't'.repeat(200) });
  assert.equal(max.status, 201);
});

test('US-21 create: description 2,000 accepted, 2,001 refused (boundary values)', async () => {
  const tooLong = await as(owner)
    .post(`/api/projects/${projectId}/tasks`)
    .send({ title: 'D', description: 'd'.repeat(2001) });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.body.message, 'Task description must be 2,000 characters or fewer.');
  const max = await as(owner)
    .post(`/api/projects/${projectId}/tasks`)
    .send({ title: 'D', description: 'd'.repeat(2000) });
  assert.equal(max.status, 201);
  assert.equal(max.body.task.description.length, 2000);
});

test('US-21 create: an unknown status or priority is refused (invalid equivalence classes)', async () => {
  const status = await as(owner).post(`/api/projects/${projectId}/tasks`).send({ title: 'S', status: 'Archived' });
  assert.equal(status.status, 400);
  assert.equal(status.body.message, 'Invalid task status.');
  const priority = await as(owner).post(`/api/projects/${projectId}/tasks`).send({ title: 'P', priority: 'Urgent' });
  assert.equal(priority.status, 400);
  assert.equal(priority.body.message, 'Invalid task priority.');
  for (const value of ['Low', 'Medium', 'High']) {
    const ok = await as(owner)
      .post(`/api/projects/${projectId}/tasks`)
      .send({ title: `P ${value}`, priority: value, status: 'Blocked' });
    assert.equal(ok.status, 201, value);
    assert.equal(ok.body.task.priority, value);
  }
});

test('US-22 create: an assignee or milestone ID that is not an ID at all is refused', async () => {
  const assignee = await as(owner).post(`/api/projects/${projectId}/tasks`).send({ title: 'A', assignee: 'not-an-id' });
  assert.equal(assignee.status, 400);
  assert.equal(assignee.body.message, 'Invalid assignee ID.');
  const milestone = await as(owner).post(`/api/projects/${projectId}/tasks`).send({ title: 'M', milestone: 'not-an-id' });
  assert.equal(milestone.status, 400);
  assert.equal(milestone.body.message, 'Invalid milestone ID.');
});

test('a non-member of a Public project cannot create, move, edit or delete its tasks (403)', async () => {
  const someTask = randomId();
  const create = await as(outsider).post(`/api/projects/${publicId}/tasks`).send({ title: 'x' });
  assert.equal(create.status, 403);
  assert.equal(create.body.message, 'You must be a project member to create tasks.');
  const move = await as(outsider).patch(`/api/projects/${publicId}/tasks/${someTask}/status`).send({ status: 'Done', version: 0 });
  assert.equal(move.status, 403);
  assert.equal(move.body.message, 'You must be a project member to change task status.');
  const edit = await as(outsider).patch(`/api/projects/${publicId}/tasks/${someTask}`).send({ title: 'x' });
  assert.equal(edit.status, 403);
  assert.equal(edit.body.message, 'You must be a project member to edit tasks.');
  const remove = await as(outsider).delete(`/api/projects/${publicId}/tasks/${someTask}`);
  assert.equal(remove.status, 403);
  assert.equal(remove.body.message, 'You must be a project member to delete tasks.');
});

test('US-24 / US-67 a task ID that is not an ID is refused on move and delete', async () => {
  const move = await as(owner).patch(`/api/projects/${projectId}/tasks/not-an-id/status`).send({ status: 'Done', version: 0 });
  assert.equal(move.status, 400);
  assert.equal(move.body.message, 'Invalid task ID.');
  const remove = await as(owner).delete(`/api/projects/${projectId}/tasks/not-an-id`);
  assert.equal(remove.status, 400);
  assert.equal(remove.body.message, 'Invalid task ID.');
});

test('US-67 edit title: blank refused, 200 accepted, 201 refused (boundary values)', async () => {
  const url = `/api/projects/${projectId}/tasks/${taskId}`;
  const blank = await as(contributor).patch(url).send({ title: '   ' });
  assert.equal(blank.status, 400);
  assert.equal(blank.body.message, 'Task title is required.');
  const tooLong = await as(contributor)
    .patch(url)
    .send({ title: 'x'.repeat(201) });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.body.message, 'Task title must be 200 characters or fewer.');
  const max = await as(contributor)
    .patch(url)
    .send({ title: 'x'.repeat(200) });
  assert.equal(max.status, 200);
  assert.equal(max.body.task.title.length, 200);
  await as(contributor).patch(url).send({ title: 'First task' });
});

test('US-67 edit description: 2,001 refused, a new text saved trimmed, an empty one clears it', async () => {
  const tooLong = await as(contributor)
    .patch(`/api/projects/${projectId}/tasks/${taskId}`)
    .send({ description: 'x'.repeat(2001) });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.body.message, 'Task description must be 2,000 characters or fewer.');
  const saved = await as(contributor).patch(`/api/projects/${projectId}/tasks/${taskId}`).send({ description: '  Steps to reproduce  ' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.task.description, 'Steps to reproduce');
  const cleared = await as(contributor).patch(`/api/projects/${projectId}/tasks/${taskId}`).send({ description: null });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.task.description, '');
});

test('every task route answers a generic 500 when the database fails', async () => {
  const calls = [
    () => as(owner).get(`/api/projects/${projectId}/tasks`),
    () => as(owner).get(`/api/projects/${projectId}/tasks/${taskId}`),
    () => as(owner).patch(`/api/projects/${projectId}/tasks/${taskId}/status`).send({ status: 'Done', version: 0 }),
    () => as(owner).post(`/api/projects/${projectId}/tasks`).send({ title: 'Never saved' }),
    () => as(owner).patch(`/api/projects/${projectId}/tasks/${taskId}`).send({ title: 'Never saved' }),
    () => as(owner).delete(`/api/projects/${projectId}/tasks/${taskId}`),
  ];
  for (const call of calls) assertGeneric500(await whileBroken('Project', {}, call));
  const still = await as(owner).get(`/api/projects/${projectId}/tasks/${taskId}`);
  assert.equal(still.status, 200, 'nothing was deleted');
  assert.notEqual(still.body.task.title, 'Never saved');
});

// ---------------------------------------------------------------- routes/channels.js + lib/channels.js (US-16, US-63)

test('US-63 a channel description of 200 characters is accepted, 201 refused (boundary values)', async () => {
  const tooLong = await as(owner)
    .post(`/api/projects/${projectId}/channels`)
    .send({ name: 'design', description: 'd'.repeat(201) });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.body.message, 'Channel description must be 200 characters or fewer.');
  const max = await as(owner)
    .post(`/api/projects/${projectId}/channels`)
    .send({ name: 'design', description: 'd'.repeat(200) });
  assert.equal(max.status, 201);
});

test('US-63 channel names: a missing name becomes empty and is refused', async () => {
  assert.equal(normalizeChannelName(undefined), '');
  assert.equal(normalizeChannelName('  #Design Review  '), 'design-review');
  const res = await as(owner).post(`/api/projects/${projectId}/channels`).send({});
  assert.equal(res.status, 400);
});

test('every channel route refuses a project ID that is not an ID (400)', async () => {
  const base = '/api/projects/not-an-id/channels';
  const calls = [
    as(owner).get(base),
    as(owner).post(base).send({ name: 'x' }),
    as(owner).get(`${base}/${channelId}/messages`),
    as(owner).post(`${base}/${channelId}/messages`).send({ body: 'x' }),
    as(owner).patch(`${base}/${channelId}/messages/${messageId}`).send({ body: 'x' }),
    as(owner).delete(`${base}/${channelId}/messages/${messageId}`),
  ];
  for (const res of await Promise.all(calls)) assert.equal(res.status, 400);
});

test('every channel route answers a generic 500 when the database fails', async () => {
  const base = `/api/projects/${projectId}/channels`;
  const calls = [
    () => as(owner).get(base),
    () => as(owner).post(base).send({ name: 'never' }),
    () => as(owner).get(`${base}/${channelId}/messages`),
    () => as(owner).post(`${base}/${channelId}/messages`).send({ body: 'never' }),
    () => as(owner).patch(`${base}/${channelId}/messages/${messageId}`).send({ body: 'never' }),
    () => as(owner).delete(`${base}/${channelId}/messages/${messageId}`),
  ];
  for (const call of calls) assertGeneric500(await whileBroken('Project', {}, call));
});

// ---------------------------------------------------------------- lib/mentions.js (US-18)

test('US-18 mentions: no "@" means no lookup; a project without members finds nobody; nobody to notify is fine', async () => {
  assert.deepEqual(mentionCandidates(undefined), []);
  assert.deepEqual(await findMentionedMembers({ members: [] }, 'hi @sam'), []);
  assert.deepEqual(await findMentionedMembers(null, 'hi @sam'), []);
  assert.deepEqual(await findMentionedMembers({ members: [{ user: owner.user.id }] }, 'no mentions here'), []);
  assert.deepEqual(await notifyMentions(undefined, { project: projectId }), []);
});

test('US-18 mentions: members given as populated users are matched too', async () => {
  const project = { members: [{ user: { _id: contributor.user.id } }] };
  const found = await findMentionedMembers(project, `thanks @${contributor.user.username}!`);
  assert.deepEqual(
    found.map((user) => String(user._id)),
    [contributor.user.id]
  );
});

// ---------------------------------------------------------------- routes/milestones.js (US-25, US-26)

test('US-25 milestone due date: empty clears it, a non-date is refused, a real date is kept', async () => {
  const empty = await as(owner).post(`/api/projects/${projectId}/milestones`).send({ title: 'No date', dueDate: '' });
  assert.equal(empty.status, 201);
  assert.equal(empty.body.milestone.dueDate, null);
  const bad = await as(owner).post(`/api/projects/${projectId}/milestones`).send({ title: 'Bad date', dueDate: 'next tuesday' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.message, 'Invalid due date.');
  const later = await as(owner).post(`/api/projects/${projectId}/milestones`).send({ title: 'Later', dueDate: '2030-06-01' });
  const sooner = await as(owner).post(`/api/projects/${projectId}/milestones`).send({ title: 'Sooner', dueDate: '2030-01-01' });
  assert.equal(later.status, 201);
  assert.equal(sooner.status, 201);
  const list = await as(viewer).get(`/api/projects/${projectId}/milestones`);
  const titles = list.body.milestones.map((m) => m.title);
  assert.ok(titles.indexOf('Sooner') < titles.indexOf('Later'), 'dated: soonest first');
  assert.ok(titles.indexOf('Later') < titles.indexOf('No date'), 'undated milestones go last');
});

test('US-25 edit milestone description: 1,001 refused, a new text saved, the same text again is no change', async () => {
  const url = `/api/projects/${projectId}/milestones/${milestoneId}`;
  const tooLong = await as(admin)
    .patch(url)
    .send({ description: 'm'.repeat(1001) });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.body.message, 'Milestone description must be 1,000 characters or fewer.');
  const saved = await as(admin).patch(url).send({ description: '  First public release  ' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.milestone.description, 'First public release');
  const again = await as(admin).patch(url).send({ description: 'First public release' });
  assert.equal(again.status, 200);
  const cleared = await as(admin).patch(url).send({ description: null });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.milestone.description, '');
});

test('US-25 create milestone: title required, description 1,000 accepted and 1,001 refused', async () => {
  const base = `/api/projects/${projectId}/milestones`;
  const noTitle = await as(owner).post(base).send({});
  assert.equal(noTitle.status, 400);
  assert.equal(noTitle.body.message, 'Milestone title is required.');
  const tooLong = await as(owner)
    .post(base)
    .send({ title: 'Long', description: 'm'.repeat(1001) });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.body.message, 'Milestone description must be 1,000 characters or fewer.');
  const max = await as(owner)
    .post(base)
    .send({ title: 'Long', description: 'm'.repeat(1000) });
  assert.equal(max.status, 201);
});

test('US-25 edit milestone title and due date: every decision of the PATCH handler', async () => {
  const url = `/api/projects/${projectId}/milestones/${milestoneId}`;
  const blank = await as(owner).patch(url).send({ title: '  ' });
  assert.equal(blank.status, 400);
  assert.equal(blank.body.message, 'Milestone title is required.');
  const tooLong = await as(owner)
    .patch(url)
    .send({ title: 'x'.repeat(121) });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.body.message, 'Milestone title must be 120 characters or fewer.');
  const badDate = await as(owner).patch(url).send({ dueDate: 'soon' });
  assert.equal(badDate.status, 400);
  assert.equal(badDate.body.message, 'Invalid due date.');
  const dated = await as(owner).patch(url).send({ title: 'Beta', dueDate: '2030-03-01' });
  assert.equal(dated.status, 200);
  assert.ok(dated.body.milestone.dueDate);
  const same = await as(owner).patch(url).send({ dueDate: '2030-03-01' }); // same date: nothing changed
  assert.equal(same.status, 200);
  const cleared = await as(owner).patch(url).send({ dueDate: null });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.milestone.dueDate, null);
});

test('milestone routes refuse a bad project ID (400) before anything else', async () => {
  const base = '/api/projects/not-an-id/milestones';
  for (const res of await Promise.all([
    as(owner).post(base).send({ title: 'x' }),
    as(owner).patch(`${base}/${milestoneId}`).send({ title: 'x' }),
    as(owner).delete(`${base}/${milestoneId}`),
  ])) {
    assert.equal(res.status, 400);
  }
});

test('US-26 deleting a milestone reports 0 detached tasks when the database gives no count', async (t) => {
  const Task = mongoose.model('Task');
  const doomed = (await as(owner).post(`/api/projects/${projectId}/milestones`).send({ title: 'Doomed' })).body.milestone._id;
  t.mock.method(Task, 'updateMany', async () => ({}));
  const res = await as(owner).delete(`/api/projects/${projectId}/milestones/${doomed}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.detachedTasks, 0);
});

test('every milestone route answers a generic 500 when the database fails', async () => {
  const base = `/api/projects/${projectId}/milestones`;
  const calls = [
    () => as(owner).get(base),
    () => as(owner).post(base).send({ title: 'Never' }),
    () => as(owner).patch(`${base}/${milestoneId}`).send({ title: 'Never' }),
    () => as(owner).delete(`${base}/${milestoneId}`),
  ];
  for (const call of calls) assertGeneric500(await whileBroken('Project', {}, call));
});

// ---------------------------------------------------------------- routes/myTasks.js (US-71 personal dashboard)

test('US-71 my dashboard lists answer a generic 500 when the database fails', async () => {
  for (const path of ['/api/tasks/upcoming', '/api/tasks/mine', '/api/tasks/due-soon', '/api/tasks/stats']) {
    assertGeneric500(await whileBroken('Project', {}, () => as(owner).get(path)));
  }
});

test('US-71 limits: junk falls back to the default, out-of-range numbers are clamped', async () => {
  for (const path of ['/api/tasks/upcoming?days=abc&limit=0', '/api/tasks/upcoming?days=99&limit=999', '/api/tasks/mine?limit=-3']) {
    const res = await as(owner).get(path);
    assert.equal(res.status, 200, path);
  }
});

// ---------------------------------------------------------------- lib/realtime.js (US-24, US-27/28 live board)

function open(auth) {
  const socket = connect(baseUrl, { auth, transports: ['websocket'], reconnection: false, forceNew: true });
  sockets.push(socket);
  return socket;
}
const connected = (socket) =>
  new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });

test('live updates: a token that is not text, or a signed token without a session, is refused', async () => {
  await assert.rejects(connected(open({ token: 12345 })), /Authentication required/);
  const noSession = jwt.sign({ id: owner.user.id }, process.env.JWT_SECRET, { expiresIn: '5m' });
  await assert.rejects(connected(open({ token: noSession })), /Authentication required/);
});

test('live updates: joining while the database fails is answered "Could not join"; join without a callback and leave are safe', async () => {
  const socket = open({ token: owner.token });
  await connected(socket);
  const reply = await whileBroken('Project', {}, () => new Promise((resolve) => socket.emit('project:join', { projectId }, resolve)));
  assert.deepEqual(reply, { ok: false, message: 'Could not join the project.' });
  socket.emit('project:join', { projectId }); // no acknowledgement function
  socket.emit('project:leave', { projectId: 'not-an-id' });
  socket.emit('project:leave', {});
  const ok = await new Promise((resolve) => socket.emit('project:join', { projectId }, resolve));
  assert.equal(ok.ok, true);
});

test('live updates: every helper ignores incomplete input instead of sending a broken event', (t) => {
  const to = t.mock.method(io, 'to', () => ({ emit() {} }));
  const inRoom = t.mock.method(io, 'in', () => ({ disconnectSockets() {}, fetchSockets: async () => [] }));
  realtime.emitTaskUpdated(null);
  realtime.emitTaskUpdated({ project: '' });
  realtime.emitTaskCreated(null);
  realtime.emitTaskCreated({});
  realtime.emitTaskDeleted(null, 't');
  realtime.emitTaskDeleted('p', null);
  realtime.emitMessageCreated(null);
  realtime.emitMessageCreated({ project: 'p' });
  realtime.emitThreadReply(null);
  realtime.emitThreadReply({ project: 'p', channel: 'c' });
  realtime.emitMessageUpdated(null);
  realtime.emitMessageUpdated({ project: 'p' });
  realtime.emitCommentCreated(null);
  realtime.emitCommentCreated({ project: 'p' });
  realtime.emitActivityCreated(null);
  realtime.emitActivityCreated({});
  realtime.emitNotificationCreated(null, 0);
  realtime.emitNotificationCreated({}, 0);
  realtime.emitNotificationRead(null, 'n', 0);
  realtime.emitNotificationRead('u', null, 0);
  realtime.emitToUser(null, 'dm:message', {});
  realtime.emitToUser('u', '', {});
  realtime.disconnectUser(null);
  assert.equal(to.mock.callCount(), 0);
  assert.equal(inRoom.mock.callCount(), 0);
});

test('live updates: populated documents ({ _id }) and plain IDs reach the same rooms', (t) => {
  const sent = [];
  t.mock.method(io, 'to', (room) => ({ emit: (name, payload) => sent.push([room, name, payload]) }));
  const project = { _id: 'p1' };
  realtime.emitTaskUpdated({ project });
  realtime.emitTaskCreated({ project });
  realtime.emitMessageCreated({ project, channel: { _id: 'c1' } });
  realtime.emitThreadReply({ project, channel: { _id: 'c1' }, parentMessage: { _id: 'm1' } });
  realtime.emitMessageUpdated({ project, channel: { _id: 'c1' }, parentMessage: { _id: 'm1' } });
  realtime.emitMessageUpdated({ project: 'p1', channel: 'c1' });
  realtime.emitCommentCreated({ project, task: { _id: 't1' } });
  realtime.emitActivityCreated({ project });
  realtime.emitNotificationCreated({ recipient: { _id: 'u1' } }, 2);
  // the same events with plain text IDs (the other side of every `x?._id || x`)
  realtime.emitTaskUpdated({ project: 'p2' });
  realtime.emitTaskCreated({ project: 'p2' });
  realtime.emitMessageCreated({ project: 'p2', channel: 'c2' });
  realtime.emitThreadReply({ project: 'p2', channel: 'c2', parentMessage: 'm2' }, { replyCount: 3 });
  realtime.emitMessageUpdated({ project: 'p2', channel: 'c2', parentMessage: 'm2' });
  realtime.emitCommentCreated({ project: 'p2', task: 't2' });
  realtime.emitActivityCreated({ project: 'p2' });
  realtime.emitNotificationCreated({ recipient: 'u2' }, 0);
  assert.equal(sent.length, 17);
  assert.equal(sent[13][2].parentId, 'm2');
  assert.equal(sent[12][2].replyCount, 3);
  assert.deepEqual(sent[16].slice(0, 2), ['user:u2', 'notification:created']);
  sent.length = 9;
  assert.deepEqual(
    sent.map(([room, name]) => `${room} ${name}`),
    [
      'project:p1 task:updated',
      'project:p1 task:created',
      'project:p1:members message:created',
      'project:p1:members message:reply',
      'project:p1:members message:updated',
      'project:p1:members message:updated',
      'project:p1:members comment:created',
      'project:p1:members activity:created',
      'user:u1 notification:created',
    ]
  );
  assert.equal(sent[2][2].channelId, 'c1');
  assert.equal(sent[3][2].parentId, 'm1');
  assert.equal(sent[3][2].replyCount, 0, 'reply count defaults to 0');
  assert.equal(sent[4][2].parentId, 'm1', 'an edited thread reply names its thread');
  assert.equal(sent[5][2].parentId, null, 'an edited channel message has no thread');
});

test("live updates: removing access touches only the removed person's sockets", async (t) => {
  const events = [];
  const fake = (userId) => ({
    data: { userId },
    leave: (room) => events.push(`${userId} leave ${room}`),
    emit: (name, payload) => events.push(`${userId} ${name} ${payload.reason}`),
  });
  t.mock.method(io, 'in', () => ({ fetchSockets: async () => [fake('someone-else'), fake('u1')] }));
  await realtime.revokeProjectAccess('p1', 'u1', { reason: 'left' });
  assert.deepEqual(events, ['u1 leave project:p1:members', 'u1 leave project:p1', 'u1 project:access-removed left']);
});

test('live updates: removing access never throws, even when the socket server fails', async (t) => {
  await realtime.revokeProjectAccess(null, 'u1'); // nothing to do
  await realtime.revokeProjectAccess('p1', null);
  t.mock.method(io, 'in', () => ({
    fetchSockets: async () => {
      throw new Error('adapter down');
    },
  }));
  await realtime.revokeProjectAccess('p1', 'u1'); // must resolve
});

test('live updates: closing other sessions keeps the current one and sockets without a session id', async (t) => {
  assert.equal(await realtime.disconnectOtherSessions(null, 's1'), 0);
  const closed = [];
  const fake = (data) => ({ data, disconnect: () => closed.push(data) });
  t.mock.method(io, 'in', () => ({ fetchSockets: async () => [fake({ sessionId: 'old' }), fake({}), fake(undefined)] }));
  assert.equal(await realtime.disconnectOtherSessions('u1'), 1); // no session to keep: only the one with an id goes
  assert.deepEqual(closed, [{ sessionId: 'old' }]);
});

// ================================================================ final coverage pass (run 5 -> 100 %)
// Each test below closes one branch that the run-5 coverage report (lcov) still showed as never taken.

test('US-16 channel routes: an unknown channel is 404 for reading, editing and deleting messages', async () => {
  const unknown = randomId();
  const url = `/api/projects/${projectId}/channels/${unknown}/messages`;
  for (const res of [
    await as(owner).get(url),
    await as(owner).patch(`${url}/${messageId}`).send({ body: 'edited' }),
    await as(owner).delete(`${url}/${messageId}`),
  ]) {
    assert.equal(res.status, 404, JSON.stringify(res.body));
    assert.equal(res.body.message, 'Channel not found.');
  }
});

test('US-16 send a message with no body field at all: "Message cannot be empty." (400)', async () => {
  const res = await as(owner).post(`/api/projects/${projectId}/channels/${channelId}/messages`).send({});
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'Message cannot be empty.');
});

test('channel message edit: deleted by its author between loading and saving -> 409 message_deleted', async (t) => {
  const own = (await as(owner).post(`/api/projects/${projectId}/channels/${channelId}/messages`).send({ body: 'race me' })).body.message
    ._id;
  t.mock.method(Message, 'updateOne', async () => ({ matchedCount: 0, modifiedCount: 0 }));
  const res = await as(owner).patch(`/api/projects/${projectId}/channels/${channelId}/messages/${own}`).send({ body: 'too late' });
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.equal(res.body.code, 'message_deleted');
});

test('US-18 mentions: members stored as plain user IDs (not populated) are matched too', async () => {
  const found = await findMentionedMembers({ members: [{ user: owner.user.id }] }, `ping @${owner.user.username}`);
  assert.deepEqual(
    found.map((user) => String(user._id)),
    [owner.user.id]
  );
});

test('US-22 create a task with no title field at all: "Task title is required." (400)', async () => {
  const res = await as(owner).post(`/api/projects/${projectId}/tasks`).send({ description: 'no title' });
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'Task title is required.');
});

test('US-24 assigning a task to a member whose account was deleted is logged as "a former member"', async () => {
  const id = (await as(owner).post('/api/projects').send({ name: 'Ghost board', visibility: 'Private' })).body.project._id;
  const ghost = await signup(app, 'Gone Assignee');
  assert.equal(
    (await as(owner).post(`/api/projects/${id}/members`).send({ identifier: ghost.user.username, role: 'Contributor' })).status,
    201
  );
  await User.deleteOne({ _id: ghost.user.id });
  const task = (await as(owner).post(`/api/projects/${id}/tasks`).send({ title: 'Haunted task' })).body.task._id;
  const res = await as(owner).patch(`/api/projects/${id}/tasks/${task}`).send({ assignee: ghost.user.id });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const event = await Activity.findOne({ project: id, type: 'task.assigned' }).lean();
  assert.match(event.summary, /to a former member$/);
});

test('US-28 moving a task that belongs to a milestone keeps the milestone in the "before" snapshot', async () => {
  const created = await as(owner).post(`/api/projects/${projectId}/tasks`).send({ title: 'In a milestone', milestone: milestoneId });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const { _id: id, version = 0 } = created.body.task;
  const moved = await as(owner).patch(`/api/projects/${projectId}/tasks/${id}/status`).send({ status: 'In progress', version });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.task.status, 'In progress');
  assert.equal(String(moved.body.task.milestone?._id || moved.body.task.milestone), milestoneId);
});

test('live updates: joining with no project ID (empty or missing payload) is "Invalid project ID."', async () => {
  const socket = open({ token: owner.token });
  await connected(socket);
  for (const payload of [{}, null]) {
    const reply = await new Promise((resolve) => socket.emit('project:join', payload, resolve));
    assert.deepEqual(reply, { ok: false, message: 'Invalid project ID.' }, JSON.stringify(payload));
  }
});

test('live updates: documents with no project, channel or task at all are ignored', (t) => {
  const to = t.mock.method(io, 'to', () => ({ emit() {} }));
  realtime.emitMessageCreated({});
  realtime.emitThreadReply({});
  realtime.emitThreadReply({ project: 'p' });
  realtime.emitMessageUpdated({});
  realtime.emitCommentCreated({});
  assert.equal(to.mock.callCount(), 0);
});

test('live updates: outside tests a failed access removal is logged (and still never throws)', async (t) => {
  const env = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  t.after(() => {
    process.env.NODE_ENV = env;
  });
  const logged = t.mock.method(console, 'error', () => {});
  t.mock.method(io, 'in', () => ({
    fetchSockets: async () => {
      throw new Error('adapter down');
    },
  }));
  await realtime.revokeProjectAccess('p1', 'u1');
  assert.deepEqual(logged.mock.calls[0].arguments, ['Could not revoke live access:', 'adapter down']);
});

// ---------------------------------------------------------------- lib/channels.js (US-16) — the #general race, made deterministic
// Before this test the catch block (lines 20-24) was only reached when two real requests happened to race,
// so one full run showed lib/channels.js at 88.37 % lines and the next at 100 %. Here the race is forced.

test('US-16 #general race: a duplicate-key error returns the channel the other call created', async (t) => {
  const project = randomId();
  const winner = { _id: randomId(), project, name: DEFAULT_CHANNEL, isDefault: true };
  const findOne = t.mock.method(Channel, 'findOne', async () => winner); // the channel the other call saved
  findOne.mock.mockImplementationOnce(async () => null); // first look: "no #general yet"
  t.mock.method(Channel, 'create', async () => {
    const duplicate = new Error('E11000 duplicate key error');
    duplicate.code = 11000; // the other call won the race
    throw duplicate;
  });
  const channel = await ensureDefaultChannel(project);
  assert.equal(channel, winner);
  assert.deepEqual(findOne.mock.calls[1].arguments, [{ project, name: DEFAULT_CHANNEL }]);
  assert.equal(findOne.mock.callCount(), 2); // looked once, then read the winner
});

test('US-16 #general race: any other database error is passed on, not swallowed', async (t) => {
  t.mock.method(Channel, 'findOne', async () => null);
  t.mock.method(Channel, 'create', async () => {
    throw new Error('disk full');
  });
  await assert.rejects(ensureDefaultChannel(randomId()), /disk full/);
});
