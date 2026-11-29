// [Testing · Sprint 4 · white box] GitHub panel (US-31 connect, US-32 repository, US-33 manage, US-34 webhook).
// Written from the coverage report: every connection state and its text, missing names and dates, the
// default messages of each failed action, the repository picker's cancel / empty / unmount paths, and the
// webhook box's delivery list.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import GithubIntegrationPanel from './GithubIntegrationPanel';
import GithubRepositoryPicker from './GithubRepositoryPicker';
import GithubWebhookStatus from './GithubWebhookStatus';

const repo = { id: 101, fullName: 'octo/devorbit', htmlUrl: 'https://github.com/octo/devorbit', private: false };
const statusOf = (extra = {}) => ({
  configured: true,
  connection: { githubLogin: 'octo', authorizedBy: null }, // no authorizedAt: no date is shown
  connectionState: 'active',
  repository: repo,
  canSelectRepository: true,
  canReauthorize: true,
  canDisconnect: true,
  canVerify: true,
  canAuthorize: true,
  webhook: null,
  ...extra,
});
function makeApi(status = statusOf(), overrides = {}) {
  return {
    status: vi.fn().mockResolvedValue(status),
    authorize: vi.fn(),
    verify: vi.fn(),
    disconnect: vi.fn(),
    repositories: vi.fn().mockResolvedValue({ githubLogin: 'octo', repositories: [repo], selectedId: 101 }),
    selectRepository: vi.fn(),
    deliveries: vi.fn().mockResolvedValue({ deliveries: [] }),
    ...overrides,
  };
}
const panel = (api, props = {}) =>
  render(
    <MemoryRouter>
      <GithubIntegrationPanel projectId="p1" api={api} navigateTo={vi.fn()} {...props} />
    </MemoryRouter>
  );
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(() => vi.restoreAllMocks());

