/*
 * [Testing · Sprint 3 · white box · Batch 2] Tests written from the Sprint 3 LCOV report (after Batch 1).
 * Scope: US-10/11 invitations, US-12 join requests, US-17 threads, US-20 task comments, US-29 Activity Feed,
 * US-30 notifications, US-35/36 decisions.
 *
 * Every test calls the REAL route or library function. Techniques:
 *   - negative paths and missing input (`?? ''`, `|| ''` fallbacks)
 *   - authorization: a non-member is stopped before any decision is read or changed
 *   - fault injection with test/dbFailure.js for the `catch (error) { return next(error); }` paths
 *   - "record vanished between two reads" with breakDatabase(..., { mode: 'missing' })
 *   - two narrow stubs of ONE model static (always restored in finally) where a real race cannot be
 *     scheduled deterministically: Invitation.exists (two invites at the same moment) and
 *     Message.findOneAndUpdate (the thread parent's counter update returns nothing)
 *
 * No production code is changed. Paths that cannot be reached are listed in README-sprint3-whitebox-batch2.md.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';
import { setup, teardown, signup, authed } from './helpers.js';
import { breakDatabase, SIMULATED_FAILURE } from './dbFailure.js';
import * as realtime from '../src/lib/realtime.js';
import { quote, logActivity } from '../src/lib/activity.js';
import { decisionLinkView } from '../src/lib/decisions.js';
import { createNotification, createPersonalNotification } from '../src/lib/notifications.js';
import Activity from '../src/models/Activity.js';
import Decision from '../src/models/Decision.js';
import Invitation from '../src/models/Invitation.js';
import JoinRequest from '../src/models/JoinRequest.js';
import Message from '../src/models/Message.js';
import Notification from '../src/models/Notification.js';
import Project from '../src/models/Project.js';
import TaskComment from '../src/models/TaskComment.js';
import User from '../src/models/User.js';

let app;
let server;
let io;
let owner, admin, contributor, viewer, outsider;
let projectId; // Private, full team
let publicId; // Public, Owner only: outsiders can send join requests
let taskId;
let channelId;

const as = (account) => authed(app, account.token);
const randomId = () => new mongoose.Types.ObjectId().toString();
const GENERIC_500 = 'Something went wrong. Please try again.';
const DECISION_DATE = '2026-10-20';
const decisions = (id = projectId) => `/api/projects/${id}/decisions`;

before(async () => {
  ({ app } = await setup());
  // Live delivery must be "active" for the publish() paths in lib/notifications.js. No port is opened.
  server = http.createServer(app);
  io = realtime.initRealtime(server, { origins: ['http://localhost:5173'] });

  [owner, admin, contributor, viewer, outsider] = await Promise.all(
    ['Bea Owner', 'Ben Admin', 'Bo Contributor', 'Bix Viewer', 'Bru Outsider'].map((name) => signup(app, name))
  );
  projectId = (await as(owner).post('/api/projects').send({ name: 'Sprint 3 batch 2', visibility: 'Private' })).body.project._id;
  publicId = (await as(owner).post('/api/projects').send({ name: 'Batch 2 public', visibility: 'Public' })).body.project._id;
  for (const [account, role] of [
    [admin, 'Admin'],
    [contributor, 'Contributor'],
    [viewer, 'Viewer'],
  ]) {
    const res = await as(owner).post(`/api/projects/${projectId}/members`).send({ identifier: account.user.username, role });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  }
  taskId = (await as(owner).post(`/api/projects/${projectId}/tasks`).send({ title: 'Batch 2 task' })).body.task._id;
  channelId = (await as(owner).get(`/api/projects/${projectId}/channels`)).body.channels[0]._id;
});

after(async () => {
  await realtime.closeRealtime();
  await new Promise((resolve) => {
    server.close(() => resolve());
  });
  await teardown();
});

function assertGeneric500(res) {
  assert.equal(res.status, 500, JSON.stringify(res.body));
  assert.equal(res.body.message, GENERIC_500);
  // The internal error text must never reach the client.
  assert.ok(!JSON.stringify(res.body).includes(SIMULATED_FAILURE));
}

// Runs send() while one model's database calls fail, silencing the app's console.error for that request only.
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

// Replaces one static of a Mongoose model for the duration of fn, and always puts the original back.
async function withStatic(model, key, replacement, fn) {
  const hadOwn = Object.prototype.hasOwnProperty.call(model, key);
  const original = model[key];
  model[key] = replacement;
  try {
    return await fn();
  } finally {
    if (hadOwn) model[key] = original;
    else delete model[key];
  }
}

// Records io.to(room).emit(name, payload) calls without sending anything. Restored by t.mock at the end of the test.
function captureEmits(t) {
  const emitted = [];
  t.mock.method(io, 'to', (room) => ({
    emit: (name, payload) => {
      emitted.push({ room, name, payload });
    },
  }));
  return emitted;
}

async function newDecision(account = owner, extra = {}) {
  const res = await as(account)
    .post(decisions())
    .send({ title: 'Batch 2 decision', description: 'Why we chose it.', participants: [owner.user.id], date: DECISION_DATE, ...extra });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.decision;
}

const updatedCount = (decisionId) => Activity.countDocuments({ type: 'decision.updated', targetId: decisionId });

// ======================================================================= lib/activity.js (US-29)

test('lib/activity quote(): empty, undefined and null text all become an empty quoted string', () => {
  // line 7: the `|| ''` fallback
  assert.equal(quote(''), '""');
  assert.equal(quote(undefined), '""');
  assert.equal(quote(null), '""');
  assert.equal(quote('  Ship it  '), '"Ship it"');
});

test('lib/activity logActivity(): if the saved event cannot be re-read, the unpopulated saved copy is broadcast', async (t) => {
  // line 77: `event || saved.toObject()`
  const emitted = captureEmits(t);
  const targetId = randomId();
  // Activity hit 1 = create (real save), hit 2 = findById after the save -> null
  const saved = await whileBroken('Activity', { skip: 1, mode: 'missing' }, () =>
    logActivity({
      project: projectId,
      actor: owner.user.id,
      type: 'decision.created',
      summary: 'recorded decision "Fallback broadcast"',
      targetType: 'decision',
      targetId,
      targetLabel: 'Fallback broadcast',
    })
  );

  assert.ok(saved, 'logActivity still returns the saved event');
  assert.ok(await Activity.exists({ _id: saved._id }), 'the event is stored');

  const live = emitted.filter((e) => e.name === 'activity:created');
  assert.equal(live.length, 1);
  assert.equal(live[0].payload.projectId, projectId);
  assert.equal(String(live[0].payload.activity._id), String(saved._id));
  // The fallback copy was not populated: actor is the raw ID, not { name, username, ... }.
  assert.equal(String(live[0].payload.activity.actor), owner.user.id);
  assert.equal(live[0].payload.activity.actor.name, undefined);
});

// ======================================================================= lib/decisions.js (US-35/36)

test('lib/decisions decisionLinkView(): a linked thread message with no text gives "#channel: " (no crash)', () => {
  // line 134: shortText(`text || ''`) with a missing body
  const view = decisionLinkView(
    { project: 'p1', relatedMessage: 'm1', relatedChannel: 'c1' },
    { messages: new Map([['m1', { _id: 'm1' }]]), channels: new Map([['c1', { _id: 'c1', name: 'general' }]]) }
  );
  assert.equal(view.type, 'thread');
  assert.equal(view.missing, false);
  assert.equal(view.label, '#general: ');
  assert.equal(view.href, '/project/p1?tab=chat&channel=c1&message=m1&thread=m1');
});

// ======================================================================= lib/notifications.js (US-30)

test('lib/notifications createNotification(): missing summary or target is not stored; a null label is stored as ""', async () => {
  // lines 185, 187, 188: `summary ?? ''`, `idString(targetId) || null`, `targetLabel ?? ''`
  const base = {
    recipient: contributor.user.id,
    type: 'mention',
    project: projectId,
    actor: owner.user.id,
    summary: 'mentioned you in #general',
    targetType: 'message',
    targetId: randomId(),
    link: `/project/${projectId}?tab=chat`,
  };

  const countBefore = await Notification.countDocuments({ recipient: contributor.user.id });
  assert.equal(await createNotification({ ...base, summary: undefined }), null, 'summary is required: nothing saved, no throw');
  assert.equal(await createNotification({ ...base, targetId: undefined }), null, 'targetId is required: nothing saved, no throw');
  assert.equal(await Notification.countDocuments({ recipient: contributor.user.id }), countBefore);

  const saved = await createNotification({ ...base, targetLabel: null });
  assert.ok(saved);
  const stored = await Notification.findById(saved._id).lean();
  assert.equal(stored.targetLabel, '');
  assert.equal(stored.summary, 'mentioned you in #general');
});

test('lib/notifications createPersonalNotification(): same rules for a project-less personal notification', async () => {
  // lines 97, 99, 100 (moderation_warning belongs to no project)
  const base = {
    recipient: outsider.user.id,
    type: 'moderation_warning',
    actor: owner.user.id,
    summary: 'warned you about your post',
    targetType: 'post',
    targetId: randomId(),
    link: '/feed',
  };

  const countBefore = await Notification.countDocuments({ recipient: outsider.user.id });
  assert.equal(await createPersonalNotification({ ...base, summary: undefined }), null);
  assert.equal(await createPersonalNotification({ ...base, targetId: undefined }), null);
  assert.equal(await Notification.countDocuments({ recipient: outsider.user.id }), countBefore);

  const saved = await createPersonalNotification({ ...base, targetLabel: null });
  assert.ok(saved);
  const stored = await Notification.findById(saved._id).lean();
  assert.equal(stored.targetLabel, '');
  assert.equal(stored.project, null);
});

test('lib/notifications publish(): a stored notification that cannot be re-read is kept but not pushed live', async (t) => {
  // line 54: `if (!notification) return;`
  const emitted = captureEmits(t);
  const input = {
    recipient: contributor.user.id,
    type: 'assignment',
    project: projectId,
    actor: owner.user.id,
    summary: 'assigned you to "Batch 2 task"',
    targetType: 'task',
    targetId: taskId,
    targetLabel: 'Batch 2 task',
    link: `/project/${projectId}?tab=tasks&task=${taskId}`,
  };

  // Control: the normal path pushes it to the recipient.
  const normal = await createNotification(input);
  assert.ok(normal);
  assert.equal(emitted.filter((e) => e.name === 'notification:created').length, 1);

  // Notification hit 1 = create (real), hit 2 = findById in publish() -> null
  const kept = await whileBroken('Notification', { skip: 1, mode: 'missing' }, () => createNotification(input));
  assert.ok(kept, 'createNotification still returns the saved row');
  assert.ok(await Notification.exists({ _id: kept._id }));
  assert.equal(emitted.filter((e) => e.name === 'notification:created').length, 1, 'no second live push');
});

test('lib/notifications publish(): a failing re-read is swallowed; the notification is still stored', async (t) => {
  // lines 56-58: publish() catch
  const emitted = captureEmits(t);
  const kept = await whileBroken('Notification', { skip: 1 }, () =>
    createNotification({
      recipient: admin.user.id,
      type: 'mention',
      project: projectId,
      actor: owner.user.id,
      summary: 'mentioned you in #general',
      targetType: 'message',
      targetId: randomId(),
      link: `/project/${projectId}?tab=chat`,
    })
  );
  assert.ok(kept, 'no throw, the saved row is returned');
  assert.ok(await Notification.exists({ _id: kept._id }));
  assert.equal(emitted.filter((e) => e.name === 'notification:created').length, 0);
});

// ======================================================================= routes/activity.js (US-29)

test('routes/activity: database failure on the project feed and on /api/activity/me is a generic 500', async () => {
  // lines 50-52 and 80-82
  assertGeneric500(await whileBroken('Activity', {}, () => as(owner).get(`/api/projects/${projectId}/activity`)));
  assertGeneric500(await whileBroken('Activity', {}, () => as(owner).get('/api/activity/me')));

  // Restored: both work again.
  assert.equal((await as(owner).get(`/api/projects/${projectId}/activity`)).status, 200);
  assert.equal((await as(owner).get('/api/activity/me')).status, 200);
});

// ======================================================================= routes/notifications.js (US-30)

test('routes/notifications: database failure on the list and on mark-read is a generic 500', async () => {
  // lines 90-92 and 118-120
  assertGeneric500(await whileBroken('Notification', {}, () => as(contributor).get('/api/notifications')));
  assertGeneric500(await whileBroken('Notification', {}, () => as(contributor).patch(`/api/notifications/${randomId()}/read`).send({})));

  const list = await as(contributor).get('/api/notifications');
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body.notifications));
});

// ======================================================================= routes/decisions.js (US-35/36)

test('decisions: a non-member cannot open or edit one decision (403, nothing changed)', async () => {
  // lines 150 and 213: `if (!loaded) return undefined;`
  const decision = await newDecision();
  const read = await as(outsider).get(`${decisions()}/${decision._id}`);
  assert.equal(read.status, 403);
  assert.equal(read.body.message, 'You are not a member of this project.');

  const edit = await as(outsider).patch(`${decisions()}/${decision._id}`).send({ title: 'Hijacked' });
  assert.equal(edit.status, 403);
  assert.equal((await Decision.findById(decision._id).lean()).title, 'Batch 2 decision');
});

test('decisions: a thread link to a message that does not exist is 400 on create; a missing task link is 400 on edit', async () => {
  // line 127 (resolveLink: no such message) and line 236 (PATCH: resolved.message)
  const count = await Decision.countDocuments({ project: projectId });
  const create = await as(contributor)
    .post(decisions())
    .send({ title: 'Linked', description: 'x', participants: [owner.user.id], date: DECISION_DATE, link: { type: 'thread', id: randomId() } });
  assert.equal(create.status, 400);
  assert.equal(create.body.message, 'The related thread must be a channel message in this project.');
  assert.equal(await Decision.countDocuments({ project: projectId }), count, 'nothing saved');

  const decision = await newDecision();
  const edit = await as(contributor).patch(`${decisions()}/${decision._id}`).send({ title: 'Changed', link: { type: 'task', id: randomId() } });
  assert.equal(edit.status, 400);
  assert.equal(edit.body.message, 'The related task must be a task in this project.');
  assert.equal((await Decision.findById(decision._id).lean()).title, 'Batch 2 decision', 'a refused edit saves nothing');
});

test('decisions: database failure on list, open, create and edit is a generic 500 and saves nothing', async () => {
  // lines 142-144, 155-157, 205-207, 272-274
  const decision = await newDecision();

  assertGeneric500(await whileBroken('Decision', {}, () => as(viewer).get(decisions())));
  assertGeneric500(await whileBroken('Decision', {}, () => as(viewer).get(`${decisions()}/${decision._id}`)));

  const count = await Decision.countDocuments({ project: projectId });
  assertGeneric500(
    await whileBroken('Decision', {}, () =>
      as(owner).post(decisions()).send({ title: 'Never saved', description: 'x', participants: [owner.user.id], date: DECISION_DATE })
    )
  );
  assert.equal(await Decision.countDocuments({ project: projectId }), count);

  // Decision hit 1 = findDecision() (works), hit 2 = decision.save() -> fails
  assertGeneric500(
    await whileBroken('Decision', { skip: 1 }, () => as(owner).patch(`${decisions()}/${decision._id}`).send({ title: 'Never renamed' }))
  );
  assert.equal((await Decision.findById(decision._id).lean()).title, 'Batch 2 decision');
  assert.equal(await updatedCount(decision._id), 0, 'no decision.updated event for a failed save');
});

test('decisions: participants of the same length are compared one by one (changed vs. unchanged)', async () => {
  // line 247: the `before.some((id, i) => ...)` callback (only runs when the lengths are equal)
  const decision = await newDecision(owner, { participants: [owner.user.id] });

  const same = await as(owner).patch(`${decisions()}/${decision._id}`).send({ participants: [owner.user.id] });
  assert.equal(same.status, 200);
  assert.equal(await updatedCount(decision._id), 0, 'same list: no change recorded');

  const swapped = await as(owner).patch(`${decisions()}/${decision._id}`).send({ participants: [admin.user.id] });
  assert.equal(swapped.status, 200);
  assert.deepEqual(swapped.body.decision.participants.map((p) => p._id), [admin.user.id]);
  const event = await Activity.findOne({ type: 'decision.updated', targetId: decision._id }).lean();
  assert.deepEqual(event.meta.fields, ['participants']);
});

test('decisions: sending the link it already has (none, or the same task) is not a change', async () => {
  // line 249: the relatedMessage comparison runs only after the relatedTask comparison matched
  const unlinked = await newDecision();
  const removeNothing = await as(owner).patch(`${decisions()}/${unlinked._id}`).send({ link: null });
  assert.equal(removeNothing.status, 200);
  assert.equal(removeNothing.body.decision.link, null);
  assert.equal(await updatedCount(unlinked._id), 0);

  const linked = await newDecision(owner, { link: { type: 'task', id: taskId } });
  const sameTask = await as(owner).patch(`${decisions()}/${linked._id}`).send({ link: { type: 'task', id: taskId } });
  assert.equal(sameTask.status, 200);
  assert.equal(sameTask.body.decision.link.id, taskId);
  assert.equal(await updatedCount(linked._id), 0);
});

test('decisions: a stored decision without a participants array still lists (shown with no participants)', async () => {
  // Robustness for an old/incomplete record: line 80 `(decision.participants || [])`.
  // The field is removed with a raw driver update, as a legacy document would look; the API is then read normally.
  const decision = await newDecision();
  await Decision.collection.updateOne({ _id: new mongoose.Types.ObjectId(decision._id) }, { $unset: { participants: '' } });

  const list = await as(viewer).get(decisions());
  assert.equal(list.status, 200);
  const row = list.body.decisions.find((d) => d._id === decision._id);
  assert.ok(row);
  assert.deepEqual(row.participants, []);

  await Decision.deleteOne({ _id: decision._id }); // keep the shared project clean for the other tests
});

// ======================================================================= routes/invitations.js (US-10/11)

test('invitations: a request without an identifier is 400', async () => {
  // line 105: `req.body?.identifier || ''`
  const res = await as(owner).post(`/api/projects/${projectId}/invitations`).send({ role: 'Viewer' });
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'Enter the email or username of the person to invite.');
});

test('invitations: two invites at the same moment — the unique index keeps one and the other is 409', async () => {
  // line 136: `if (error?.code === 11000)`. The race is reproduced by letting the "already pending?" check
  // miss the first invite (Invitation.exists -> null); the real partial unique index then refuses the insert.
  const guest = await signup(app, 'Gil Guest');
  const first = await as(owner).post(`/api/projects/${projectId}/invitations`).send({ identifier: guest.user.username });
  assert.equal(first.status, 201, JSON.stringify(first.body));

  const second = await withStatic(Invitation, 'exists', async () => null, () =>
    as(admin).post(`/api/projects/${projectId}/invitations`).send({ identifier: guest.user.username })
  );
  assert.equal(second.status, 409);
  assert.equal(second.body.message, 'That person already has a pending invitation to this project.');
  assert.equal(await Invitation.countDocuments({ project: projectId, invitee: guest.user.id, status: 'Pending' }), 1);
});

test('invitations: database failure on send, both lists, accept and decline is a generic 500', async () => {
  // lines 153-155, 171-173, 193-195, 264-266, 291-293
  const target = await signup(app, 'Ivy Invitee');
  assertGeneric500(
    await whileBroken('Invitation', {}, () => as(owner).post(`/api/projects/${projectId}/invitations`).send({ identifier: target.user.username }))
  );
  assert.equal(await Invitation.countDocuments({ invitee: target.user.id }), 0);

  assertGeneric500(await whileBroken('Invitation', {}, () => as(owner).get(`/api/projects/${projectId}/invitations`)));
  assertGeneric500(await whileBroken('Invitation', {}, () => as(target).get('/api/invitations')));
  assertGeneric500(await whileBroken('Invitation', {}, () => as(target).post(`/api/invitations/${randomId()}/accept`).send({})));
  assertGeneric500(await whileBroken('Invitation', {}, () => as(target).post(`/api/invitations/${randomId()}/decline`).send({})));
});

test('invitations: accepting an invitation to a project that no longer exists answers project null, joined false', async () => {
  // line 261: `project ? { ... } : null` (and the `if (project)` activity guard)
  const doomedId = (await as(owner).post('/api/projects').send({ name: 'Soon gone', visibility: 'Private' })).body.project._id;
  const guest = await signup(app, 'Pia Guest');
  const sent = await as(owner).post(`/api/projects/${doomedId}/invitations`).send({ identifier: guest.user.username });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  await Project.deleteOne({ _id: doomedId }); // there is no project-delete route; remove the record directly

  const res = await as(guest).post(`/api/invitations/${sent.body.invitation._id}/accept`).send({});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.project, null);
  assert.equal(res.body.joined, false);
  assert.equal(res.body.invitation.status, 'Accepted');
  assert.equal(await Activity.countDocuments({ project: doomedId, type: 'invite.accepted' }), 0, 'no feed entry for a missing project');
});

test('invitations: if the answered invitation cannot be re-read, the answer still counts and invitation is null', async () => {
  // line 50: view(null) -> null
  const guest = await signup(app, 'Rae Guest');
  const sent = await as(owner).post(`/api/projects/${projectId}/invitations`).send({ identifier: guest.user.username, role: 'Viewer' });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));

  // Invitation hit 1 = findOneAndUpdate (real), hit 2 = findById for the response -> null
  const res = await whileBroken('Invitation', { skip: 1, mode: 'missing' }, () =>
    as(guest).post(`/api/invitations/${sent.body.invitation._id}/accept`).send({})
  );
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.invitation, null);
  assert.equal(res.body.joined, true);
  const project = await Project.findById(projectId).lean();
  const member = project.members.find((m) => String(m.user) === guest.user.id);
  assert.equal(member?.role, 'Viewer');
});

// ======================================================================= routes/joinRequests.js (US-12, US-47)

test('join requests: database failure on send, my request, the list, approve and reject is a generic 500', async () => {
  // lines 134-136, 150-152, 172-174, 239-241, 267-269
  const base = `/api/projects/${publicId}/join-requests`;
  assertGeneric500(await whileBroken('JoinRequest', {}, () => as(outsider).post(base).send({ message: 'Hi' })));
  assert.equal(await JoinRequest.countDocuments({ project: publicId, user: outsider.user.id }), 0);

  assertGeneric500(await whileBroken('JoinRequest', {}, () => as(outsider).get(`${base}/me`)));
  assertGeneric500(await whileBroken('JoinRequest', {}, () => as(owner).get(base)));
  assertGeneric500(await whileBroken('JoinRequest', {}, () => as(owner).post(`${base}/${randomId()}/approve`).send({})));
  assertGeneric500(await whileBroken('JoinRequest', {}, () => as(owner).post(`${base}/${randomId()}/reject`).send({})));
});

test('join requests: approving the request of an account that no longer exists names "a former user"', async () => {
  // line 201: `person?.name || 'a former user'`
  const base = `/api/projects/${publicId}/join-requests`;
  const leaver = await signup(app, 'Lou Leaver');
  const sent = await as(leaver).post(base).send({ message: 'Let me in' });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  await User.deleteOne({ _id: leaver.user.id }); // the account is removed before the Owner answers

  const res = await as(owner).post(`${base}/${sent.body.joinRequest._id}/approve`).send({});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.joinRequest.status, 'Approved');
  const event = await Activity.findOne({ type: 'join_request.approved', targetId: sent.body.joinRequest._id }).lean();
  assert.equal(event.summary, "approved a former user's request to join as Contributor");
  assert.equal(event.targetLabel, 'a former user');
});

// ======================================================================= routes/taskComments.js (US-20)

test('task comments: a body field that is missing is "Comment cannot be empty."', async () => {
  // line 101: `req.body.body ?? ''`
  const res = await as(contributor).post(`/api/projects/${projectId}/tasks/${taskId}/comments`).send({});
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'Comment cannot be empty.');
});

test('task comments: database failure on list and add is a generic 500 and stores nothing', async () => {
  // lines 84-86 and 144-146
  const url = `/api/projects/${projectId}/tasks/${taskId}/comments`;
  assertGeneric500(await whileBroken('TaskComment', {}, () => as(viewer).get(url)));
  const count = await TaskComment.countDocuments({ task: taskId });
  assertGeneric500(await whileBroken('TaskComment', {}, () => as(contributor).post(url).send({ body: 'Never stored' })));
  assert.equal(await TaskComment.countDocuments({ task: taskId }), count);
});

// ======================================================================= routes/threads.js (US-17)

async function newParent(text = 'Thread starter') {
  const res = await as(owner).post(`/api/projects/${projectId}/channels/${channelId}/messages`).send({ body: text });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.message._id;
}
const repliesUrl = (messageId, channel = channelId) => `/api/projects/${projectId}/channels/${channel}/messages/${messageId}/replies`;

test('threads: a channel that is not in the project is 404 for reading and for replying', async () => {
  // lines 72 and 114: `if (!channel) return undefined;`
  const parentId = await newParent();
  const read = await as(viewer).get(repliesUrl(parentId, randomId()));
  assert.equal(read.status, 404);
  assert.equal(read.body.message, 'Channel not found.');
  const reply = await as(contributor).post(repliesUrl(parentId, randomId())).send({ body: 'lost' });
  assert.equal(reply.status, 404);
  assert.equal(reply.body.message, 'Channel not found.');
});

test('threads: a reply without a body field is "Reply cannot be empty."', async () => {
  // line 118: `req.body.body ?? ''`
  const parentId = await newParent();
  const res = await as(contributor).post(repliesUrl(parentId)).send({});
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'Reply cannot be empty.');
  assert.equal(await Message.countDocuments({ parentMessage: parentId }), 0);
});

test('threads: if the parent counter update returns nothing, the reply is answered with replyCount 1 and its own time', async () => {
  // lines 144-145: `updatedParent?.replyCount ?? 1`, `updatedParent?.lastReplyAt ?? created.createdAt`
  const parentId = await newParent();
  const res = await withStatic(Message, 'findOneAndUpdate', () => ({ lean: async () => null }), () =>
    as(contributor).post(repliesUrl(parentId)).send({ body: 'First reply' })
  );
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.parent._id, parentId);
  assert.equal(res.body.parent.replyCount, 1);
  assert.equal(res.body.parent.lastReplyAt, res.body.reply.createdAt);
  assert.equal(await Message.countDocuments({ parentMessage: parentId }), 1, 'the reply itself was stored');
});

test('threads: database failure on reading and replying is a generic 500', async () => {
  // lines 99-101 and 173-175
  const parentId = await newParent();
  assertGeneric500(await whileBroken('Message', {}, () => as(viewer).get(repliesUrl(parentId))));
  assertGeneric500(await whileBroken('Message', {}, () => as(contributor).post(repliesUrl(parentId)).send({ body: 'Never stored' })));
  assert.equal(await Message.countDocuments({ parentMessage: parentId }), 0);
});
