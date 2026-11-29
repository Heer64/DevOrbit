/*
 * [Testing · Sprint 1 · white box] Tests written from the coverage report (npm run test:coverage), one for each
 * line or branch of the Sprint 1 code that no earlier test reached. Stories: US-01 sign up, US-02 log in,
 * US-03 log out, US-05 edit profile, US-08 create project, US-09 project roles.
 *
 * Techniques (see Documents/Testing-Sprint-1-2-4, Unit & White-box Testing):
 *   - statement / branch coverage: every `if` is driven both ways, every `catch` is entered
 *   - error guessing with fault injection: test/dbFailure.js makes MongoDB fail (or lose a record) for one
 *     model, so the "database is down" and "record vanished" paths are exercised; the answer must be a
 *     500 with a generic message that never leaks the internal error (NFR-23)
 *   - boundary values on the edit forms (project name 80/81, username 2/3 characters)
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';
import { setup, teardown, signup, authed, jpegBytes, pngBytes } from './helpers.js';
import { breakDatabase, SIMULATED_FAILURE } from './dbFailure.js';
import User from '../src/models/User.js';
import Session from '../src/models/Session.js';
import Project from '../src/models/Project.js';
import Activity from '../src/models/Activity.js';
import { assignableRoles, canActOnMember, canChangeCompletion, canManageMembers } from '../src/lib/permissions.js';
import { avatarMimeType, avatarsBucket, findAvatar, removeAvatarFile, saveAvatar } from '../src/lib/avatar.js';
import { matchStartingMembers, normalizeIdentifier, readStartingMembers } from '../src/lib/projectSetup.js';

let app;
let owner, admin, contributor;
let projectId;
const as = (account) => authed(app, account.token);
const randomId = () => new mongoose.Types.ObjectId().toString();
const GENERIC_500 = 'Something went wrong. Please try again.';

before(async () => {
  ({ app } = await setup());
  [owner, admin, contributor] = await Promise.all(['Wendy Owner', 'Wade Admin', 'Willa Contributor'].map((name) => signup(app, name)));
  const created = await as(owner)
    .post('/api/projects')
    .send({ name: 'White box', description: 'coverage', domain: 'Education', visibility: 'Private' });
  projectId = created.body.project._id;
  for (const [account, role] of [
    [admin, 'Admin'],
    [contributor, 'Contributor'],
  ]) {
    const res = await as(owner).post(`/api/projects/${projectId}/members`).send({ identifier: account.user.username, role });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  }
});
after(teardown);

// A failed request must answer 500 with the generic text and never the internal error (NFR-23).
function assertGeneric500(res) {
  assert.equal(res.status, 500, JSON.stringify(res.body));
  assert.equal(res.body.message, GENERIC_500);
  assert.ok(!JSON.stringify(res.body).includes(SIMULATED_FAILURE), 'the internal error must not reach the client');
}

// Runs one request with the database broken for a model. The server logs the (expected) error with
// console.error; that log is silenced for the request only.
async function whileBroken(_t, model, options, send) {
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

// ---------------------------------------------------------------- lib/permissions.js (pure rules)

test('permissions: Contributors and Viewers can hand out no role at all', () => {
  assert.deepEqual(assignableRoles('Contributor'), []);
  assert.deepEqual(assignableRoles('Viewer'), []);
  assert.deepEqual(assignableRoles(undefined), []);
});

test('permissions: a Contributor or Viewer can never act on another member', () => {
  assert.equal(canActOnMember('Contributor', 'Viewer'), false);
  assert.equal(canActOnMember('Viewer', 'Contributor'), false);
  assert.equal(canManageMembers('Contributor'), false);
});

test('permissions: only the Owner may complete or reopen a project (US-15 rule used by Sprint 1 roles)', () => {
  assert.equal(canChangeCompletion('Owner'), true);
  for (const role of ['Admin', 'Contributor', 'Viewer', undefined]) assert.equal(canChangeCompletion(role), false);
});

// ---------------------------------------------------------------- middleware/auth.js

test('requireAuth: a correctly signed token without a session id or user id is refused (401)', async () => {
  for (const claims of [{ id: owner.user.id }, { sid: randomId() }]) {
    const token = jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: '5m' });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    assert.equal(res.status, 401);
    assert.equal(res.body.message, 'Invalid session. Please log in again.');
  }
});

test('requireAuth: a database failure while checking the session is a 500, not a 401', async (t) => {
  const res = await whileBroken(t, 'Session', {}, () => as(owner).get('/api/auth/me'));
  assertGeneric500(res);
});

// ---------------------------------------------------------------- routes/auth.js (US-01, US-02, US-03)

test('US-01 sign up with an empty body: every field is reported as required', async () => {
  const res = await request(app).post('/api/auth/signup').send({});
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'Name, email, and password are required.');
});

test('US-01 sign up when no free username can be found after 8 tries: 503 with a clear message', async (t) => {
  t.mock.method(User, 'exists', async (filter) => (filter.username ? { _id: randomId() } : null));
  const log = console.error;
  console.error = () => {};
  const res = await request(app)
    .post('/api/auth/signup')
    .send({ name: 'Crowded Name', email: 'crowded@example.com', password: 'long enough pass' });
  console.error = log;
  assert.equal(res.status, 503);
  assert.equal(res.body.message, 'Could not generate a unique username. Please try again.');
  assert.equal(await User.countDocuments({ email: 'crowded@example.com' }), 0, 'nothing is created');
});

test('US-01 two sign-ups with the same email at the same moment: the unique index answers 409', async (t) => {
  // The early "email exists" check is skipped, as if a second request slipped past it at the same time.
  t.mock.method(User, 'exists', async () => null);
  const res = await request(app).post('/api/auth/signup').send({ name: 'Twin', email: owner.email, password: 'long enough pass' });
  assert.equal(res.status, 409);
  assert.equal(res.body.message, 'An account with that email or username already exists. Please try again.');
});

test('US-01 sign up while the database is down: 500 with a generic message', async (t) => {
  const res = await whileBroken(t, 'User', {}, () =>
    request(app).post('/api/auth/signup').send({ name: 'Down Time', email: 'down@example.com', password: 'long enough pass' })
  );
  assertGeneric500(res);
});

test('US-02 logging in with an old account that has no username gives it one', async () => {
  const legacy = await signup(app, 'Legacy Person');
  await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(legacy.user.id) }, { $unset: { username: '' } });
  const res = await request(app).post('/api/auth/login').send({ email: legacy.email, password: legacy.password });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.match(res.body.user.username, /^legacyperson[0-9a-f]{4}$/);
  const stored = await User.findById(legacy.user.id).lean();
  assert.equal(stored.username, res.body.user.username);
});

test('US-02 log in while the database is down: 500 with a generic message', async (t) => {
  const res = await whileBroken(t, 'User', {}, () =>
    request(app).post('/api/auth/login').send({ email: owner.email, password: owner.password })
  );
  assertGeneric500(res);
});

test('refresh: when the account was deleted, the session is ended and the cookie cleared (401)', async () => {
  const gone = await signup(app, 'Soon Gone');
  await User.deleteOne({ _id: gone.user.id });
  const res = await request(app).post('/api/auth/refresh').set('Cookie', gone.cookies);
  assert.equal(res.status, 401);
  assert.equal(res.body.message, 'User account no longer exists.');
  assert.equal(await Session.countDocuments({ user: gone.user.id }), 0);
  assert.ok(String(res.headers['set-cookie']).includes('devorbit_refresh=;'), 'the refresh cookie is cleared');
});

test('refresh while the database is down: 500 with a generic message', async (t) => {
  const res = await whileBroken(t, 'Session', {}, () => request(app).post('/api/auth/refresh').set('Cookie', owner.cookies));
  assertGeneric500(res);
});

test('US-03 log out while the database is down: 500 with a generic message', async (t) => {
  const res = await whileBroken(t, 'Session', {}, () => request(app).post('/api/auth/logout').set('Cookie', owner.cookies));
  assertGeneric500(res);
});

test('GET /auth/me: an account that vanished after the session check answers 404', async (t) => {
  const res = await whileBroken(t, 'User', { skip: 1, mode: 'missing' }, () => as(owner).get('/api/auth/me'));
  assert.equal(res.status, 404);
  assert.equal(res.body.message, 'User not found.');
});

test('GET /auth/me while the database fails: 500 with a generic message', async (t) => {
  const res = await whileBroken(t, 'User', { skip: 1 }, () => as(owner).get('/api/auth/me'));
  assertGeneric500(res);
});

// ---------------------------------------------------------------- routes/profile.js (US-05)

test('US-05 GET /profile/me: missing account 404, database failure 500', async (t) => {
  const missing = await whileBroken(t, 'User', { skip: 1, mode: 'missing' }, () => as(owner).get('/api/profile/me'));
  assert.equal(missing.status, 404);
  const failed = await whileBroken(t, 'User', { skip: 1 }, () => as(owner).get('/api/profile/me'));
  assertGeneric500(failed);
});

test('US-05 edit name: blank and 81 characters are refused, 80 characters are saved (boundary values)', async () => {
  for (const name of ['   ', 'n'.repeat(81)]) {
    const res = await as(contributor).patch('/api/profile/me').send({ name });
    assert.equal(res.status, 400, `name of length ${name.length}`);
    assert.equal(res.body.message, 'Name is required and must be 80 characters or fewer.');
  }
  const ok = await as(contributor)
    .patch('/api/profile/me')
    .send({ name: `  ${'N'.repeat(80)}  ` });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.name, 'N'.repeat(80), 'saved trimmed');
});

test('US-05 edit username: too short, bad characters and a taken name are refused; a valid one is saved lower-case', async () => {
  for (const username of ['ab', 'has space', 'x'.repeat(31), 'bad!name']) {
    const res = await as(contributor).patch('/api/profile/me').send({ username });
    assert.equal(res.status, 400, username);
  }
  const taken = await as(contributor).patch('/api/profile/me').send({ username: admin.user.username });
  assert.equal(taken.status, 409);
  assert.equal(taken.body.message, 'That username is already taken.');
  const ok = await as(contributor).patch('/api/profile/me').send({ username: '  Willa.C_99  ' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.user.username, 'willa.c_99');
});

test('US-05 edit username: two users taking the same name at once, the unique index answers 409', async (t) => {
  t.mock.method(User, 'exists', async () => null); // the early check is passed by both
  const res = await as(contributor).patch('/api/profile/me').send({ username: admin.user.username });
  assert.equal(res.status, 409);
  assert.equal(res.body.message, 'That username is already taken.');
});

test('US-05 PATCH /profile/me: missing account 404, database failure 500', async (t) => {
  const missing = await whileBroken(t, 'User', { skip: 1, mode: 'missing' }, () => as(owner).patch('/api/profile/me').send({ bio: 'x' }));
  assert.equal(missing.status, 404);
  const failed = await whileBroken(t, 'User', { skip: 1 }, () => as(owner).patch('/api/profile/me').send({ bio: 'x' }));
  assertGeneric500(failed);
});

test('US-05 photo upload and removal: missing account 404, database failure 500', async (t) => {
  const upload = () =>
    as(owner).post('/api/profile/me/avatar').attach('avatar', jpegBytes(2048), { filename: 'me.jpg', contentType: 'image/jpeg' });
  const missingUpload = await whileBroken(t, 'User', { skip: 1, mode: 'missing' }, upload);
  assert.equal(missingUpload.status, 404);
  assertGeneric500(await whileBroken(t, 'User', { skip: 1 }, upload));

  const remove = () => as(owner).delete('/api/profile/me/avatar');
  const missingRemove = await whileBroken(t, 'User', { skip: 1, mode: 'missing' }, remove);
  assert.equal(missingRemove.status, 404);
  assertGeneric500(await whileBroken(t, 'User', { skip: 1 }, remove));
});

test('profile reads fail safely: another user, my snapshot, followers, projects and people search', async (t) => {
  const name = admin.user.username;
  assertGeneric500(await whileBroken(t, 'User', { skip: 1 }, () => as(owner).get(`/api/profile/users/${name}`)));
  assertGeneric500(await whileBroken(t, 'Project', {}, () => as(owner).get('/api/profile/me/snapshot')));
  assertGeneric500(await whileBroken(t, 'User', { skip: 1 }, () => as(owner).get(`/api/profile/users/${name}/followers`)));
  assertGeneric500(await whileBroken(t, 'User', { skip: 1 }, () => as(owner).get(`/api/profile/users/${name}/projects`)));
  assertGeneric500(await whileBroken(t, 'User', { skip: 1 }, () => as(owner).get('/api/profile/people?q=wade')));
});

test('people search: a free-text search finds by name, and a user without a headline is shown as a DevOrbit member', async () => {
  await as(admin).patch('/api/profile/me').send({ headline: '' });
  const res = await as(owner).get('/api/profile/people?q=Wade');
  assert.equal(res.status, 200);
  const wade = res.body.people.find((person) => person.username === admin.user.username);
  assert.ok(wade, 'found by name');
  assert.equal(wade.role, 'DevOrbit member');
  assert.equal(wade.initials, 'WA');
  assert.equal(wade.projects, 1);
});

// ---------------------------------------------------------------- lib/avatar.js (storage not available)

test('avatar storage: before the database is connected, saving says "not available" (503) and removing does nothing', async () => {
  const own = Object.getOwnPropertyDescriptor(mongoose.connection, 'db');
  Object.defineProperty(mongoose.connection, 'db', { value: undefined, configurable: true, writable: true });
  try {
    assert.throws(
      () => avatarsBucket(),
      (error) => error.status === 503 && /Photo storage is not available/.test(error.message)
    );
    await assert.rejects(saveAvatar(randomId(), jpegBytes(), 'jpg'), (error) => error.status === 503);
    await assert.rejects(findAvatar(`${'a'.repeat(24)}-${'b'.repeat(16)}.jpg`), (error) => error.status === 503);
    await removeAvatarFile(`/uploads/avatars/${'a'.repeat(24)}-${'b'.repeat(16)}.png`); // must not throw
  } finally {
    if (own) Object.defineProperty(mongoose.connection, 'db', own);
    else delete mongoose.connection.db;
  }
  assert.ok(avatarsBucket(), 'storage works again once connected');
});

// ---------------------------------------------------------------- routes/projects.js (US-08, US-09)

test('US-08 edit project name: blank and 81 characters are refused (boundary values)', async () => {
  for (const name of ['  ', 'p'.repeat(81)]) {
    const res = await as(owner).patch(`/api/projects/${projectId}`).send({ name });
    assert.equal(res.status, 400);
    assert.equal(res.body.message, 'Project name is required and must be 80 characters or fewer.');
  }
  const ok = await as(owner)
    .patch(`/api/projects/${projectId}`)
    .send({ name: 'p'.repeat(80) });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.project.name, 'p'.repeat(80));
});

test('US-09 removing someone who is not a member: 403 for a Contributor, 404 for the Owner', async () => {
  const stranger = randomId();
  const asContributor = await as(contributor).delete(`/api/projects/${projectId}/members/${stranger}`);
  assert.equal(asContributor.status, 403);
  assert.equal(asContributor.body.message, 'Only project Owners and Admins can remove members.');
  const asOwner = await as(owner).delete(`/api/projects/${projectId}/members/${stranger}`);
  assert.equal(asOwner.status, 404);
  assert.equal(asOwner.body.message, 'That person is not a member of this project.');
});

test('every project route answers a generic 500 when the database fails', async (t) => {
  const target = contributor.user.id;
  const calls = [
    () => as(owner).get('/api/projects/discover?q=x'),
    () => as(owner).get('/api/projects'),
    () => as(owner).post('/api/projects').send({ name: 'Never saved', domain: 'Education' }),
    () => as(owner).get(`/api/projects/${projectId}`),
    () => as(owner).patch(`/api/projects/${projectId}`).send({ description: 'x' }),
    () => as(owner).post(`/api/projects/${projectId}/complete`).send({ confirm: true }),
    () => as(owner).get(`/api/projects/${projectId}/members`),
    () => as(owner).post(`/api/projects/${projectId}/members`).send({ identifier: 'someone', role: 'Viewer' }),
    () => as(owner).patch(`/api/projects/${projectId}/members/${target}`).send({ role: 'Viewer' }),
    () => as(owner).post(`/api/projects/${projectId}/transfer-ownership`).send({ userId: target, confirm: true }),
    () => as(owner).delete(`/api/projects/${projectId}/members/${target}`),
  ];
  for (const call of calls) assertGeneric500(await whileBroken(t, 'Project', {}, call));
  // Nothing changed: the contributor is still a member with the same role.
  const members = await as(owner).get(`/api/projects/${projectId}/members`);
  assert.equal(members.body.members.find((m) => m.userId === target)?.role, 'Contributor');
});

// ---------------------------------------------------------------- lib/projectAccess.js (loadProjectForViewer)

test('reading a project for a viewer: a bad ID is 400 and an unknown project is 404', async () => {
  const bad = await as(owner).get('/api/projects/not-an-id/milestones');
  assert.equal(bad.status, 400);
  assert.equal(bad.body.message, 'Invalid project ID.');
  const unknown = await as(owner).get(`/api/projects/${randomId()}/milestones`);
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.message, 'Project not found.');
});

// ================================================================ final coverage pass (run 5 -> 100 %)
// Each test below closes one branch that the run-5 coverage report (lcov) still showed as never taken.

// A member whose account was deleted afterwards: the project still lists them, but User.findById() finds nobody.
async function projectWithGhost(name) {
  const id = (await as(owner).post('/api/projects').send({ name, visibility: 'Private' })).body.project._id;
  const ghost = await signup(app, 'Gone Ghost');
  const added = await as(owner).post(`/api/projects/${id}/members`).send({ identifier: ghost.user.username, role: 'Contributor' });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  await User.deleteOne({ _id: ghost.user.id });
  return { id, ghostId: ghost.user.id };
}

test('permissions: nobody, not even the Owner, may act on the Owner', () => {
  assert.equal(canActOnMember('Owner', 'Owner'), false);
  assert.equal(canActOnMember('Admin', 'Owner'), false);
});

test('projectSetup: a missing identifier is empty, 255 characters is too long, 254 is accepted (boundary values)', () => {
  assert.equal(normalizeIdentifier(undefined), '');
  assert.equal(normalizeIdentifier(null), '');
  assert.equal(normalizeIdentifier('  @Riya '), 'riya');
  assert.deepEqual(readStartingMembers([{ identifier: 'a'.repeat(255) }]), { ok: false, message: 'An email or username is too long.' });
  const ok = readStartingMembers([{ identifier: 'a'.repeat(254) }]);
  assert.equal(ok.ok, true);
  assert.equal(ok.members[0].role, 'Contributor', 'the default role');
});

test('projectSetup: the same nameless person by email and by username is "listed more than once"; users without email/username never match', () => {
  const users = [
    { _id: 'u1', email: 'nameless@example.com', username: 'nameless' },
    { _id: 'u2' }, // no email, no username (old record)
  ];
  const twice = matchStartingMembers(
    [
      { identifier: 'nameless@example.com', role: 'Viewer' },
      { identifier: 'nameless', role: 'Viewer' },
    ],
    users,
    'creator'
  );
  assert.deepEqual(twice, { ok: false, status: 400, message: 'nameless is listed more than once.' });
  const unknown = matchStartingMembers([{ identifier: 'ghost', role: 'Viewer' }], users, 'creator');
  assert.equal(unknown.status, 404);
  assert.deepEqual(unknown.unknown, ['ghost']);
});

test('US-01 sign up: name 81 characters and password 129 characters are refused (boundary values)', async () => {
  const long = await request(app)
    .post('/api/auth/signup')
    .send({ name: 'n'.repeat(81), email: 'long-name@example.com', password: 'long enough pass' });
  assert.equal(long.status, 400);
  assert.equal(long.body.message, 'Name must be 80 characters or fewer.');
  const pass = await request(app)
    .post('/api/auth/signup')
    .send({ name: 'Pass Word', email: 'long-pass@example.com', password: 'p'.repeat(129) });
  assert.equal(pass.status, 400);
  assert.equal(pass.body.message, 'Password must be 128 characters or fewer.');
  const ok = await request(app)
    .post('/api/auth/signup')
    .send({ name: 'n'.repeat(80), email: 'just-fits@example.com', password: 'p'.repeat(128) });
  assert.equal(ok.status, 201, 'name 80 and password 128 are accepted');
});

test('US-01 sign up with a name that has no letters or digits gets a "developer…" username', async () => {
  const res = await request(app)
    .post('/api/auth/signup')
    .send({ name: '!!! ???', email: 'symbols@example.com', password: 'long enough pass' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.match(res.body.user.username, /^developer[0-9a-f]{4}$/);
});

test('US-02 log in with an empty body: email and password are required (400)', async () => {
  const res = await request(app).post('/api/auth/login').send({});
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'Email and password are required.');
});

test('US-02 an account stored without a skills list logs in and reads its profile with skills []', async () => {
  const old = await signup(app, 'Old Skills');
  await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(old.user.id) }, { $set: { skills: null } });
  const login = await request(app).post('/api/auth/login').send({ email: old.email, password: old.password });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.deepEqual(login.body.user.skills, []);
  const me = await authed(app, login.body.accessToken).get('/api/profile/me');
  assert.equal(me.status, 200);
  assert.deepEqual(me.body.user.skills, []);
});

test('refresh without any cookie, or with only other cookies: "No active session." (401)', async () => {
  const none = await request(app).post('/api/auth/refresh');
  assert.equal(none.status, 401);
  assert.equal(none.body.message, 'No active session.');
  const other = await request(app).post('/api/auth/refresh').set('Cookie', 'theme=dark; lang=en');
  assert.equal(other.status, 401);
  assert.equal(other.body.message, 'No active session.');
});

test('US-05 headline: 121 characters is refused, 120 is saved (boundary values)', async () => {
  const long = await as(contributor)
    .patch('/api/profile/me')
    .send({ headline: 'h'.repeat(121) });
  assert.equal(long.status, 400);
  assert.equal(long.body.message, 'Headline must be 120 characters or fewer.');
  const ok = await as(contributor)
    .patch('/api/profile/me')
    .send({ headline: 'h'.repeat(120) });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.headline, 'h'.repeat(120));
});

test('public profile: a username that is not valid at all (readUsername gives null) is 404', async () => {
  for (const name of ['!!', 'a b']) {
    const res = await as(owner).get(`/api/profile/users/${encodeURIComponent(name)}`);
    assert.equal(res.status, 404, name);
  }
});

test('profile lists: followers, following and projects of an invalid username are 404 without a lookup', async () => {
  for (const list of ['followers', 'following', 'projects']) {
    const res = await as(owner).get(`/api/profile/users/${encodeURIComponent('a b')}/${list}`);
    assert.equal(res.status, 404, list);
  }
});

test('US-08 create a project with no name field at all: "Project name is required." (400)', async () => {
  const res = await as(owner).post('/api/projects').send({ description: 'nameless', visibility: 'Private' });
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'Project name is required.');
});

test('people search: a person stored without a skills list is shown with skills []', async () => {
  const raw = await User.collection.insertOne({
    name: 'Raw Person',
    username: 'rawperson',
    email: 'raw-person@example.com',
    profileDiscoverable: true,
    updatedAt: new Date(),
  });
  try {
    const res = await as(owner).get('/api/profile/people?q=rawperson');
    assert.equal(res.status, 200);
    const person = res.body.people.find((p) => p.username === 'rawperson');
    assert.ok(person, 'found');
    assert.deepEqual(person.skills, []);
  } finally {
    await User.collection.deleteOne({ _id: raw.insertedId });
  }
});

test('avatar lib: an unknown extension is stored as application/octet-stream; a foreign name is never looked up', async () => {
  assert.equal(avatarMimeType('photo.gif'), 'application/octet-stream');
  assert.equal(avatarMimeType('photo.png'), 'image/png');
  assert.equal(await findAvatar('../../etc/passwd'), null);
  const url = await saveAvatar(randomId(), jpegBytes(), 'gif');
  const filename = url.split('/').pop();
  const [stored] = await avatarsBucket().find({ filename }).toArray();
  assert.equal(stored.metadata.contentType, 'application/octet-stream');
  await avatarsBucket().delete(stored._id);
});

test('avatar lib: removing a photo never fails, even if GridFS refuses to delete or the old-folder file cannot be removed', async (t) => {
  const userId = owner.user.id;
  const url = await saveAvatar(userId, jpegBytes(), 'jpg');
  const remove = t.mock.method(mongoose.mongo.GridFSBucket.prototype, 'delete', async () => {
    throw new Error('GridFS refused');
  });
  const rm = t.mock.method(fsp, 'rm', async () => {
    throw new Error('disk busy');
  });
  await removeAvatarFile(url); // must resolve
  assert.equal(remove.mock.callCount(), 1, 'GridFS delete was tried');
  assert.equal(rm.mock.callCount(), 1, 'the old-folder file was tried');
  remove.mock.restore();
  rm.mock.restore();
  await removeAvatarFile(url); // clean up for real
  assert.equal(
    (
      await avatarsBucket()
        .find({ filename: url.split('/').pop() })
        .toArray()
    ).length,
    0
  );
});

test('US-05 photo replace and remove still answer 200 when cleaning up the old photo throws', async (t) => {
  const person = await signup(app, 'Photo Person');
  const upload = (bytes, filename, contentType) =>
    authed(app, person.token).post('/api/profile/me/avatar').attach('avatar', bytes, { filename, contentType });
  const first = await upload(jpegBytes(2048), 'one.jpg', 'image/jpeg');
  assert.equal(first.status, 200, JSON.stringify(first.body));
  // fs.rm throwing straight away (not a rejected promise) makes removeAvatarFile itself reject,
  // so the routes' own `.catch(() => {})` is what keeps the answer 200.
  const rm = t.mock.method(fsp, 'rm', () => {
    throw new Error('rm exploded');
  });
  const second = await upload(pngBytes(2048), 'two.png', 'image/png');
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.match(second.body.user.avatarUrl, /\.png$/);
  const removed = await authed(app, person.token).delete('/api/profile/me/avatar');
  assert.equal(removed.status, 200);
  assert.equal(removed.body.user.avatarUrl, '');
  assert.ok(rm.mock.callCount() >= 2);
});

test('US-08 create: description of 2,001 characters is refused, 2,000 is accepted (boundary values)', async () => {
  const long = await as(owner)
    .post('/api/projects')
    .send({ name: 'Long text', description: 'd'.repeat(2001) });
  assert.equal(long.status, 400);
  assert.equal(long.body.message, 'Description must be 2,000 characters or fewer.');
  const ok = await as(owner)
    .post('/api/projects')
    .send({ name: 'Long text', description: 'd'.repeat(2000) });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
});

test('discover: a public project stored without a members list is shown with members []', async () => {
  const raw = await Project.collection.insertOne({
    name: 'Rawdiscover',
    visibility: 'Public',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  try {
    const res = await as(owner).get('/api/projects/discover?q=Rawdiscover');
    assert.equal(res.status, 200);
    const found = res.body.projects.find((p) => p.name === 'Rawdiscover');
    assert.ok(found);
    assert.deepEqual(found.members, []);
  } finally {
    await Project.collection.deleteOne({ _id: raw.insertedId });
  }
});

test('US-08 open / edit a project: a bad ID is 400 and an unknown project is 404', async () => {
  for (const send of [(url) => as(owner).get(url), (url) => as(owner).patch(url).send({ description: 'x' })]) {
    const bad = await send('/api/projects/not-an-id');
    assert.equal(bad.status, 400);
    assert.equal(bad.body.message, 'Invalid project ID.');
    const unknown = await send(`/api/projects/${randomId()}`);
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.message, 'Project not found.');
  }
});

test('US-08 edit: description over 2,000, tags not a list or over 20, progress not a number / below 0 / above 100', async () => {
  const url = `/api/projects/${projectId}`;
  const refused = [
    [{ description: 'd'.repeat(2001) }, 'Description must be 2,000 characters or fewer.'],
    [{ tags: 'not-a-list' }, 'Project tags must be a list of at most 20 items.'],
    [{ tags: Array.from({ length: 21 }, (_, i) => `t${i}`) }, 'Project tags must be a list of at most 20 items.'],
    [{ progress: 'lots' }, 'Progress must be between 0 and 100.'],
    [{ progress: -1 }, 'Progress must be between 0 and 100.'],
    [{ progress: 101 }, 'Progress must be between 0 and 100.'],
  ];
  for (const [body, message] of refused) {
    const res = await as(owner).patch(url).send(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.message, message);
  }
  const ok = await as(owner)
    .patch(url)
    .send({ tags: Array.from({ length: 20 }, (_, i) => `t${i}`), progress: 100 });
  assert.equal(ok.status, 200, '20 tags and progress 100 are accepted');
});

test('US-08 edit the repository link: the activity feed calls it "repository"', async () => {
  const res = await as(owner).patch(`/api/projects/${projectId}`).send({ githubRepo: 'acme/white-box' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const event = await Activity.findOne({ project: projectId, type: 'project.updated' }).sort({ createdAt: -1, _id: -1 }).lean();
  assert.equal(event.summary, 'updated the project repository');
});

test('US-09 add member without an identifier: "Enter the email or username" (400)', async () => {
  const res = await as(owner).post(`/api/projects/${projectId}/members`).send({ role: 'Viewer' });
  assert.equal(res.status, 400);
  assert.equal(res.body.message, 'Enter the email or username of the person to add.');
});

test('US-09 change role of someone who is not a member: 404; remove with a bad user ID: 400', async () => {
  const change = await as(owner).patch(`/api/projects/${projectId}/members/${randomId()}`).send({ role: 'Viewer' });
  assert.equal(change.status, 404);
  assert.equal(change.body.message, 'That person is not a member of this project.');
  const remove = await as(owner).delete(`/api/projects/${projectId}/members/not-an-id`);
  assert.equal(remove.status, 400);
  assert.equal(remove.body.message, 'Invalid user ID.');
});

test('US-09 a member whose account was deleted: listed as "Former member", role change and removal logged as "a former user"', async () => {
  const { id, ghostId } = await projectWithGhost('Ghost team');
  const list = await as(owner).get(`/api/projects/${id}/members`);
  const ghost = list.body.members.find((m) => m.userId === ghostId);
  assert.deepEqual(
    { name: ghost.name, username: ghost.username, avatarUrl: ghost.avatarUrl },
    { name: 'Former member', username: '', avatarUrl: '' }
  );

  const changed = await as(owner).patch(`/api/projects/${id}/members/${ghostId}`).send({ role: 'Viewer' });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  const roleEvent = await Activity.findOne({ project: id, type: 'member.role_changed' }).lean();
  assert.equal(roleEvent.summary, "changed a former user's role from Contributor to Viewer");

  const removed = await as(owner).delete(`/api/projects/${id}/members/${ghostId}`);
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  const removeEvent = await Activity.findOne({ project: id, type: 'member.removed' }).lean();
  assert.equal(removeEvent.summary, 'removed a former user from the project');
});

test('ownership transfer to a member whose account was deleted is logged as "a member"', async () => {
  const { id, ghostId } = await projectWithGhost('Ghost heir');
  const res = await as(owner).post(`/api/projects/${id}/transfer-ownership`).send({ userId: ghostId, confirm: true });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const event = await Activity.findOne({ project: id, type: 'member.ownership_transferred' }).lean();
  assert.equal(event.summary, 'made a member the Owner and became an Admin');
});
