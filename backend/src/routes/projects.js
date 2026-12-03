import { Router } from 'express';
import mongoose from 'mongoose';
import Project from '../models/Project.js';
import User from '../models/User.js';
import { requireAuth } from '../middleware/auth.js';
import { canEditProject, checkAddMember, checkRoleChange, checkRemoveMember, checkTransferOwnership } from '../lib/permissions.js';
import { logActivity, quote } from '../lib/activity.js';
import { emitToUser, revokeProjectAccess } from '../lib/realtime.js'; // [Sprint 3 · M3] US-13, US-14 · [Sprint 7 · M7] role change
import { domainTags, matchStartingMembers, readDomain, readStartingMembers, startingMemberLookup } from '../lib/projectSetup.js'; // [Sprint 1 · gaps] fixed domain list, starting members
import { checkCompletionChange, completionFields, reopenFields, touchesCompletion, OWNER_ONLY_MESSAGE, ALREADY_COMPLETED_MESSAGE, NOT_COMPLETED_MESSAGE } from '../lib/projectCompletion.js'; // [Sprint 4 · M8] US-15
import { loadProjectGithubIdentity } from '../lib/projectGithub.js'; // [Sprint 7 · Auth: GitHub ID] GitHub ID + repository link
import { checkProjectDeletion, deleteProjectData, membersToNotify } from '../lib/projectDeletion.js'; // [Final fixes] delete a project

const router = Router();
router.use(requireAuth);

function isMember(project, userId) {
  return project.members.some((member) => member.user?._id?.toString() === userId || member.user?.toString() === userId);
}
function memberRole(project, userId) {
  const member = project.members.find((item) => item.user?._id?.toString() === userId || item.user?.toString() === userId);
  return member?.role || null;
}
function canManage(project, userId) {
  return canEditProject(memberRole(project, userId));
}
function validId(id) {
  return mongoose.isValidObjectId(id);
}

router.get('/discover', async (req, res, next) => {
  try {
    const query = String(req.query.q || '').trim();
    const filter = { visibility: 'Public' };
    if (query) {
      const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(escaped, 'i');
      filter.$or = [{ name: pattern }, { description: pattern }, { domain: pattern }, { tags: pattern }];
    }
    const rows = await Project.find(filter).sort({ updatedAt: -1 }).limit(100).lean();
    const projects = rows.map((project) => ({ ...project, members: (project.members || []).map(() => ({})) }));
    return res.json({ projects });
  } catch (error) {
    return next(error);
  }
});

router.get('/', async (req, res, next) => {
  try {
    // [Sprint 4 · M8] US-15/FR-21: optional ?status=Completed (or any project status) for portfolio views.
    // Without ?status the answer is unchanged: all of my projects.
    const filter = { 'members.user': req.user.id };
    if (req.query.status !== undefined) {
      const statuses = Project.schema.path('status').enumValues;
      if (!statuses.includes(req.query.status)) return res.status(400).json({ message: `Status must be one of: ${statuses.join(', ')}.` });
      filter.status = req.query.status;
    }
    const projects = await Project.find(filter).sort({ updatedAt: -1 }).lean();
    return res.json({ projects });
  } catch (error) {
    return next(error);
  }
});

