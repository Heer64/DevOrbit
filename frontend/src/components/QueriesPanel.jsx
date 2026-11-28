import { useCallback, useEffect, useRef, useState } from 'react';
import './authentication.css'; // [Sprint 7 · Auth] styles for the GitHub links, public tabs and Queries
import { Link } from 'react-router-dom';
import { CheckCircle2, CircleHelp, MessageSquareReply, RefreshCw, RotateCcw, Send } from 'lucide-react';
import { queryApi } from '../api';
import { Btn } from './ui';
import { timeAgo } from './activityDisplay';

/*
 * [Sprint 7 · Auth: Queries] Project Queries. Contract: backend/src/routes/queries.js (rules in lib/queryRules.js).
 *
 * Not the project chat: a query is one question to the whole team from someone who is not a member
 * yet, with replies and an Open / Answered status.
 *
 * mode="asker"  On the public project page, for a logged-in user who is not a member. They write a
 *               question and see only their own queries with the team's answers. They can follow up
 *               and mark their query answered.
 * mode="team"   In the project workspace (Queries tab), for members. Every query of the project,
 *               filter by status, reply (Owner, Admin, Contributor; Viewers read only), mark answered
 *               or reopen.
 * highlightId   ?query=<id> from a notification: that query is scrolled to and highlighted.
 */
export const QUERY_MAX_LENGTH = 1000;
export const QUERY_FILTERS = [
  { value: 'all', label: 'All queries' },
  { value: 'open', label: 'Open only' },
  { value: 'answered', label: 'Answered only' },
];

export function statusLabel(status) {
  return status === 'answered' ? 'Answered' : 'Open';
}

export function upsertQuery(list, query) {
  if (!query?._id) return list;
  const others = list.filter((item) => item._id !== query._id);
  return [query, ...others];
}

export default function QueriesPanel({ projectId, mode = 'team', highlightId = '', api = queryApi }) {
  const [queries, setQueries] = useState(null);
  const [info, setInfo] = useState({ canAsk: false, canAnswer: false, role: null });
  const [filter, setFilter] = useState('all');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const result = await api.list(projectId, mode === 'team' ? filter : 'all');
      setQueries(result.queries || []);
      setInfo({ canAsk: Boolean(result.canAsk), canAnswer: Boolean(result.canAnswer), role: result.role || null });
    } catch (e) {
      setQueries((current) => current || []);
      setError(e.message || 'Could not load queries.');
    }
  }, [api, projectId, mode, filter]);

  useEffect(() => {
    load();
  }, [load]);

  const onChanged = (query) => {
    setQueries((current) => {
      const next = upsertQuery(current || [], query);
      // Keep the filter honest after a status change.
      return mode === 'team' && filter !== 'all' ? next.filter((item) => item.status === filter) : next;
    });
  };

  // A member who opened the public page: their queries live in the workspace, not here.
  if (mode === 'asker' && info.role) {
    return (
      <p className="team-note">
        You are a member of this project. Answer queries in the workspace:{' '}
        <Link to={`/project/${encodeURIComponent(projectId)}?tab=queries`} className="link">
          open the Queries tab
        </Link>
      </p>
    );
  }

  return (
    <div className="queries-panel">
      {mode === 'asker' && info.canAsk && <AskForm projectId={projectId} api={api} onAsked={onChanged} />}

      {mode === 'team' && (
        <div className="activity-filter queries-filter">
          <label htmlFor="query-status-filter">Show</label>
          <select id="query-status-filter" value={filter} onChange={(event) => setFilter(event.target.value)}>
            {QUERY_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {!info.canAnswer && queries !== null && <span className="team-note">Viewers can read queries but not answer them.</span>}
        </div>
      )}

      {error && (
        <div className="form-error" role="alert" style={{ margin: '10px 0' }}>
          {error}{' '}
          <button type="button" className="link" onClick={load}>
            <RefreshCw size={12} /> Try again
          </button>
        </div>
      )}

      {queries === null && (
        <div className="task-empty">
          <CircleHelp size={20} />
          <p>Loading queries…</p>
        </div>
      )}

      {queries !== null && queries.length === 0 && !error && (
        <div className="task-empty">
          <CircleHelp size={20} />
          <p>
            {mode === 'asker'
              ? 'You have not asked this team anything yet.'
              : filter === 'all'
                ? 'No queries yet. When someone who is not a member asks about this project, it shows up here.'
                : `No ${statusLabel(filter).toLowerCase()} queries.`}
          </p>
        </div>
      )}

      {(queries || []).map((query) => (
        <QueryCard
          key={query._id}
          projectId={projectId}
          query={query}
          mode={mode}
          api={api}
          highlighted={query._id === highlightId}
          onChanged={onChanged}
        />
      ))}
    </div>
  );
}

