import { GITHUB_API_URL, GithubApiError, githubError } from './githubRepos.js';

/*
 * [Sprint 7 · M8] Missed events: GitHub's delivery log for our webhook, and "Redeliver".
 *
 * GitHub keeps every delivery it tried to send to our webhook (also the ones our server never answered,
 * e.g. while Render's free server was asleep) and can send one again with the SAME X-GitHub-Delivery ID:
 *   GET  /repos/{owner}/{repo}/hooks/{hook_id}/deliveries                       the log, newest first
 *   POST /repos/{owner}/{repo}/hooks/{hook_id}/deliveries/{delivery_id}/attempts send one again (202)
 * lib/githubMissedEvents.js decides which ones were missed (rules: lib/githubMissedEventsRules.js).
 *
 * No database and no Express imports: unit tested without MongoDB (backend/test/githubSprint7Rules.test.js).
 * GitHub is reached through `fetchImpl`, so tests use a fake. The token is only ever in the Authorization
 * header: never in a return value, an error message or a log line.
 */

export const DELIVERIES_PER_PAGE = 100;
export const MAX_DELIVERY_PAGES = 3;
const REQUEST_TIMEOUT_MS = 10_000;
const FULL_NAME = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const CURSOR = /^[A-Za-z0-9_=+/-]{1,200}$/;

function hookPath(fullName, hookId) {
  if (typeof fullName !== 'string' || !FULL_NAME.test(fullName)) {
    throw new GithubApiError('unavailable', 'Not a GitHub repository name.');
  }
  const [owner, name] = fullName.split('/');
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/hooks/${hookId}/deliveries`;
}

async function request(method, path, accessToken, fetchImpl) {
  if (typeof accessToken !== 'string' || !accessToken) throw new GithubApiError('unauthorized', 'No GitHub authorization to use.');
  try {
    return await fetchImpl(`${GITHUB_API_URL}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${accessToken}`,
        'User-Agent': 'DevOrbit',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new GithubApiError('unavailable', 'Could not reach GitHub.');
  }
}

// 403 without rate-limit headers / 404: the account cannot manage the hook, or the hook is gone.
function cannotManageHook(response) {
  if (response.status === 404) return true;
  return response.status === 403 && response.headers.get('x-ratelimit-remaining') !== '0' && !response.headers.has('retry-after');
}

// GitHub pages the delivery log with a "cursor" in the Link header's rel="next" URL. null when there is none.
export function cursorFromLink(link) {
  const next = String(link || '').split(',').find((part) => /rel="next"/.test(part));
  const url = next ? /<([^>]+)>/.exec(next)?.[1] : null;
  if (!url) return null;
  let cursor = null;
  try {
    cursor = new URL(url).searchParams.get('cursor');
  } catch {
    return null;
  }
  return cursor && CURSOR.test(cursor) ? cursor : null;
}

/*
 * The webhook's recent deliveries, newest first (raw GitHub objects:
 * { id, guid, delivered_at, redelivery, status_code, event, action, ... }).
 * Stops at `since` (ms) or after MAX_DELIVERY_PAGES pages.
 * Throws GithubApiError: 'not_admin' when GitHub answers 403/404, 'unauthorized', 'rate_limited', 'unavailable'.
 */
export async function listHookDeliveries({ accessToken, fullName, hookId, since = 0, maxPages = MAX_DELIVERY_PAGES, fetchImpl = globalThis.fetch }) {
  if (!Number.isSafeInteger(hookId) || hookId <= 0) throw new GithubApiError('not_admin', 'No webhook to read.');
  const base = hookPath(fullName, hookId);
  const all = [];
  let cursor = null;
  for (let page = 1; page <= maxPages; page += 1) {
    const query = new URLSearchParams({ per_page: String(DELIVERIES_PER_PAGE) });
    if (cursor) query.set('cursor', cursor);
    const response = await request('GET', `${base}?${query}`, accessToken, fetchImpl);
    if (cannotManageHook(response)) {
      throw new GithubApiError('not_admin', 'The GitHub account cannot read this webhook\'s deliveries.', { status: response.status });
    }
    if (!response.ok) throw githubError(response);
    let data;
    try {
      data = await response.json();
    } catch {
      throw new GithubApiError('unavailable', 'GitHub sent an answer that could not be read.', { status: response.status });
    }
    if (!Array.isArray(data)) throw new GithubApiError('unavailable', 'GitHub sent an unexpected delivery list.');
    all.push(...data);
    const oldest = data.length ? Date.parse(data[data.length - 1]?.delivered_at) : NaN;
    cursor = cursorFromLink(response.headers.get('link'));
    if (!cursor || data.length < DELIVERIES_PER_PAGE || oldest < since) break;
  }
  return all;
}

/*
 * Asks GitHub to send one delivery again (POST .../deliveries/{id}/attempts -> 202).
 * GitHub sends it to our normal, signed POST /api/github/webhook with the same delivery ID, so
 * WebhookDelivery's unique deliveryId still makes sure it is processed at most once. -> true
 * Throws GithubApiError like listHookDeliveries().
 */
export async function redeliverHookDelivery({ accessToken, fullName, hookId, deliveryId, fetchImpl = globalThis.fetch }) {
  if (!Number.isSafeInteger(hookId) || hookId <= 0 || !Number.isSafeInteger(deliveryId) || deliveryId <= 0) {
    throw new GithubApiError('not_admin', 'No delivery to send again.');
  }
  const response = await request('POST', `${hookPath(fullName, hookId)}/${deliveryId}/attempts`, accessToken, fetchImpl);
  if (response.ok) return true; // GitHub answers 202 Accepted
  if (cannotManageHook(response)) {
    throw new GithubApiError('not_admin', 'GitHub refused to send the delivery again.', { status: response.status });
  }
  throw githubError(response);
}
