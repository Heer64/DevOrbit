import { Router } from 'express';

import Project from '../models/Project.js';
import ProjectQuery from '../models/ProjectQuery.js';
import { requireAuth } from '../middleware/auth.js';
import { memberRole, validId } from '../lib/projectAccess.js';
import { createNotification, createPersonalNotification } from '../lib/notifications.js';
import {
  QUERY_MAX_REPLIES,
  QUERY_MESSAGES,
  canAnswerQuery,
  canChangeQueryStatus,
  canReplyToQuery,
  canSeeQuery,
  checkAskLimits,
  checkCanAsk,
  queryLink,
  readQueryListFilter,
  readQueryStatus,
  readQueryText,
  shortText,
  statusAfterReply,
  toQueryView,
} from '../lib/queryRules.js';

/*
 * [Sprint 7 · Auth: Queries] Project Queries, mounted at /api/projects/:id/queries (login required).
 * Rules: lib/queryRules.js. Model: models/ProjectQuery.js.
 *
 * GET    /                      ?status=all|open|answered
 *        -> { queries, role, canAsk, canAnswer }
 *        Members: every query of the project. A non-member of a Public project: only their own.
 *        A non-member of a Private project: 403. Newest activity first, at most 100.
 * POST   /                      { body }        -> 201 { query }
 *        Non-members of a Public project only (409 already_member, 403 not_public).
 *        1-1000 characters (400). Spam limits answer 429 (rate_limited, too_many_open).
 *        Members who can answer (Owner, Admin, Contributor) get a "Project query" notification.
 * POST   /:queryId/replies      { body }        -> 201 { query }
 *        Owner, Admin, Contributor (team answer) or the person who asked (follow-up); 403 otherwise.
 *        A team answer notifies the asker ("Query answered"); a follow-up notifies the team and
 *        reopens an answered query. 409 once a query has 50 replies.
 * PATCH  /:queryId              { status: 'open' | 'answered' }  -> { query }
 *        Same people as replies.
 *
 * Queries the caller may not see answer 404 (not 403), so nobody can tell which queries exist.
 * Separate from project chat (routes/channels.js) and direct messages (routes/directMessages.js).
 */
const router = Router({ mergeParams: true });
router.use(requireAuth);

const PEOPLE = 'name username avatarUrl';
const LIST_LIMIT = 100;
const HOUR_MS = 60 * 60 * 1000;

function fail(res, status, message, code) {
  return res.status(status).json(code ? { message, code } : { message });
}

// The project with members, and the caller's role (null for a non-member). Answers 400/404 itself.
async function loadProject(req, res) {
  if (!validId(req.params.id)) {
    fail(res, 400, 'Invalid project ID.');
    return null;
  }
  const project = await Project.findById(req.params.id).select('name visibility members').lean();
  if (!project) {
    fail(res, 404, 'Project not found.');
    return null;
  }
  return { project, role: memberRole(project, req.user.id) };
}

function populated(query) {
  return query.populate('author', PEOPLE).populate('replies.author', PEOPLE).populate('answeredBy', PEOPLE);
}

async function loadQueryFor(req, res, loaded) {
  if (!validId(req.params.queryId)) {
    fail(res, 404, QUERY_MESSAGES.notFound);
    return null;
  }
  const query = await populated(ProjectQuery.findOne({ _id: req.params.queryId, project: loaded.project._id })).lean();
  if (!query) {
    fail(res, 404, QUERY_MESSAGES.notFound);
    return null;
  }
  const isAuthor = String(query.author?._id || query.author) === req.user.id;
  if (!canSeeQuery({ role: loaded.role, isAuthor, visibility: loaded.project.visibility })) {
    fail(res, 404, QUERY_MESSAGES.notFound);
    return null;
  }
  return { query, isAuthor };
}

const viewFor = (req, loaded) => (query) =>
  toQueryView(query, { viewerId: req.user.id, role: loaded.role, visibility: loaded.project.visibility });

// Members who can answer (Owner, Admin, Contributor), except the person who acted.
function answererIds(project, exceptId) {
  return (project.members || [])
    .filter((membership) => canAnswerQuery(membership.role))
    .map((membership) => String(membership.user))
    .filter((id) => id !== String(exceptId));
}

async function notifyTeam({ project, actorId, query, summary }) {
  const link = queryLink(project._id, query._id, { forMember: true });
  await Promise.all(
    answererIds(project, actorId).map((recipient) =>
      createNotification({
        recipient,
        type: 'query',
        project: project._id,
        actor: actorId,
        summary,
        targetType: 'query',
        targetId: query._id,
        targetLabel: shortText(query.body, 120),
        link,
      })
    )
  );
}

// ------------------------------------------------------------------------------------- list

router.get('/', async (req, res, next) => {
  try {
    const loaded = await loadProject(req, res);
    if (!loaded) return undefined;
    const { project, role } = loaded;
    if (!role && project.visibility !== 'Public') return fail(res, 403, 'You do not have access to this project.');

    const filter = readQueryListFilter(req.query.status);
    if (!filter.ok) return fail(res, 400, filter.message);

    const where = { project: project._id };
    if (!role) where.author = req.user.id; // a non-member only ever sees their own queries
    if (filter.value !== 'all') where.status = filter.value;

    const rows = await populated(ProjectQuery.find(where).sort({ lastActivityAt: -1, _id: -1 }).limit(LIST_LIMIT)).lean();
    return res.json({
      queries: rows.map(viewFor(req, loaded)),
      role: role || null,
      canAsk: checkCanAsk({ role, visibility: project.visibility }).ok,
      canAnswer: canAnswerQuery(role),
    });
  } catch (error) {
    return next(error);
  }
});