function AskForm({ projectId, api, onAsked }) {
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const trimmed = body.trim();

  const submit = async (event) => {
    event.preventDefault();
    if (!trimmed || trimmed.length > QUERY_MAX_LENGTH || sending) return;
    setSending(true);
    setError('');
    setSent(false);
    try {
      const result = await api.ask(projectId, trimmed);
      onAsked(result.query);
      setBody('');
      setSent(true);
    } catch (e) {
      setError(e.message || 'Could not send your query.');
    } finally {
      setSending(false);
    }
  };

  return (
    <form className="query-ask" onSubmit={submit} aria-label="Ask the team">
      <label htmlFor="query-body">
        <b>Ask the team a question</b>
      </label>
      <p className="team-note">Only you and the project&apos;s members can see your query. Members answer it here.</p>
      <textarea
        id="query-body"
        value={body}
        onChange={(event) => {
          setBody(event.target.value);
          setSent(false);
        }}
        placeholder="For example: Are you still looking for a frontend developer?"
        rows={3}
        maxLength={QUERY_MAX_LENGTH + 100}
      />
      <div className="query-ask-row">
        <small className={trimmed.length > QUERY_MAX_LENGTH ? 'form-error' : 'team-note'}>
          {trimmed.length}/{QUERY_MAX_LENGTH}
        </small>
        <Btn type="submit" icon={Send} disabled={!trimmed || trimmed.length > QUERY_MAX_LENGTH || sending}>
          {sending ? 'Sending…' : 'Send query'}
        </Btn>
      </div>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {sent && (
        <p className="team-note" role="status">
          Query sent. You will get a notification when the team answers.
        </p>
      )}
    </form>
  );
}

function QueryCard({ projectId, query, mode, api, highlighted, onChanged }) {
  const ref = useRef(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const trimmed = reply.trim();

  useEffect(() => {
    if (highlighted) ref.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, [highlighted]);

  const sendReply = async (event) => {
    event.preventDefault();
    if (!trimmed || trimmed.length > QUERY_MAX_LENGTH || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.reply(projectId, query._id, trimmed);
      onChanged(result.query);
      setReply('');
    } catch (e) {
      setError(e.message || 'Could not send your reply.');
    } finally {
      setBusy(false);
    }
  };

  const toggleStatus = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.setStatus(projectId, query._id, query.status === 'answered' ? 'open' : 'answered');
      onChanged(result.query);
    } catch (e) {
      setError(e.message || 'Could not change the status.');
    } finally {
      setBusy(false);
    }
  };

  const asker = query.author || {};
  const askerName = mode === 'asker' && query.mine ? 'You' : asker.name || 'Someone';

  return (
    <article ref={ref} className={`query-card${highlighted ? ' highlighted' : ''}`} aria-label={`Query from ${askerName}`}>
      <header className="query-head">
        <div>
          {mode === 'team' && asker.username ? (
            <Link to={`/people/${encodeURIComponent(asker.username)}`} className="link">
              <b>{askerName}</b>
            </Link>
          ) : (
            <b>{askerName}</b>
          )}
          <small title={new Date(query.createdAt).toLocaleString()}> · asked {timeAgo(query.createdAt)}</small>
        </div>
        <span className={`pill ${query.status === 'answered' ? 'green' : 'orange'}`}>{statusLabel(query.status)}</span>
      </header>
      <p className="query-body">{query.body}</p>

      {query.replies?.length > 0 && (
        <ul className="query-replies">
          {query.replies.map((item) => (
            <li key={item._id} className={item.fromTeam ? 'from-team' : 'from-asker'}>
              <div>
                <b>{item.mine ? 'You' : item.author?.name || 'Someone'}</b>
                {item.fromTeam && <span className="pill purple">Team</span>}
                <small> · {timeAgo(item.createdAt)}</small>
              </div>
              <p>{item.body}</p>
            </li>
          ))}
        </ul>
      )}

      {query.canReply && (
        <form className="query-reply" onSubmit={sendReply}>
          <label className="dm-sr-only" htmlFor={`query-reply-${query._id}`}>
            Reply
          </label>
          <textarea
            id={`query-reply-${query._id}`}
            rows={2}
            value={reply}
            onChange={(event) => setReply(event.target.value)}
            placeholder={mode === 'team' ? 'Answer this query…' : 'Add a follow-up…'}
            maxLength={QUERY_MAX_LENGTH + 100}
          />
          <div className="query-ask-row">
            {query.canChangeStatus ? (
              <Btn
                secondary
                className="small"
                icon={query.status === 'answered' ? RotateCcw : CheckCircle2}
                onClick={toggleStatus}
                disabled={busy}
              >
                {query.status === 'answered' ? 'Reopen' : 'Mark answered'}
              </Btn>
            ) : (
              <span />
            )}
            <Btn type="submit" className="small" icon={MessageSquareReply} disabled={!trimmed || trimmed.length > QUERY_MAX_LENGTH || busy}>
              {mode === 'team' ? 'Reply' : 'Send follow-up'}
            </Btn>
          </div>
        </form>
      )}
      {!query.canReply && query.canChangeStatus && (
        <Btn
          secondary
          className="small"
          icon={query.status === 'answered' ? RotateCcw : CheckCircle2}
          onClick={toggleStatus}
          disabled={busy}
        >
          {query.status === 'answered' ? 'Reopen' : 'Mark answered'}
        </Btn>
      )}
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
    </article>
  );
}