// POST /api/projects   { name, description?, domain?, visibility?, members? }
// [Sprint 1 · gaps] domain must come from the agreed list (lib/projectSetup.js PROJECT_DOMAINS; left out -> "Other").
// members (optional): starting members [{ identifier: email | username, role: Admin | Contributor | Viewer }],
// added straight away with those roles, like "add a member" (US-09). The whole list is checked first:
// one unknown person, a duplicate or a bad role answers 400/404 and nothing is created.
// -> 201 { project, startingMembers: [{ userId, name, username, role }] }
router.post('/', async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const description = String(req.body.description || '').trim();
    const visibility = req.body.visibility === undefined ? 'Public' : req.body.visibility;
    if (!name) return res.status(400).json({ message: 'Project name is required.' });
    if (!['Public', 'Private'].includes(visibility)) return res.status(400).json({ message: 'Visibility must be Public or Private.' });
    if (name.length > 80) return res.status(400).json({ message: 'Project name must be 80 characters or fewer.' });
    if (description.length > 2000) return res.status(400).json({ message: 'Description must be 2,000 characters or fewer.' });
    const domainCheck = readDomain(req.body.domain);
    if (!domainCheck.ok) return res.status(400).json({ message: domainCheck.message });
    const domain = domainCheck.value;

    const listed = readStartingMembers(req.body.members);
    if (!listed.ok) return res.status(400).json({ message: listed.message });
    let startingMembers = [];
    if (listed.members.length) {
      const users = await User.find(startingMemberLookup(listed.members)).select('_id name username email').lean();
      const matched = matchStartingMembers(listed.members, users, req.user.id);
      if (!matched.ok) return res.status(matched.status).json({ message: matched.message, ...(matched.unknown ? { unknown: matched.unknown } : {}) });
      startingMembers = matched.resolved;
    }

    const color = ['violet', 'mint', 'orange', 'blue'][Math.floor(Math.random() * 4)];
    const project = await Project.create({
      name,
      description,
      domain,
      visibility,
      color,
      members: [
        { user: req.user.id, role: 'Owner' },
        ...startingMembers.map(({ user, role }) => ({ user: user._id, role })),
      ],
      tags: domainTags(domain),
    });
    await logActivity({
      project: project._id,
      actor: req.user.id,
      type: 'project.created',
      summary: `created the project ${quote(project.name)}`,
      targetLabel: project.name,
    });
    for (const { user, role } of startingMembers) {
      await logActivity({
        project: project._id,
        actor: req.user.id,
        type: 'member.added',
        summary: `added ${user.name} as ${role}`,
        targetType: 'member',
        targetId: user._id,
        targetLabel: user.name,
        meta: { role, startingMember: true },
      });
    }
    return res.status(201).json({
      project,
      startingMembers: startingMembers.map(({ user, role }) => ({ userId: user._id, name: user.name, username: user.username, role })),
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return res.status(400).json({ message: 'Invalid project ID.' });
    const project = await Project.findById(req.params.id).lean();
    if (!project) return res.status(404).json({ message: 'Project not found.' });
    const member = isMember(project, req.user.id);
    if (project.visibility === 'Private' && !member) return res.status(403).json({ message: 'You do not have access to this project.' });
    if (!member) {
      // Visitors to a public project page receive public metadata only.
      project.members = (project.members || []).map((membership) => ({ role: membership.role }));
    }
    // [Sprint 7 · Auth: GitHub ID] Members also get the project's GitHub ID and repository link for the header
    // (lib/projectGithubIdentity.js). Visitors get it on the public page instead.
    const github = member ? await loadProjectGithubIdentity(project, { forMember: true }) : null;
    return res.json({ project, membershipRole: memberRole(project, req.user.id), github });
  } catch (error) {
    return next(error);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return res.status(400).json({ message: 'Invalid project ID.' });
    const project = await Project.findById(req.params.id);
    if (!project) return res.status(404).json({ message: 'Project not found.' });
    if (!canManage(project, req.user.id)) return res.status(403).json({ message: 'Only project Owners and Admins can edit project details.' });

    const allowed = ['name', 'description', 'domain', 'visibility', 'status', 'tags', 'githubRepo', 'progress'];
    const update = {};
    for (const field of allowed) if (req.body[field] !== undefined) update[field] = req.body[field];
    if (update.name !== undefined) {
      update.name = String(update.name).trim();
      if (!update.name || update.name.length > 80) return res.status(400).json({ message: 'Project name is required and must be 80 characters or fewer.' });
    }
    if (update.description !== undefined && String(update.description).length > 2000) return res.status(400).json({ message: 'Description must be 2,000 characters or fewer.' });
    // [Sprint 1 · gaps] A new domain must come from the agreed list. Sending back the project's current
    // domain unchanged is always fine, so projects created before the list existed can still be edited.
    if (update.domain !== undefined && update.domain !== project.domain) {
      const domainCheck = readDomain(update.domain, { required: true });
      if (!domainCheck.ok) return res.status(400).json({ message: domainCheck.message });
      update.domain = domainCheck.value;
    }
    if (update.tags !== undefined && (!Array.isArray(update.tags) || update.tags.length > 20)) return res.status(400).json({ message: 'Project tags must be a list of at most 20 items.' });
    if (update.progress !== undefined && (!Number.isFinite(Number(update.progress)) || Number(update.progress) < 0 || Number(update.progress) > 100)) return res.status(400).json({ message: 'Progress must be between 0 and 100.' });
    // [Sprint 4 · M8] US-15: moving into or out of Completed is Owner-only and goes through
    // POST /:id/complete and POST /:id/reopen, which also record completedAt and log the event.
    if (touchesCompletion(project.status, update.status)) {
      if (memberRole(project, req.user.id) !== 'Owner') return res.status(403).json({ message: OWNER_ONLY_MESSAGE });
      return res.status(400).json({ message: 'Use "Mark as completed" or "Reopen project" to change the Completed status.' });
    }

    // Fields that really changed, for the activity feed. Progress is left out: the task API recalculates it.
    const changed = Object.keys(update).filter((key) => key !== 'progress' && JSON.stringify(project[key]) !== JSON.stringify(update[key]));
    for (const [key, value] of Object.entries(update)) project[key] = value;
    await project.save();
    if (changed.length) {
      await logActivity({
        project: project._id,
        actor: req.user.id,
        type: 'project.updated',
        summary: `updated the project ${changed.map((key) => (key === 'githubRepo' ? 'repository' : key)).join(', ')}`,
        targetLabel: project.name,
        meta: { fields: changed },
      });
    }
    return res.json({ project });
  } catch (error) {
    return next(error);
  }
});

