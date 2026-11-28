/*
 * [Sprint 7 · Auth: GitHub ID] GitHub ID and repository link for a project.
 *
 * Why: someone who wants to join a Public project can check it first. The public project page
 * (and the project header for members) shows:
 *   - the project's GitHub ID, linking to that GitHub profile, and
 *   - the connected repository, linking to it on GitHub.
 *
 * Where the data comes from, first match wins:
 *   1. The project's GitHub connection (Sprint 4 US-31/US-32). Its githubLogin is the GitHub account
 *      the Owner authorized, and its repository is the one the Owner chose and the server checked.
 *      A disconnected connection (US-33) counts as no connection.
 *   2. Only for the GitHub ID: the Owner's own profile GitHub link (https://github.com/<login>),
 *      and only when the Owner has not hidden their profile (profileDiscoverable is not false).
 * The repository link only ever comes from (1). The free-text Project.githubRepo field is never used,
 * because nobody checked it and it can be stale after a disconnect.
 *
 * Rules that keep links safe:
 *   - A GitHub ID is shown only if it is a valid GitHub username; links are always built here as
 *     https://github.com/<login>, never copied from user input.
 *   - A repository URL is shown only if it is https://github.com/<owner>/<repo>.
 *   - A repository that is private on GitHub is shown to visitors by name with private: true and
 *     url: null (they could not open it anyway). Members still get the link.
 *   - Nothing to show -> null, so the page shows nothing instead of a broken link.
 *
 * Pure rules, no Express or Mongoose: unit tested in backend/test/projectGithubIdentityRules.test.js.
 */

// GitHub usernames: 1-39 letters, digits or single hyphens, not starting or ending with a hyphen.
export const GITHUB_LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
// owner/repo as GitHub allows it (repo names may also hold dots and underscores).
const REPO_PART = /^[A-Za-z0-9._-]{1,100}$/;

export function isGithubLogin(value) {
  return typeof value === 'string' && GITHUB_LOGIN_PATTERN.test(value);
}

export function githubProfileUrl(login) {
  return isGithubLogin(login) ? `https://github.com/${login}` : null;
}

/*
 * 'https://github.com/heer64'  -> 'heer64'
 * 'https://www.github.com/heer64/' -> 'heer64'
 * Anything else (another site, a repo URL, http://, javascript:, ...) -> ''
 */
export function loginFromGithubUrl(url) {
  if (typeof url !== 'string' || url.length > 2048) return '';
  let parsed;
  try {
    parsed = new URL(url.trim());
  } catch {
    return '';
  }
  if (parsed.protocol !== 'https:') return '';
  if (!['github.com', 'www.github.com'].includes(parsed.hostname.toLowerCase())) return '';
  if (parsed.username || parsed.password || parsed.port) return '';
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length !== 1) return '';
  return isGithubLogin(parts[0]) ? parts[0] : '';
}

// The repository's GitHub page, only when it really is https://github.com/<owner>/<repo>.
export function safeRepositoryUrl(htmlUrl, fullName = '') {
  if (typeof htmlUrl !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(htmlUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') return null;
  if (parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) return null;
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length !== 2 || !parts.every((part) => REPO_PART.test(part))) return null;
  const path = `${parts[0]}/${parts[1]}`;
  if (fullName && path.toLowerCase() !== String(fullName).toLowerCase()) return null;
  return `https://github.com/${path}`;
}

export function isConnectionLive(connection) {
  return Boolean(connection) && connection.status !== 'disconnected';
}

// The repository the Owner chose, only if it was chosen under the GitHub account authorized now
// (same rule as repositoryView() in lib/githubRepos.js).
function chosenRepository(connection) {
  const repo = connection?.repository;
  if (!repo || !repo.githubId || repo.githubUserId !== connection.githubUserId) return null;
  if (typeof repo.fullName !== 'string' || !repo.fullName.includes('/')) return null;
  return repo;
}

/*
 * projectGithubIdentity({ connection, ownerProfile, forMember })
 *   connection    lean GithubConnection or null
 *   ownerProfile  { githubUrl, profileDiscoverable } of the project Owner, or null
 *   forMember     true for project members (they also get the link of a private repository)
 *
 * -> null, or
 *    {
 *      login: 'heer64',                         // GitHub ID, or null when only a repository is known
 *      profileUrl: 'https://github.com/heer64', // or null
 *      source: 'connection' | 'owner_profile',
 *      repository: null | { name, fullName, private, url }   // url null when hidden or unsafe
 *    }
 */
export function projectGithubIdentity({ connection = null, ownerProfile = null, forMember = false } = {}) {
  let login = '';
  let source = '';
  let repository = null;

  if (isConnectionLive(connection)) {
    if (isGithubLogin(connection.githubLogin)) {
      login = connection.githubLogin;
      source = 'connection';
    }
    const repo = chosenRepository(connection);
    if (repo) {
      const isPrivate = Boolean(repo.private);
      repository = {
        name: String(repo.name || repo.fullName.split('/')[1] || ''),
        fullName: repo.fullName,
        private: isPrivate,
        url: isPrivate && !forMember ? null : safeRepositoryUrl(repo.htmlUrl, repo.fullName),
      };
      if (!source) source = 'connection';
    }
  }

  if (!login && ownerProfile && ownerProfile.profileDiscoverable !== false) {
    const fromProfile = loginFromGithubUrl(ownerProfile.githubUrl);
    if (fromProfile) {
      login = fromProfile;
      if (!source) source = 'owner_profile';
    }
  }

  if (!login && !repository) return null;
  return {
    login: login || null,
    profileUrl: login ? githubProfileUrl(login) : null,
    source,
    repository,
  };
}

/*
 * ---------------------------------------------------------------------------
 * [Sprint 7 · Auth: GitHub ID] What this file does
 * Works out which GitHub ID and repository link a project may show, from its
 * checked GitHub connection (or the Owner's public profile link for the ID).
 * Never builds a broken or unsafe link; private repositories are not linked
 * for visitors. No database code, so it is unit tested.
 * ---------------------------------------------------------------------------
 */
