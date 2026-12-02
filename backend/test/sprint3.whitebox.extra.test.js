/*
 * DevOrbit - Sprint 3 white-box coverage additions (LCOV-guided).
 * Covers unvisited decisions in decisions/dueDates/Invitation, activity broadcast
 * fallback, notification deduplication and the deadline scheduler.
 *
 * These are unit tests: external services, notification writes and database scans
 * are mocked. They do not connect to or modify any database.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import Activity from '../src/models/Activity.js';
import Invitation, { effectiveStatus } from '../src/models/Invitation.js';
import Notification from '../src/models/Notification.js';
import Project from '../src/models/Project.js';
import Task from '../src/models/Task.js';
import { logActivity } from '../src/lib/activity.js';
import {
  decisionLinkView,
  readDecisionInput,
  readDecisionLink,
  readParticipants,
} from '../src/lib/decisions.js';
import { formatDueDay, isDueWithin24h } from '../src/lib/dueDates.js';
import { createNotification, createPersonalNotification } from '../src/lib/notifications.js';
import {
  notifyAssignment,
  notifyDeadlineIfDue,
  startDeadlineNotifier,
  stopDeadlineNotifier,
} from '../src/lib/taskNotifications.js';

const A = 'a'.repeat(24);
const B = 'b'.repeat(24);
const C = 'c'.repeat(24);
const D = 'd'.repeat(24);
const NOW = new Date('2026-11-10T12:00:00.000Z');

function sampleNotice(overrides = {}) {
  return {
    recipient: A,
    type: 'assignment',
    project: B,
    actor: C,
    summary: 'assigned to task',
    targetType: 'task',
    targetId: D,
    targetLabel: 'Write tests',
    link: `/project/${B}?tab=tasks&task=${D}`,
    dedupeKey: 'test-notification-unique',
    ...overrides,
  };
}

function fakeTaskQuery(lean) {
  return {
    sort() { return this; },
    limit() { return this; },
    populate() { return this; },
    lean,
  };
}

// -- Pure decision rules ---------------------------------------------------
test('Sprint 3 decision: null request, participant object fallbacks and invalid empty IDs', () => {
  assert.deepEqual(readDecisionInput(null), { ok: false, message: 'Title is required.' });
  assert.deepEqual(readParticipants([{ userId: B }, { id: A }, { _id: B }]), {
    valid: true,
    value: [B, A],
  });
  assert.equal(readParticipants([null]).message, 'Invalid participant ID.');
  assert.equal(readParticipants([{}]).message, 'Invalid participant ID.');
});

test('Sprint 3 decision: invalid link branches reject missing type/id and list values', () => {
  assert.deepEqual(readDecisionLink(''), { valid: true, value: null });
  assert.equal(readDecisionLink([]).valid, false);
  assert.equal(readDecisionLink({ type: undefined, id: A }).valid, false);
  assert.equal(readDecisionLink({ type: 'thread' }).message, 'Invalid thread ID.');
  assert.deepEqual(readDecisionLink({ type: 'TASK', id: A.toUpperCase() }), {
    valid: true,
    value: { type: 'task', id: A },
  });
});

test('Sprint 3 decision: linked long and deleted messages do not leak old content', () => {
  const project = { _id: A };
  const relatedMessage = B;
  const relatedChannel = C;
  const long = 'X'.repeat(125);
  const decision = { project, relatedMessage, relatedChannel };
  const targets = {
    messages: new Map([[relatedMessage, { body: long }]]),
    channels: new Map([[relatedChannel, { name: 'general' }]]),
  };
  const shown = decisionLinkView(decision, targets);
  assert.equal(shown.label, `#general: ${'X'.repeat(79)}…`);
  assert.equal(shown.missing, false);

  targets.messages.set(relatedMessage, { body: long, deletedAt: new Date() });
  assert.equal(decisionLinkView(decision, targets).label, '#general: Message deleted');
  assert.equal(decisionLinkView({ project, relatedMessage }, { messages: targets.messages }).missing, true);
});

test('Sprint 3 due dates: invalid due date and absent display day are handled', () => {
  assert.equal(isDueWithin24h({ dueDate: 'not-a-date', status: 'To do' }, NOW), false);
  assert.equal(formatDueDay(null), '');
  assert.equal(formatDueDay(undefined), '');
});

test('Sprint 3 invitations: missing invitation has no effective status', () => {
  assert.equal(effectiveStatus(null, NOW), null);
  assert.equal(effectiveStatus({ status: 'Accepted' }, NOW), 'Accepted');
  assert.equal(Invitation.modelName, 'Invitation');
});

// -- Activity side effects must not break the original operation -----------
test('Sprint 3 activity: a failed population/broadcast does not undo the saved activity', async (t) => {
  let written;
  t.mock.method(Activity, 'create', async (fields) => {
    written = { _id: D, ...fields };
    return written;
  });
  t.mock.method(Activity, 'findById', () => {
    throw new Error('Simulated activity lookup failure');
  });
  t.mock.method(console, 'error', () => {});

  const saved = await logActivity({
    project: A,
    actor: B,
    type: 'decision.created',
    summary: 'recorded decision',
    targetType: 'decision',
    targetId: D,
  });
  assert.equal(saved, written);
  assert.equal(saved.type, 'decision.created');
  assert.equal(saved.summary, 'recorded decision');
});

// -- Notification error and deduplication paths -----------------------------
test('Sprint 3 notifications: duplicate store returns existing record; lookup failure is safe', async (t) => {
  t.mock.method(Project, 'exists', async () => ({ _id: B }));
  t.mock.method(Notification, 'create', async () => {
    const error = new Error('Simulated unique-index conflict');
    error.code = 11000;
    throw error;
  });
  let rejectLookup = false;
  const old = { _id: D, dedupeKey: 'test-notification-unique' };
  t.mock.method(Notification, 'findOne', () => rejectLookup
    ? Promise.reject(new Error('Simulated lookup failure'))
    : Promise.resolve(old));

  assert.equal(await createNotification(sampleNotice()), old);
  rejectLookup = true;
  assert.equal(await createNotification(sampleNotice()), null);
});

test('Sprint 3/Sprint 6 shared notifications: personal dedupe and invalid inputs', async (t) => {
  const personal = sampleNotice({ type: 'join_approved', targetType: 'project' });
  assert.equal(await createPersonalNotification({ ...personal, type: 'invalid_type' }), null);
  assert.equal(await createPersonalNotification({ ...personal, recipient: 'invalid-id' }), null);
  assert.equal(await createPersonalNotification({ ...personal, project: null }), null);
  assert.equal(await createPersonalNotification({ ...personal, actor: A }), null);

  t.mock.method(Notification, 'create', async () => {
    const error = new Error('Simulated duplicate');
    error.code = 11000;
    throw error;
  });
  let rejectLookup = false;
  const old = { _id: D, type: 'join_approved' };
  t.mock.method(Notification, 'findOne', () => rejectLookup
    ? Promise.reject(new Error('Simulated lookup failure'))
    : Promise.resolve(old));

  assert.equal(await createPersonalNotification(personal), old);
  rejectLookup = true;
  assert.equal(await createPersonalNotification(personal), null);
});

test('Sprint 3 assignment/deadline: missing project fallback and version fallback build correct events', async (t) => {
  const written = [];
  t.mock.method(Project, 'exists', async () => ({ _id: B }));
  t.mock.method(Notification, 'create', async (fields) => {
    written.push(fields);
    return { _id: D, ...fields };
  });
  const task = {
    _id: D,
    assignee: A,
    project: B,
    title: 'Write tests',
    dueDate: new Date('2026-11-10T00:00:00.000Z'),
    status: 'To do',
  };
  assert.equal(await notifyAssignment({ task: { ...task, assignee: null }, actor: C }), null);
  assert.equal(await notifyAssignment({ task, actor: C, previousAssignee: A }), null);
  assert.ok(await notifyAssignment({ task, actor: C }));
  assert.ok(await notifyDeadlineIfDue({ task, now: NOW }));

  assert.equal(written.length, 2);
  assert.equal(written[0].project, B);
  assert.equal(written[0].dedupeKey, `assignment:${D}:v0`);
  assert.equal(written[1].project, B);
  assert.equal(written[1].type, 'deadline');
  assert.match(written[1].dedupeKey, /^deadline:/);
});

// -- Deadline interval runner: all async database reads mocked ---------------
test('Sprint 3 deadline scheduler: first check, no overlap, single timer, and clean stop', async (t) => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  let scans = 0;
  t.mock.method(Task, 'find', () => fakeTaskQuery(() => {
    scans += 1;
    return pending;
  }));

  let tick;
  let unrefCount = 0;
  let stopCount = 0;
  const fakeTimer = { unref() { unrefCount += 1; } };
  t.mock.method(globalThis, 'setInterval', (fn) => { tick = fn; return fakeTimer; });
  t.mock.method(globalThis, 'clearInterval', (timer) => {
    assert.equal(timer, fakeTimer);
    stopCount += 1;
  });

  try {
    startDeadlineNotifier({ intervalMs: 300000 });
    startDeadlineNotifier({ intervalMs: 300000 }); // second start must NOT add another timer
    assert.equal(scans, 1);
    assert.equal(unrefCount, 1);
    assert.equal(typeof tick, 'function');
    tick(); // first scan is still waiting: overlap must be skipped
    assert.equal(scans, 1);
  } finally {
    release([]);
    await new Promise((resolve) => setImmediate(resolve));
    stopDeadlineNotifier();
  }
  assert.equal(stopCount, 1);
  stopDeadlineNotifier(); // stopping twice must be safe
  assert.equal(stopCount, 1);
});

test('Sprint 3 deadline scheduler: failed scan is caught and timer is removable', async (t) => {
  t.mock.method(Task, 'find', () => fakeTaskQuery(async () => {
    throw new Error('Simulated deadline database failure');
  }));
  const fakeTimer = { unref() {} };
  t.mock.method(globalThis, 'setInterval', () => fakeTimer);
  t.mock.method(globalThis, 'clearInterval', () => {});
  const errors = [];
  t.mock.method(console, 'error', (...parts) => errors.push(parts.map(String).join(' ')));

  const previousEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'whitebox-simulated-error';
    startDeadlineNotifier({ intervalMs: 300000 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(errors.some((line) => line.includes('Deadline check failed:')));
  } finally {
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
    stopDeadlineNotifier();
  }
});
