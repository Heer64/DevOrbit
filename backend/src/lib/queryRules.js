/*
 * [Sprint 7 · Auth: Queries] Project Queries: rules only (no Express or Mongoose), unit tested in
 * backend/test/queryRules.test.js. Routes: routes/queries.js. Model: models/ProjectQuery.js.
 *
 * What it is: on a Public project's public page, a logged-in user who is not a member can ask the
 * team a question about the project ("Is this still active?", "Which stack do you use?"). The
 * project's members answer it in the project's Queries tab. It is not the project chat (members
 * talk to each other there) and not a direct message (that goes to one person): a query goes to the
 * whole team, has replies and a status, and stays with the project.
 *
 * Who may do what
 *   ask        logged in, NOT a member, project is Public                (members use the project chat)
 *   see        the person who asked (while the project is Public, or once they are a member),
 *              and every member of the project (Viewers included)
 *   reply      Owner, Admin, Contributor (team answer), and the person who asked (follow-up)
 *              Viewers can read queries but not answer, the same as in project channels
 *   mark answered / reopen   the same people who may reply
 *
 * Spam limits
 *   - a question or reply is 1-1000 characters
 *   - at most QUERY_HOURLY_LIMIT new queries per person per hour (all projects together)
 *   - at most QUERY_OPEN_LIMIT open queries per person per project
 *   - at most QUERY_MAX_REPLIES replies per query
 */

export const QUERY_STATUSES = ['open', 'answered'];
export const QUERY_LIST_FILTERS = ['all', 'open', 'answered'];
export const QUERY_BODY_MAX = 1000;
export const QUERY_MAX_REPLIES = 50;
export const QUERY_HOURLY_LIMIT = 5;
export const QUERY_OPEN_LIMIT = 3;
export const QUERY_ANSWER_ROLES = ['Owner', 'Admin', 'Contributor'];

export const QUERY_MESSAGES = {
  bodyRequired: 'Write your question first.',
  replyRequired: 'Write a reply first.',
  bodyTooLong: `Keep it to ${QUERY_BODY_MAX} characters or fewer.`,
  member: 'You are a member of this project. Ask your team in the project chat instead.',
  notPublic: 'Queries can only be sent to Public projects.',
  notFound: 'Query not found.',
  hourly: `You can send at most ${QUERY_HOURLY_LIMIT} queries per hour. Please try again later.`,
  open: `You already have ${QUERY_OPEN_LIMIT} open queries for this project. Wait for an answer first.`,
  maxReplies: `This query already has ${QUERY_MAX_REPLIES} replies. Please start a new query.`,
  cannotReply: 'Only project members who can post (Owner, Admin, Contributor) and the person who asked can reply.',
  cannotChange: 'Only project members who can post and the person who asked can change the status.',
  badStatus: `Status must be one of: ${QUERY_STATUSES.join(', ')}.`,
  badFilter: `Status filter must be one of: ${QUERY_LIST_FILTERS.join(', ')}.`,
};

export function canAnswerQuery(role) {
  return QUERY_ANSWER_ROLES.includes(role);
}

// Ask: { ok: true } or { ok: false, status, code, message }.
export function checkCanAsk({ role, visibility }) {
  if (role) return { ok: false, status: 409, code: 'already_member', message: QUERY_MESSAGES.member };
  if (visibility !== 'Public') return { ok: false, status: 403, code: 'not_public', message: QUERY_MESSAGES.notPublic };
  return { ok: true };
}

// Spam limits for a new query. recentCount = my queries in the last hour, openCount = my open ones here.
export function checkAskLimits({ recentCount = 0, openCount = 0 } = {}) {
  if (recentCount >= QUERY_HOURLY_LIMIT) return { ok: false, status: 429, code: 'rate_limited', message: QUERY_MESSAGES.hourly };
  if (openCount >= QUERY_OPEN_LIMIT) return { ok: false, status: 429, code: 'too_many_open', message: QUERY_MESSAGES.open };
  return { ok: true };
}

/*
 * Whether this person may see a query at all.
 *   role       their role in the project, or null
 *   isAuthor   they asked it
 *   visibility the project's visibility now
 * A Private project's queries stay visible to its members; the asker keeps access only while the
 * project is Public (or once they joined).
 */
export function canSeeQuery({ role, isAuthor, visibility }) {
  if (role) return true;
  return Boolean(isAuthor) && visibility === 'Public';
}