// ---- [Final fixes] Delete a project -------------------------------------------------------------
// DELETE /api/projects/:id   body { confirmName }   Owner only; confirmName must equal the project name.
// 200 { deleted: true, projectId, removed: { tasks, messages, files, ... } }
// 400 bad id / name not confirmed · 403 not a member or not the Owner · 404 no such project
// Rules and the list of what is removed: lib/projectDeletion.js
router.delete('/:id', async (req, res, next) => {
  try {
    const loaded = await loadProjectForMember(req, res);
    if (!loaded) return undefined;
    const { project, role } = loaded;
    const allowed = checkProjectDeletion(role, project.name, req.body?.confirmName);
    if (!allowed.ok) return res.status(allowed.status).json({ message: allowed.message });

    // Delete the project first (one atomic step), so nobody can open it while its data is removed.
    const deleted = await Project.findOneAndDelete({ _id: project._id });
    if (!deleted) return res.status(404).json({ message: 'Project not found.' });
    const { removed } = await deleteProjectData(project._id);

    // Members with the project open are told at once and sent back to their dashboard.
    for (const userId of membersToNotify(project.members, req.user.id)) {
      await revokeProjectAccess(project._id, userId, { visibility: project.visibility, reason: 'deleted' });
    }
    return res.json({ deleted: true, projectId: String(project._id), removed });
  } catch (error) {
    return next(error);
  }
});

// ---- [Sprint 4 · M8] Mark complete / reopen (US-15) -------------------------------------------
// POST /api/projects/:id/complete   Owner only. 200 { project } · 403 not Owner · 409 already Completed
// POST /api/projects/:id/reopen     Owner only. 200 { project } · 403 not Owner · 409 not Completed
// Rules (who, which status comes back on reopen): lib/projectCompletion.js
async function changeCompletion(req, res, next, action) {
  try {
    const loaded = await loadProjectForMember(req, res);
    if (!loaded) return undefined;
    const { project, role } = loaded;
    const allowed = checkCompletionChange(role, project.status, action);
    if (!allowed.ok) return res.status(allowed.status).json({ message: allowed.message });

    const fields = action === 'complete' ? completionFields(project) : reopenFields(project);
    // Conditional update: if two requests race, only the first one changes the project.
    const updated = await Project.findOneAndUpdate(
      { _id: project._id, status: action === 'complete' ? { $ne: 'Completed' } : 'Completed' },
      { $set: fields },
      { new: true, runValidators: true }
    );
    if (!updated) {
      return res.status(409).json({ message: action === 'complete' ? ALREADY_COMPLETED_MESSAGE : NOT_COMPLETED_MESSAGE });
    }
    await logActivity({
      project: updated._id,
      actor: req.user.id,
      type: action === 'complete' ? 'project.completed' : 'project.reopened',
      summary: action === 'complete' ? `marked the project ${quote(updated.name)} as Completed` : `reopened the project ${quote(updated.name)}`,
      targetLabel: updated.name,
      meta: { from: project.status, to: updated.status },
    });
    return res.json({ project: updated });
  } catch (error) {
    return next(error);
  }
}

router.post('/:id/complete', (req, res, next) => changeCompletion(req, res, next, 'complete'));
router.post('/:id/reopen', (req, res, next) => changeCompletion(req, res, next, 'reopen'));

// ---- Members and roles (US-09) -------------------------------------------------------------
// Every check below runs on the server; the UI only hides buttons.

function memberView(member, usersById) {
  // [Testing · coverage] unreachable: member.user is a BSON ObjectId, whose _id getter returns itself, so `|| member.user` never runs.
  /* node:coverage ignore next */
  const id = (member.user?._id || member.user).toString();
  const user = usersById.get(id);
  return {
    userId: id,
    role: member.role,
    name: user?.name || 'Former member',
    username: user?.username || '',
    avatarUrl: user?.avatarUrl || '',
  };
}

