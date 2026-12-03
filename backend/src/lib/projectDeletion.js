import Activity from '../models/Activity.js';
import Channel from '../models/Channel.js';
import Decision from '../models/Decision.js';
import DocPage from '../models/DocPage.js';
import GithubConnection from '../models/GithubConnection.js';
import GithubFeedKey from '../models/GithubFeedKey.js';
import GithubOAuthCancelledState from '../models/GithubOAuthCancelledState.js';
import GithubOAuthState from '../models/GithubOAuthState.js';
import Invitation from '../models/Invitation.js';
import JoinRequest from '../models/JoinRequest.js';
import Message from '../models/Message.js';
import Milestone from '../models/Milestone.js';
import Notification from '../models/Notification.js';
import PortfolioStat from '../models/PortfolioStat.js';
import ProjectFile from '../models/ProjectFile.js';
import ProjectQuery from '../models/ProjectQuery.js';
import Task from '../models/Task.js';
import TaskComment from '../models/TaskComment.js';
import WebhookDelivery from '../models/WebhookDelivery.js';
import { decryptToken } from './githubCrypto.js';
import { removeProjectWebhook } from './githubWebhookSetup.js';
import { deleteFileBytes } from './projectFiles.js';

/*
 * [Final fixes] Delete a project (Owner only).
 *
 *   DELETE /api/projects/:id   body { confirmName }   (routes/projects.js)
 *
 * Rules
 *   - Only the Owner may delete the project. Admins can still edit it (PATCH), but not delete it.
 *   - The Owner must type the project's name exactly (confirmName), because deleting cannot be undone.
 *
 * What is removed
 *   The project itself and everything that belongs to it: tasks, task comments, milestones, channels and
 *   messages (thread replies included), decisions, documentation pages, uploaded files (their GridFS bytes
 *   too), activity feed entries, notifications about it, invitations, join requests, queries, portfolio
 *   numbers and the GitHub connection. The repository webhook is taken off GitHub while the stored token
 *   still works (best effort, like Disconnect). The webhook delivery log only loses the link to the project.
 *   Nothing outside the project changes: users, public posts and direct messages stay.
 */

export const OWNER_ONLY_DELETE_MESSAGE = 'Only the project Owner can delete the project.';
export const CONFIRM_NAME_MESSAGE = 'Type the project name exactly to confirm that you want to delete it.';

// checkProjectDeletion(role, projectName, confirmName) -> { ok: true } | { ok: false, status, message }
export function checkProjectDeletion(role, projectName, confirmName) {
  if (role !== 'Owner') return { ok: false, status: 403, message: OWNER_ONLY_DELETE_MESSAGE };
  if (typeof confirmName !== 'string' || confirmName.trim() !== String(projectName || '').trim()) {
    return { ok: false, status: 400, message: CONFIRM_NAME_MESSAGE };
  }
  return { ok: true };
}

// The members who must be told (live) that the project is gone: everyone except the person deleting it.
export function membersToNotify(members, deletedBy) {
  const ids = (members || []).map((member) => String(member?.user?._id || member?.user || '')).filter(Boolean);
  return [...new Set(ids)].filter((id) => id !== String(deletedBy));
}

/*
 * Takes the repository webhook off GitHub for a project that is being deleted. Never throws.
 * decrypt and remove are passed in so the tests can drive every path without GitHub.
 *   -> { attempted: false, reason: 'no_webhook' | 'no_token' } | { attempted: true, removed, reason? }
 */
export async function removeGithubWebhookForProject(connection, { decrypt = decryptToken, remove = removeProjectWebhook } = {}) {
  if (!connection?.webhook?.hookId) return { attempted: false, reason: 'no_webhook' };
  let accessToken = null;
  try {
    accessToken = connection.encryptedToken ? decrypt(connection.encryptedToken) : null;
  } catch {
    accessToken = null;
  }
  if (!accessToken) return { attempted: false, reason: 'no_token' };
  try {
    const result = await remove({ connection, accessToken });
    return { attempted: true, removed: result?.removed === true, reason: result?.reason };
  } catch {
    return { attempted: true, removed: false, reason: 'error' };
  }
}

// Collections that hold a `project` field pointing at the deleted project.
const OWNED_BY_PROJECT = [
  ['tasks', Task],
  ['taskComments', TaskComment],
  ['milestones', Milestone],
  ['channels', Channel],
  ['messages', Message],
  ['decisions', Decision],
  ['docs', DocPage],
  ['activity', Activity],
  ['notifications', Notification],
  ['invitations', Invitation],
  ['joinRequests', JoinRequest],
  ['queries', ProjectQuery],
  ['portfolioStats', PortfolioStat],
  ['githubConnections', GithubConnection],
  ['githubOAuthStates', GithubOAuthState],
  ['githubOAuthCancelledStates', GithubOAuthCancelledState],
  ['githubFeedKeys', GithubFeedKey],
];

/*
 * deleteProjectData(projectId, deps?) -> { removed: { tasks, messages, ..., files }, webhook }
 * Call it after the project document itself is deleted.
 */
export async function deleteProjectData(projectId, deps = {}) {
  const removed = {};

  // 1. GitHub webhook first, while the stored token can still be read.
  const connection = await GithubConnection.findOne({ project: projectId }).select('+encryptedToken').lean();
  const webhook = await removeGithubWebhookForProject(connection, deps);

  // 2. Uploaded file bytes (GridFS), then their records below.
  const files = await ProjectFile.find({ project: projectId }).select('storageId').lean();
  for (const file of files) await deleteFileBytes(file.storageId);
  removed.files = (await ProjectFile.deleteMany({ project: projectId })).deletedCount;

  // 3. Everything else that belongs to the project.
  for (const [key, Model] of OWNED_BY_PROJECT) {
    removed[key] = (await Model.deleteMany({ project: projectId })).deletedCount;
  }

  // 4. The webhook delivery log is kept; it only forgets this project.
  await WebhookDelivery.updateMany({ projects: projectId }, { $pull: { projects: projectId } });

  return { removed, webhook };
}