export function canReplyToQuery({ role, isAuthor, visibility }) {
  if (canAnswerQuery(role)) return true;
  return Boolean(isAuthor) && canSeeQuery({ role, isAuthor, visibility });
}

export const canChangeQueryStatus = canReplyToQuery;

// Text of a question or a reply -> { ok: true, value } or { ok: false, message }.
export function readQueryText(raw, { reply = false } = {}) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return { ok: false, message: reply ? QUERY_MESSAGES.replyRequired : QUERY_MESSAGES.bodyRequired };
  if (value.length > QUERY_BODY_MAX) return { ok: false, message: QUERY_MESSAGES.bodyTooLong };
  return { ok: true, value };
}

export function readQueryStatus(raw) {
  return QUERY_STATUSES.includes(raw) ? { ok: true, value: raw } : { ok: false, message: QUERY_MESSAGES.badStatus };
}

// ?status= for the list. Missing means 'all'.
export function readQueryListFilter(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: 'all' };
  return QUERY_LIST_FILTERS.includes(raw) ? { ok: true, value: raw } : { ok: false, message: QUERY_MESSAGES.badFilter };
}

// A follow-up from the asker reopens an answered query; a team reply keeps the status as it is.
export function statusAfterReply({ status, fromTeam }) {
  if (!fromTeam && status === 'answered') return 'open';
  return QUERY_STATUSES.includes(status) ? status : 'open';
}

// Where a notification about the query opens: the workspace tab for members, the public page for the asker.
export function queryLink(projectId, queryId, { forMember }) {
  const project = encodeURIComponent(String(projectId));
  const query = encodeURIComponent(String(queryId));
  return forMember ? `/project/${project}?tab=queries&query=${query}` : `/discover/${project}?tab=queries&query=${query}`;
}

export function shortText(text, max = 80) {
  const value = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

const idOf = (value) => (value === null || value === undefined ? '' : String(value?._id || value));

/*
 * A person as the viewer may see them.
 *   Members see the asker's name, username and avatar (to open their profile).
 *   The asker sees team members by name only, like the public page's member list.
 */
function personView(user, { full }) {
  if (!user || typeof user !== 'object') return { name: 'Deleted user' };
  const name = typeof user.name === 'string' && user.name.trim() ? user.name.trim() : 'Deleted user';
  if (!full) return { name };
  return { _id: idOf(user._id), name, username: user.username || '', avatarUrl: user.avatarUrl || '' };
}

/*
 * One stored query (author, replies.author and answeredBy populated with name username avatarUrl)
 * -> what this viewer receives.
 */
export function toQueryView(query, { viewerId, role, visibility }) {
  const isAuthor = idOf(query.author) === String(viewerId);
  const isMemberViewer = Boolean(role);
  const replies = Array.isArray(query.replies) ? query.replies : [];
  return {
    _id: idOf(query._id),
    project: idOf(query.project),
    body: query.body,
    status: query.status,
    author: isMemberViewer || isAuthor ? personView(query.author, { full: isMemberViewer }) : { name: 'Someone' },
    mine: isAuthor,
    createdAt: query.createdAt,
    lastActivityAt: query.lastActivityAt || query.createdAt,
    answeredAt: query.answeredAt || null,
    answeredBy: query.answeredBy ? personView(query.answeredBy, { full: false }) : null,
    replyCount: replies.length,
    replies: replies.map((reply) => ({
      _id: idOf(reply._id),
      body: reply.body,
      fromTeam: Boolean(reply.fromTeam),
      mine: idOf(reply.author) === String(viewerId),
      // The asker's own follow-ups and team replies by name only for the asker; members see full details.
      author: personView(reply.author, { full: isMemberViewer }),
      createdAt: reply.createdAt,
    })),
    canReply: canReplyToQuery({ role, isAuthor, visibility }) && replies.length < QUERY_MAX_REPLIES,
    canChangeStatus: canChangeQueryStatus({ role, isAuthor, visibility }),
  };
}

/*
 * ---------------------------------------------------------------------------
 * [Sprint 7 · Auth: Queries] What this file does
 * Rules for project Queries: who may ask, see, reply and change the status,
 * the length and spam limits, links for notifications, and what each viewer
 * receives. No database code, so it is unit tested.
 * ---------------------------------------------------------------------------
 */