describe('GithubIntegrationPanel states', () => {
  it('Active with nobody named and no dates: "Authorized", "Public repository" only', async () => {
    panel(makeApi());
    expect(await screen.findByText('Authorized as @octo')).toBeTruthy();
    const account = screen.getByText('Authorized as @octo').closest('.github-account');
    expect(account.querySelector('small').textContent).toBe('Authorized');
    expect(screen.getByText(/Public/).closest('small').textContent).toBe('Public repository');
  });

  it('a connected-by name and a date are shown when known', async () => {
    const at = '2026-11-01T00:00:00Z';
    panel(
      makeApi(
        statusOf({
          connection: { githubLogin: 'octo', authorizedAt: at, authorizedBy: { name: 'Gina' } },
          repository: { ...repo, private: true, connectedBy: { name: 'Gina' }, connectedAt: at },
        })
      )
    );
    expect((await screen.findByText(/By Gina/)).textContent).toMatch(/^By Gina · /);
    expect(screen.getByText(/Connected by Gina/).textContent).toMatch(/Private repository · Connected by Gina · /);
  });

  it('needs re-authorization: unreadable token text vs rejected token text', async () => {
    const { unmount } = panel(makeApi(statusOf({ connectionState: 'needs_reauthorization', reauthorizationReason: 'token_unreadable' })));
    expect(await screen.findByText(/can no longer be read on this server/)).toBeTruthy();
    expect(screen.getByText('Re-authorization needed', { selector: '.pill' })).toBeTruthy();
    unmount();
    panel(makeApi(statusOf({ connectionState: 'needs_reauthorization', reauthorizationReason: 'token_rejected' })));
    expect(await screen.findByText(/no longer accepts this project's authorization \(it may have expired/)).toBeTruthy();
  });

  it('repository unavailable: Owner may choose another (and cancel); an Admin is only told to re-authorize', async () => {
    const api = makeApi(statusOf({ connectionState: 'repository_unavailable' }));
    const { unmount } = panel(api);
    expect(await screen.findByText(/, or choose another repository\./)).toBeTruthy();
    fireEvent.click(screen.getByText('Choose another repository'));
    expect(await screen.findByRole('form', { name: 'Choose a GitHub repository' })).toBeTruthy();
    fireEvent.click(screen.getAllByText('Cancel')[0]);
    expect(screen.queryByRole('form', { name: 'Choose a GitHub repository' })).toBeNull();
    unmount();
    panel(makeApi(statusOf({ connectionState: 'repository_unavailable', canSelectRepository: false })));
    expect(await screen.findByText(/Re-authorize with an account that can\./)).toBeTruthy();
    expect(screen.queryByText('Choose another repository')).toBeNull();
  });

  it('not verified: its pill and its hint', async () => {
    panel(makeApi(statusOf({ connectionState: 'unverified' })));
    expect(await screen.findByText('Not verified', { selector: '.pill' })).toBeTruthy();
    expect(screen.getByText(/access to the repository could not be confirmed yet/)).toBeTruthy();
  });

  it('disconnected: who and when, the last repository, with or without the re-authorize hint', async () => {
    const at = '2026-11-02T00:00:00Z';
    const { unmount } = panel(makeApi(statusOf({ connectionState: 'disconnected', disconnectedBy: { name: 'Gus' }, disconnectedAt: at })));
    expect((await screen.findByText(/^By Gus/)).textContent).toMatch(/^By Gus · /);
    expect(screen.getByText('Last repository:', { exact: false })).toBeTruthy();
    expect(screen.getByText(/Re-authorize GitHub to connect it again\./)).toBeTruthy();
    unmount();
    panel(makeApi(statusOf({ connectionState: 'disconnected', canReauthorize: false, configured: false })));
    expect(await screen.findByText('Disconnected', { selector: 'small' })).toBeTruthy();
    expect(screen.queryByText(/Re-authorize GitHub to connect it again/)).toBeNull();
  });

  it('a status answer that arrives after the panel is gone is dropped (success and failure)', async () => {
    const ok = deferred();
    const { unmount } = panel(makeApi(undefined, { status: vi.fn(() => ok.promise) }));
    unmount();
    await act(async () => ok.resolve(statusOf()));
    const bad = deferred();
    const second = panel(makeApi(undefined, { status: vi.fn(() => bad.promise) }));
    second.unmount();
    await act(async () => bad.reject(new Error('late')));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a load error without a message uses the default text', async () => {
    panel(makeApi(undefined, { status: vi.fn().mockRejectedValue({}) }));
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load the GitHub connection.');
  });
});

describe('GithubIntegrationPanel actions: default messages', () => {
  it('Re-authorize, Check connection and Disconnect failures without a message', async () => {
    const api = makeApi(undefined, {
      authorize: vi.fn().mockRejectedValue({}),
      verify: vi.fn().mockRejectedValue({}),
      disconnect: vi.fn().mockRejectedValue({}),
    });
    panel(api);
    await screen.findByText('Authorized as @octo');
    await act(async () => fireEvent.click(screen.getByText('Re-authorize GitHub')));
    expect(screen.getByRole('alert').textContent).toBe('Could not start the GitHub connection.');
    await act(async () => fireEvent.click(screen.getByText('Check connection')));
    expect(screen.getByRole('alert').textContent).toBe('Could not check the GitHub connection.');
    fireEvent.click(screen.getByText('Disconnect', { selector: '.github-disconnect' }));
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText('octo/devorbit')).toBeTruthy();
    await act(async () => fireEvent.click(within(dialog).getByText('Disconnect')));
    expect(within(dialog).getByRole('alert').textContent).toBe('Could not disconnect GitHub.');
    fireEvent.click(within(dialog).getByText('Cancel'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('disconnect without a repository names GitHub; success works without onChange', async () => {
    const api = makeApi(statusOf({ connectionState: 'needs_repository', repository: null }), {
      disconnect: vi.fn().mockResolvedValue({ ...statusOf({ connectionState: 'disconnected', repository: null }), revokedOnGithub: true }),
    });
    panel(api);
    await screen.findByText('Authorized as @octo');
    fireEvent.click(screen.getByText('Disconnect', { selector: '.github-disconnect' }));
    expect(within(screen.getByRole('alertdialog')).getByText(/GitHub will be disconnected from this project\./)).toBeTruthy();
    await act(async () => fireEvent.click(within(screen.getByRole('alertdialog')).getByText('Disconnect')));
    expect(screen.getByRole('status').textContent).toMatch(/^GitHub was disconnected from this project\./);
  });

  it('a chosen repository without a name in the answer reads "The repository is connected"', async () => {
    const api = makeApi(statusOf({ connectionState: 'needs_repository', repository: null }), {
      repositories: vi.fn().mockResolvedValue({ githubLogin: 'octo', repositories: [repo], selectedId: null }),
      selectRepository: vi.fn().mockResolvedValue(statusOf({ repository: null, connectionState: 'needs_repository' })),
    });
    panel(api);
    fireEvent.click(await screen.findByText('Choose repository'));
    fireEvent.click(await screen.findByRole('radio'));
    await act(async () => fireEvent.click(screen.getByText('Connect repository')));
    expect(screen.getByRole('status').textContent).toBe('The repository is connected. The GitHub connection is Active.');
  });

  it('without navigateTo the browser itself is sent to GitHub (jsdom only reports "not implemented")', async () => {
    const jsdomNotice = vi.spyOn(console, 'error').mockImplementation(() => {});
    const api = makeApi(undefined, { authorize: vi.fn().mockResolvedValue({ url: 'https://github.com/login/oauth/authorize?x=1' }) });
    render(
      <MemoryRouter>
        <GithubIntegrationPanel projectId="p1" api={api} />
      </MemoryRouter>
    );
    await screen.findByText('Authorized as @octo');
    await act(async () => fireEvent.click(screen.getByText('Re-authorize GitHub')));
    expect(api.authorize).toHaveBeenCalledWith('p1');
    expect(screen.queryByRole('alert')).toBeNull(); // no error: the page tried to leave for GitHub
    expect(screen.getByText('Opening GitHub…')).toBeTruthy();
    jsdomNotice.mockRestore();
  });
});

describe('GithubRepositoryPicker', () => {
  it('answers after unmount are dropped; an answer without repositories is the empty list with Cancel', async () => {
    const late = deferred();
    const lateOk = deferred();
    const first = render(<GithubRepositoryPicker projectId="p1" api={{ repositories: () => late.promise }} />);
    first.unmount();
    const second = render(<GithubRepositoryPicker projectId="p2" api={{ repositories: () => lateOk.promise }} />);
    second.unmount();
    await act(async () => {
      late.reject(new Error('late'));
      lateOk.resolve({ githubLogin: 'octo', repositories: [repo] });
    });
    const onCancel = vi.fn();
    render(
      <GithubRepositoryPicker
        projectId="p1"
        api={{ repositories: vi.fn().mockResolvedValue({ githubLogin: 'octo' }) }}
        onCancel={onCancel}
      />
    );
    expect(await screen.findByText(/No repositories were found for @octo/)).toBeTruthy();
    fireEvent.click(screen.getByText('Cancel'));
    expect(onCancel).toHaveBeenCalled();
  });

  it('a load error offers Cancel; a submit without a choice asks for one', async () => {
    const onCancel = vi.fn();
    const { unmount } = render(
      <GithubRepositoryPicker projectId="p1" api={{ repositories: vi.fn().mockRejectedValue({}) }} onCancel={onCancel} />
    );
    expect((await screen.findByRole('alert')).textContent).toContain('Could not load your GitHub repositories.');
    fireEvent.click(screen.getByText('Cancel'));
    expect(onCancel).toHaveBeenCalled();
    unmount();
    render(
      <GithubRepositoryPicker
        projectId="p1"
        api={{ repositories: vi.fn().mockResolvedValue({ githubLogin: 'octo', repositories: [repo] }) }}
      />
    );
    const form = await screen.findByRole('form', { name: 'Choose a GitHub repository' });
    fireEvent.submit(form);
    expect(screen.getByRole('alert').textContent).toBe('Choose a repository first.');
  });
});

describe('GithubWebhookStatus', () => {
  const open = async () => {
    const details = document.querySelector('details');
    details.open = true;
    await act(async () => fireEvent(details, new Event('toggle')));
  };

  it('an unknown status and no message use the defaults; no api means no delivery list', () => {
    render(<GithubWebhookStatus projectId="p1" webhook={{ status: 'mystery' }} />);
    expect(screen.getByText('Webhook not set up')).toBeTruthy();
    expect(screen.getByText(/Choose the repository again to set up the webhook/)).toBeTruthy();
    expect(document.querySelector('details')).toBeNull();
  });

  it('deliveries: every status, 1 / N entries, a failure with and without its error, a reason, unknown status', async () => {
    const deliveries = [
      { deliveryId: 'a', event: 'push', status: 'processed', entries: 1, receivedAt: new Date().toISOString() },
      { deliveryId: 'b', event: 'push', action: 'x', status: 'processed', entries: 3 },
      { deliveryId: 'c', event: 'issues', status: 'failed', lastError: 'GitHub unavailable' },
      { deliveryId: 'd', event: 'issues', status: 'failed' },
      { deliveryId: 'e', event: 'ping', status: 'ignored', reason: 'GitHub ping' },
      { deliveryId: 'f', event: 'star', status: 'ignored' },
      { deliveryId: 'g', event: 'push', status: 'queued' },
    ];
    render(
      <GithubWebhookStatus
        projectId="p1"
        webhook={{ status: 'active', message: 'All good' }}
        api={{ deliveries: vi.fn().mockResolvedValue({ deliveries }) }}
      />
    );
    await open();
    const rows = [...document.querySelectorAll('.github-deliveries li')].map((li) => li.textContent);
    expect(rows[0]).toMatch(/^pushAdded to feed1 new entry · /);
    expect(rows[1]).toBe('push · xAdded to feed3 new entries');
    expect(rows[2]).toBe('issuesFailedGitHub unavailable');
    expect(rows[3]).toBe('issuesFailedProcessing failed');
    expect(rows[4]).toBe('pingIgnoredGitHub ping');
    expect(rows[5]).toBe('starIgnored');
    expect(rows[6]).toBe('pushqueued');
  });

  it('an answer without deliveries is "No deliveries yet"; an error shows its text or the default', async () => {
    const { unmount } = render(<GithubWebhookStatus projectId="p1" webhook={null} api={{ deliveries: vi.fn().mockResolvedValue(null) }} />);
    await open();
    expect(screen.getByText(/No deliveries yet/)).toBeTruthy();
    unmount();
    render(<GithubWebhookStatus projectId="p1" webhook={null} api={{ deliveries: vi.fn().mockRejectedValue({}) }} />);
    await open();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not load webhook deliveries.'));
  });

  it('closing the box, or opening it again after it loaded, does not reload; an api that loses deliveries() is ignored', async () => {
    const api = { deliveries: vi.fn().mockResolvedValue({ deliveries: [] }) };
    render(<GithubWebhookStatus projectId="p1" webhook={null} api={api} />);
    await open();
    await open();
    const details = document.querySelector('details');
    details.open = false;
    fireEvent(details, new Event('toggle'));
    expect(api.deliveries).toHaveBeenCalledTimes(1);
    const fresh = { deliveries: vi.fn() };
    const second = render(<GithubWebhookStatus projectId="p2" webhook={null} api={fresh} />);
    delete fresh.deliveries; // the list was rendered, then the api no longer offers it
    const box = second.container.querySelector('details');
    box.open = true;
    fireEvent(box, new Event('toggle'));
    expect(second.container.textContent).toContain('Loading…');
  });
});
