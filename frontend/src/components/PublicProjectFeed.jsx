import { useCallback, useEffect, useState } from 'react';
import './authentication.css'; // [Sprint 7 · Auth] styles for the GitHub links, public tabs and Queries
import { Activity, ExternalLink, RefreshCw } from 'lucide-react';
import { publicApi } from '../api';
import { Btn } from './ui';
import { activityLook, timeAgo } from './activityDisplay';
import { safeGithubHref } from './ProjectGithubLinks';

/*
 * [Sprint 7 · Auth: Public feed] The public feed of a Public project, on its public page (Feed tab).
 * Anyone can read it, logged in or not. Newest first, "Load older" for more.
 * The server decides what is shown (backend/src/lib/publicProjectFeed.js): project milestones, who
 * joined, tasks added / completed (without titles), and GitHub commits / PRs / issues. Messages,
 * task details and files stay members-only.
 */
export function feedSentence(entry) {
  return `${entry?.actor || 'Someone'} ${entry?.summary || ''}`.trim();
}

// Same icon and title as the members' Activity tab.
export function feedLook(entry) {
  const meta = entry?.type === 'task.status_changed' ? { to: 'Done' } : {};
  return activityLook({ type: entry?.type, meta });
}

function mergeEntries(current, incoming) {
  const seen = new Set(current.map((entry) => entry._id));
  return [...current, ...incoming.filter((entry) => entry?._id && !seen.has(entry._id))];
}

export default function PublicProjectFeed({ projectId, api = publicApi }) {
  const [entries, setEntries] = useState(null);
  const [nextBefore, setNextBefore] = useState(null);
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const result = await api.feed(projectId);
      setEntries(result.feed || []);
      setNextBefore(result.nextBefore || null);
    } catch (e) {
      setEntries((current) => current || []);
      setError(e.message || 'Could not load the project feed.');
    }
  }, [api, projectId]);

  useEffect(() => {
    setEntries(null);
    setNextBefore(null);
    load();
  }, [load]);

  const loadOlder = async () => {
    if (!nextBefore || loadingMore) return;
    setLoadingMore(true);
    try {
      const result = await api.feed(projectId, { before: nextBefore });
      setEntries((current) => mergeEntries(current || [], result.feed || []));
      setNextBefore(result.nextBefore || null);
      setError('');
    } catch (e) {
      setError(e.message || 'Could not load older entries.');
    } finally {
      setLoadingMore(false);
    }
  };

  if (entries === null) {
    return (
      <div className="task-empty">
        <Activity size={20} />
        <p>Loading the project feed…</p>
      </div>
    );
  }

  return (
    <div className="public-feed">
      {error && (
        <div className="form-error" role="alert" style={{ margin: '10px 0' }}>
          {error}{' '}
          <button type="button" className="link" onClick={load}>
            <RefreshCw size={12} /> Try again
          </button>
        </div>
      )}
      {!error && entries.length === 0 && (
        <div className="task-empty">
          <Activity size={20} />
          <p>Nothing in the feed yet. Project updates, new members and GitHub activity will show up here.</p>
        </div>
      )}
      {entries.map((entry) => {
        const look = feedLook(entry);
        const Icon = look.icon;
        const href = safeGithubHref(entry.url);
        return (
          <div className="event" key={entry._id}>
            <span className={`event-icon ${look.tone}`}>
              <Icon size={15} />
            </span>
            <div>
              <b>{look.title}</b>
              <p>{feedSentence(entry)}</p>
              <small title={new Date(entry.createdAt).toLocaleString()}>{timeAgo(entry.createdAt)}</small>
              {href && (
                <a className="event-link" href={href} target="_blank" rel="noopener noreferrer">
                  Open on GitHub <ExternalLink size={10} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        );
      })}
      {nextBefore && (
        <Btn secondary className="small" onClick={loadOlder} disabled={loadingMore}>
          {loadingMore ? 'Loading…' : 'Load older'}
        </Btn>
      )}
      <p className="team-note" style={{ marginTop: 12 }}>
        Messages, task details and files are visible to project members only.
      </p>
    </div>
  );
}
