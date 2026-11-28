import { ExternalLink, Github, GitBranch, Lock } from 'lucide-react';
import './authentication.css'; // [Sprint 7 · Auth] styles for the GitHub links, public tabs and Queries

/*
 * [Sprint 7 · Auth: GitHub ID] The project's GitHub ID and repository link, next to the project name.
 * Used on the public project page (so a would-be joiner can check the project) and in the project
 * header for members.
 *
 * `github` comes from the API (backend/src/lib/projectGithubIdentity.js):
 *   { login, profileUrl, source, repository: null | { name, fullName, private, url } }
 * Nothing to show (null, or no login and no repository) renders nothing: never a broken link.
 * Only https://github.com/... links are ever used, whatever the API sends.
 */
export const GITHUB_LINK = /^https:\/\/github\.com\/[A-Za-z0-9._/-]+$/;

export function safeGithubHref(url) {
  return typeof url === 'string' && GITHUB_LINK.test(url) ? url : '';
}

export default function ProjectGithubLinks({ github, compact = false }) {
  if (!github || (!github.login && !github.repository)) return null;
  const profileHref = safeGithubHref(github.profileUrl);
  const repo = github.repository;
  const repoHref = repo ? safeGithubHref(repo.url) : '';

  return (
    <div className={`project-github${compact ? ' compact' : ''}`} aria-label="GitHub">
      {github.login && (
        <span
          className="project-github-item"
          title={github.source === 'owner_profile' ? "From the Owner's profile" : 'Connected GitHub account'}
        >
          <Github size={13} aria-hidden="true" />
          <span className="project-github-label">GitHub ID</span>
          {profileHref ? (
            <a href={profileHref} target="_blank" rel="noopener noreferrer" className="link">
              @{github.login} <ExternalLink size={10} aria-hidden="true" />
            </a>
          ) : (
            <b>@{github.login}</b>
          )}
        </span>
      )}
      {repo && (
        <span className="project-github-item">
          <GitBranch size={13} aria-hidden="true" />
          <span className="project-github-label">Repository</span>
          {repoHref ? (
            <a href={repoHref} target="_blank" rel="noopener noreferrer" className="link">
              {repo.fullName} <ExternalLink size={10} aria-hidden="true" />
            </a>
          ) : (
            <b>{repo.fullName}</b>
          )}
          {repo.private && (
            <span className="pill" title="Only people with access on GitHub can open it">
              <Lock size={11} aria-hidden="true" /> Private on GitHub
            </span>
          )}
        </span>
      )}
    </div>
  );
}
