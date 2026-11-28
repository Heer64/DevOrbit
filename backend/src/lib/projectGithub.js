import GithubConnection from '../models/GithubConnection.js';
import User from '../models/User.js';
import { projectGithubIdentity } from './projectGithubIdentity.js';

/*
 * [Sprint 7 · Auth: GitHub ID] Loads what projectGithubIdentity() needs for one project and returns its answer
 * (null when there is nothing to show). Used by the public project page (routes/publicProjects.js)
 * and by GET /api/projects/:id for members (routes/projects.js).
 *
 * The encrypted GitHub token is never selected here (it is select: false on the model as well).
 * Never throws: the GitHub ID is extra information, so a failed lookup just shows nothing.
 */
export async function loadProjectGithubIdentity(project, { forMember = false } = {}) {
  try {
    if (!project?._id) return null;
    const ownerId = (project.members || []).find((membership) => membership?.role === 'Owner')?.user;
    const ownerKey = ownerId?._id || ownerId || null;

    const [connection, ownerProfile] = await Promise.all([
      GithubConnection.findOne({ project: project._id }).select('githubLogin githubUserId status repository').lean(),
      ownerKey ? User.findById(ownerKey).select('githubUrl profileDiscoverable').lean() : null,
    ]);
    return projectGithubIdentity({ connection, ownerProfile, forMember });
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') console.error('Could not load the project GitHub ID:', error.message);
    return null;
  }
}
