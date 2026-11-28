/*
 * [Sprint 7 · Auth: Public feed] Public project feed: the project's activity as a would-be joiner may see it.
 *
 * Mounted as GET /api/public/projects/:projectId/feed (routes/publicProjects.js). No login. Public
 * projects only: a Private project answers 404 exactly like a missing one (same as the US-46 page).
 *
 * The members' Activity tab (US-29) shows everything. This feed shows only events that say how the
 * project is going, and never anything the US-46 page keeps members-only (channels, messages, task
 * details, files):
 *
 *   shown, with the stored sentence        project created / completed / reopened, member added,
 *                                          invitation accepted (joined), join request approved,
 *                                          ownership transferred, milestone created / updated
 *   shown, with a generic sentence         task created  -> "added a task"
 *                                          task moved to Done -> "completed a task"
 *                                          (task titles are members-only)
 *   GitHub commits, issues, pull requests  stored sentence and GitHub link when the repository is
 *                                          public on GitHub; a generic sentence with no title or link
 *                                          when it is private on GitHub
 *   never shown                            messages, thread replies, task comments, decisions, files,
 *                                          task edits / assignments / deletes, invitations sent or
 *                                          declined, join requests asked or rejected, members removed
 *                                          or leaving, role changes, project settings changes
 *
 * Each entry: { _id, type, category, actor, summary, url, createdAt }
 *   actor  the member's display name (no username, email or ID), or the GitHub username for GitHub events
 *   url    a https://github.com/... link for GitHub events of a public repository, otherwise null
 *
 * Pure rules, no Express or Mongoose: unit tested in backend/test/publicProjectFeedRules.test.js.
 */

export const PUBLIC_FEED_PAGE_SIZE = 20;
export const PUBLIC_FEED_MAX_PAGE_SIZE = 50;

// Event types whose stored sentence is safe to show as it is.
export const PUBLIC_FEED_STORED_TYPES = [
  'project.created',
  'project.completed',
  'project.reopened',
  'member.added',
  'member.ownership_transferred',
  'invite.accepted',
  'join_request.approved',
  'milestone.created',
  'milestone.updated',
];

// GitHub events (sentence depends on whether the repository is private on GitHub).
export const PUBLIC_FEED_GITHUB_TYPES = ['github.commit', 'github.pull_request', 'github.issue'];

// Task events, always shown with a generic sentence.
export const PUBLIC_FEED_TASK_TYPES = ['task.created', 'task.status_changed'];

export const PUBLIC_FEED_CATEGORIES = {
  'project.created': 'project',
  'project.completed': 'project',
  'project.reopened': 'project',
  'member.added': 'team',
  'member.ownership_transferred': 'team',
  'invite.accepted': 'team',
  'join_request.approved': 'team',
  'milestone.created': 'milestone',
  'milestone.updated': 'milestone',
  'task.created': 'task',
  'task.status_changed': 'task',
  'github.commit': 'github',
  'github.pull_request': 'github',
  'github.issue': 'github',
};

const GENERIC_GITHUB_SUMMARY = {
  'github.commit': 'pushed a commit',
  'github.pull_request': 'updated a pull request',
  'github.issue': 'updated an issue',
};

export const PUBLIC_FEED_BAD_BEFORE = 'Invalid "before" date.';

export function readFeedLimit(raw) {
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return PUBLIC_FEED_PAGE_SIZE;
  return Math.min(value, PUBLIC_FEED_MAX_PAGE_SIZE);
}

// ?before=<ISO date> -> { ok, value: Date | null } or { ok: false, message }
export function readFeedBefore(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  const date = new Date(String(raw));
  if (Number.isNaN(date.getTime())) return { ok: false, message: PUBLIC_FEED_BAD_BEFORE };
  return { ok: true, value: date };
}

/*
 * The MongoDB filter for one project's public feed. Only the allowed types are even read, and a
 * task status change only when it moved to Done, so paging stays correct (no filtering afterwards
 * that could leave a page short).
 */
export function publicFeedFilter(projectId, before = null) {
  const filter = {
    project: projectId,
    $or: [
      { type: { $in: [...PUBLIC_FEED_STORED_TYPES, ...PUBLIC_FEED_GITHUB_TYPES, 'task.created'] } },
      { type: 'task.status_changed', 'meta.to': 'Done' },
    ],
  };
  if (before) filter.createdAt = { $lt: before };
  return filter;
}

// Only accepted invitations that really made the person a member ("accepted the invitation and joined as ...").
function isJoinedInvitation(activity) {
  return /^accepted the invitation and joined/.test(String(activity?.summary || ''));
}

export function safeGithubLink(url) {
  if (typeof url !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  return parsed.toString();
}

function actorName(activity) {
  const name = typeof activity?.actor?.name === 'string' ? activity.actor.name.trim() : '';
  if (name) return name;
  if (String(activity?.type).startsWith('github.')) {
    const author = typeof activity?.meta?.author === 'string' ? activity.meta.author.trim().slice(0, 100) : '';
    return author || 'Someone on GitHub';
  }
  return 'A member';
}

/*
 * One stored Activity (actor populated with name) -> the public entry, or null when it must not be shown.
 * repositoryPrivate: whether the project's connected repository is private on GitHub.
 */
export function toPublicFeedEntry(activity, { repositoryPrivate = false } = {}) {
  if (!activity || typeof activity.type !== 'string') return null;
  const { type } = activity;
  const base = {
    _id: activity._id,
    type,
    category: PUBLIC_FEED_CATEGORIES[type] || 'project',
    actor: actorName(activity),
    url: null,
    createdAt: activity.createdAt,
  };

  if (PUBLIC_FEED_STORED_TYPES.includes(type)) {
    if (type === 'invite.accepted' && !isJoinedInvitation(activity)) return null;
    const summary = String(activity.summary || '').trim();
    if (!summary) return null;
    return { ...base, summary: summary.slice(0, 300) };
  }

  if (type === 'task.created') return { ...base, summary: 'added a task' };
  if (type === 'task.status_changed') {
    return activity.meta?.to === 'Done' ? { ...base, summary: 'completed a task' } : null;
  }

  if (PUBLIC_FEED_GITHUB_TYPES.includes(type)) {
    if (repositoryPrivate) return { ...base, summary: GENERIC_GITHUB_SUMMARY[type] };
    const summary = String(activity.summary || '').trim() || GENERIC_GITHUB_SUMMARY[type];
    return { ...base, summary: summary.slice(0, 300), url: safeGithubLink(activity.meta?.url) };
  }

  return null;
}

export function toPublicFeed(activities = [], options = {}) {
  if (!Array.isArray(activities)) return [];
  return activities.map((activity) => toPublicFeedEntry(activity, options)).filter(Boolean);
}

/*
 * ---------------------------------------------------------------------------
 * [Sprint 7 · Auth: Public feed] What this file does
 * Rules for the public project feed: which activity events a visitor of a
 * Public project may see, and how each one is worded (task titles, messages
 * and private GitHub details are never shown). No database code, so it is
 * unit tested.
 * ---------------------------------------------------------------------------
 */