async function loadMembers(project) {
  const ids = project.members.map((member) => member.user);
  const users = await User.find({ _id: { $in: ids } }).select('name username avatarUrl').lean();
  const usersById = new Map(users.map((user) => [user._id.toString(), user]));
  return project.members.map((member) => memberView(member, usersById));
}

// Loads the project and the caller's role. Responds 400/404/403 itself and returns null when the caller must stop.
async function loadProjectForMember(req, res) {
  if (!validId(req.params.id)) { res.status(400).json({ message: 'Invalid project ID.' }); return null; }
  const project = await Project.findById(req.params.id);
  if (!project) { res.status(404).json({ message: 'Project not found.' }); return null; }
  const role = memberRole(project, req.user.id);
  if (!role) { res.status(403).json({ message: 'You are not a member of this project.' }); return null; }
  return { project, role };
}

router.get('/:id/members', async (req, res, next) => {
  try {
    const loaded = await loadProjectForMember(req, res);
    if (!loaded) return undefined;
    return res.json({ members: await loadMembers(loaded.project), membershipRole: loaded.role });
  } catch (error) {
    return next(error);
  }
});

router.post('/:id/members', async (req, res, next) => {
  try {
    const loaded = await loadProjectForMember(req, res);
    if (!loaded) return undefined;
    const { project, role: actorRole } = loaded;

    const newRole = req.body.role === undefined ? 'Contributor' : req.body.role;
    const allowed = checkAddMember(actorRole, newRole);
    if (!allowed.ok) return res.status(allowed.status).json({ message: allowed.message });

    const identifier = String(req.body.identifier || '').trim().toLowerCase().replace(/^@/, '');
    if (!identifier) return res.status(400).json({ message: 'Enter the email or username of the person to add.' });
    const person = await User.findOne(identifier.includes('@') ? { email: identifier } : { username: identifier }).select('_id name');
    if (!person) return res.status(404).json({ message: 'No DevOrbit user matches that email or username.' });
    if (isMember(project, person._id.toString())) return res.status(409).json({ message: 'That person is already a member of this project.' });

    project.members.push({ user: person._id, role: newRole });
    await project.save();
    await logActivity({
      project: project._id,
      actor: req.user.id,
      type: 'member.added',
      summary: `added ${person.name} as ${newRole}`,
      targetType: 'member',
      targetId: person._id,
      targetLabel: person.name,
      meta: { role: newRole },
    });
    return res.status(201).json({ members: await loadMembers(project) });
  } catch (error) {
    return next(error);
  }
});

router.patch('/:id/members/:userId', async (req, res, next) => {
  try {
    const loaded = await loadProjectForMember(req, res);
    if (!loaded) return undefined;
    const { project, role: actorRole } = loaded;
    if (!validId(req.params.userId)) return res.status(400).json({ message: 'Invalid user ID.' });

    const targetRole = memberRole(project, req.params.userId);
    // Viewers and Contributors are told 403 before anything about other members is revealed.
    if (!['Owner', 'Admin'].includes(actorRole)) return res.status(403).json({ message: 'Only project Owners and Admins can change roles.' });
    if (!targetRole) return res.status(404).json({ message: 'That person is not a member of this project.' });

    const allowed = checkRoleChange(actorRole, targetRole, req.body.role);
    if (!allowed.ok) return res.status(allowed.status).json({ message: allowed.message });

    const member = project.members.find((item) => item.user.toString() === req.params.userId);
    member.role = req.body.role;
    await project.save();
    if (targetRole !== req.body.role) {
      const target = await User.findById(req.params.userId).select('name').lean();
      const targetName = target?.name || 'a former user';
      await logActivity({
        project: project._id,
        actor: req.user.id,
        type: 'member.role_changed',
        summary: `changed ${targetName}'s role from ${targetRole} to ${req.body.role}`,
        targetType: 'member',
        targetId: req.params.userId,
        targetLabel: targetName,
        meta: { from: targetRole, to: req.body.role },
      });
    }
    return res.json({ members: await loadMembers(project) });
  } catch (error) {
    return next(error);
  }
});

/*
 * [Sprint 7 · M7] Transfer ownership.
 * POST /api/projects/:id/transfer-ownership   { userId, confirm: true }
 *   Owner only. userId must be another current member. In ONE database update the member becomes the
 *   Owner and the caller becomes an Admin, so the project never has zero or two Owners; the update also
 *   requires the caller to still be the Owner, so two transfers at the same moment cannot both win.
 *   200 { members, membershipRole: 'Admin' }
 *   400 bad IDs, missing confirm, or yourself · 403 not the Owner · 404 not a member · 409 ownership changed meanwhile
 *   Logged as member.ownership_transferred. Both people's open project pages get 'project:role-changed'.
 *   Afterwards the former Owner can leave like any Admin (US-14).
 */