// ------------------------------------------------------------------------------------- ask

router.post('/', async (req, res, next) => {
  try {
    const loaded = await loadProject(req, res);
    if (!loaded) return undefined;
    const { project, role } = loaded;

    const allowed = checkCanAsk({ role, visibility: project.visibility });
    if (!allowed.ok) return fail(res, allowed.status, allowed.message, allowed.code);

    const text = readQueryText(req.body?.body);
    if (!text.ok) return fail(res, 400, text.message);

    const [recentCount, openCount] = await Promise.all([
      ProjectQuery.countDocuments({ author: req.user.id, createdAt: { $gte: new Date(Date.now() - HOUR_MS) } }),
      ProjectQuery.countDocuments({ project: project._id, author: req.user.id, status: 'open' }),
    ]);
    const limits = checkAskLimits({ recentCount, openCount });
    if (!limits.ok) return fail(res, limits.status, limits.message, limits.code);

    const created = await ProjectQuery.create({
      project: project._id,
      author: req.user.id,
      body: text.value,
      lastActivityAt: new Date(),
    });

    await notifyTeam({ project, actorId: req.user.id, query: created, summary: `asked a question about ${project.name}` });

    const query = await populated(ProjectQuery.findById(created._id)).lean();
    return res.status(201).json({ query: viewFor(req, loaded)(query) });
  } catch (error) {
    return next(error);
  }
});

// ------------------------------------------------------------------------------------- reply

router.post('/:queryId/replies', async (req, res, next) => {
  try {
    const loaded = await loadProject(req, res);
    if (!loaded) return undefined;
    const found = await loadQueryFor(req, res, loaded);
    if (!found) return undefined;
    const { project, role } = loaded;
    const { query, isAuthor } = found;

    if (!canReplyToQuery({ role, isAuthor, visibility: project.visibility })) return fail(res, 403, QUERY_MESSAGES.cannotReply);

    const text = readQueryText(req.body?.body, { reply: true });
    if (!text.ok) return fail(res, 400, text.message);

    const fromTeam = canAnswerQuery(role);
    const nextStatus = statusAfterReply({ status: query.status, fromTeam });
    const now = new Date();
    const set = { lastActivityAt: now, status: nextStatus };
    if (nextStatus === 'open') Object.assign(set, { answeredBy: null, answeredAt: null });

    // The size check is part of the update, so two replies racing cannot go past the limit.
    const updated = await ProjectQuery.findOneAndUpdate(
      { _id: query._id, [`replies.${QUERY_MAX_REPLIES - 1}`]: { $exists: false } },
      { $push: { replies: { author: req.user.id, body: text.value, fromTeam, createdAt: now } }, $set: set },
      { new: true }
    );
    if (!updated) return fail(res, 409, QUERY_MESSAGES.maxReplies, 'too_many_replies');

    const askerId = String(query.author?._id || query.author);
    if (fromTeam && askerId !== req.user.id) {
      // The asker is usually not a member, so this is a personal notification that opens the public page.
      const askerRole = memberRole(project, askerId);
      await createPersonalNotification({
        recipient: askerId,
        type: 'query_reply',
        project: project._id,
        actor: req.user.id,
        summary: `answered your query about ${project.name}`,
        targetType: 'query',
        targetId: query._id,
        targetLabel: shortText(query.body, 120),
        link: queryLink(project._id, query._id, { forMember: Boolean(askerRole) }),
      });
    } else if (!fromTeam) {
      await notifyTeam({ project, actorId: req.user.id, query, summary: `followed up on a query about ${project.name}` });
    }

    const view = await populated(ProjectQuery.findById(updated._id)).lean();
    return res.status(201).json({ query: viewFor(req, loaded)(view) });
  } catch (error) {
    return next(error);
  }
});

// ------------------------------------------------------------------------------------- status

router.patch('/:queryId', async (req, res, next) => {
  try {
    const loaded = await loadProject(req, res);
    if (!loaded) return undefined;
    const found = await loadQueryFor(req, res, loaded);
    if (!found) return undefined;
    const { project, role } = loaded;

    if (!canChangeQueryStatus({ role, isAuthor: found.isAuthor, visibility: project.visibility })) {
      return fail(res, 403, QUERY_MESSAGES.cannotChange);
    }
    const status = readQueryStatus(req.body?.status);
    if (!status.ok) return fail(res, 400, status.message);

    const set =
      status.value === 'answered'
        ? { status: 'answered', answeredBy: req.user.id, answeredAt: new Date() }
        : { status: 'open', answeredBy: null, answeredAt: null };
    if (found.query.status !== status.value) set.lastActivityAt = new Date();
    await ProjectQuery.updateOne({ _id: found.query._id }, { $set: set });

    const view = await populated(ProjectQuery.findById(found.query._id)).lean();
    return res.json({ query: viewFor(req, loaded)(view) });
  } catch (error) {
    return next(error);
  }
});

export default router;

/*
 * ---------------------------------------------------------------------------
 * [Sprint 7 · Auth: Queries] What this file does
 * API for project Queries: someone who is not a member asks a Public project's
 * team a question, members answer it, and either side can mark it answered or
 * reopen it. Notifications go both ways. Separate from chat and DMs.
 * ---------------------------------------------------------------------------
 */