router.post('/:id/transfer-ownership', async (req, res, next) => {
  try {
    const loaded = await loadProjectForMember(req, res);
    if (!loaded) return undefined;
    const { project, role: actorRole } = loaded;
    const targetId = String(req.body?.userId || '');
    if (actorRole !== 'Owner') return res.status(403).json({ message: 'Only the project Owner can transfer ownership.' });
    if (!validId(targetId)) return res.status(400).json({ message: 'Choose the member who should become the Owner.' });
    if (req.body?.confirm !== true) {
      return res.status(400).json({ message: 'Confirm the transfer: you will become an Admin and cannot undo this yourself.' });
    }

    const allowed = checkTransferOwnership(actorRole, memberRole(project, targetId), targetId === req.user.id);
    if (!allowed.ok) return res.status(allowed.status).json({ message: allowed.message });

    const ownerId = new mongoose.Types.ObjectId(req.user.id);
    const heirId = new mongoose.Types.ObjectId(targetId);
    const result = await Project.updateOne(
      { _id: project._id, members: { $elemMatch: { user: ownerId, role: 'Owner' } }, 'members.user': heirId },
      { $set: { 'members.$[owner].role': 'Admin', 'members.$[heir].role': 'Owner' } },
      { arrayFilters: [{ 'owner.user': ownerId }, { 'heir.user': heirId }] }
    );
    if (result.matchedCount === 0) {
      return res.status(409).json({ message: 'The team changed while you were doing this. Reload the team and try again.' });
    }

    const fresh = await Project.findById(project._id);
    const target = await User.findById(targetId).select('name').lean();
    const targetName = target?.name || 'a member';
    const previousRole = memberRole(project, targetId);
    await logActivity({
      project: project._id,
      actor: req.user.id,
      type: 'member.ownership_transferred',
      summary: `made ${targetName} the Owner and became an Admin`,
      targetType: 'member',
      targetId,
      targetLabel: targetName,
      meta: { from: previousRole, to: 'Owner', previousOwnerRole: 'Admin' },
    });
    const projectId = project._id.toString();
    emitToUser(req.user.id, 'project:role-changed', { projectId, role: 'Admin' });
    emitToUser(targetId, 'project:role-changed', { projectId, role: 'Owner' });
    return res.json({ members: await loadMembers(fresh), membershipRole: 'Admin' });
  } catch (error) {
    return next(error);
  }
});

router.delete('/:id/members/:userId', async (req, res, next) => {
  try {
    const loaded = await loadProjectForMember(req, res);
    if (!loaded) return undefined;
    const { project, role: actorRole } = loaded;
    if (!validId(req.params.userId)) return res.status(400).json({ message: 'Invalid user ID.' });

    const targetRole = memberRole(project, req.params.userId);
    const isSelf = req.params.userId === req.user.id;
    if (!targetRole) {
      if (!['Owner', 'Admin'].includes(actorRole)) return res.status(403).json({ message: 'Only project Owners and Admins can remove members.' });
      return res.status(404).json({ message: 'That person is not a member of this project.' });
    }
    const allowed = checkRemoveMember(actorRole, targetRole, isSelf);
    if (!allowed.ok) return res.status(allowed.status).json({ message: allowed.message });

    project.members = project.members.filter((item) => item.user.toString() !== req.params.userId);
    await project.save();
    const target = await User.findById(req.params.userId).select('name').lean();
    const targetName = target?.name || 'a former user';
    await logActivity({
      project: project._id,
      actor: req.user.id,
      type: isSelf ? 'member.left' : 'member.removed',
      summary: isSelf ? 'left the project' : `removed ${targetName} from the project`,
      targetType: 'member',
      targetId: req.params.userId,
      targetLabel: targetName,
      meta: { role: targetRole },
    });
    // [Sprint 3 · M3] Their open tabs stop getting live chat/activity (and private task updates) at once.
    // Messages, tasks and activity they created are not touched: history stays in the project (US-13/US-14).
    await revokeProjectAccess(project._id, req.params.userId, { visibility: project.visibility, reason: isSelf ? 'left' : 'removed' });
    return res.json({ members: await loadMembers(project) });
  } catch (error) {
    return next(error);
  }
});

export default router;
