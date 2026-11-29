// [Testing · Sprint 1 · white box] The session state behind US-01 (sign up), US-02 (log in) and US-03 (log out):
// restoring a session from the refresh cookie, the demo identity, logging out (also when the server call fails),
// session expiry, and the "component already unmounted" guards. The API layer is replaced by test doubles.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  authApi: { refresh: vi.fn(), login: vi.fn(), register: vi.fn(), logout: vi.fn() },
  setAccessToken: vi.fn(),
  clearAccessToken: vi.fn(),
}));
vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal()), ...mocks }));

import { AuthProvider, useAuth } from './AuthContext';

const serverUser = { id: 'u1', name: 'Mira Patel', email: 'mira@example.com', username: 'mira', skills: ['React'] };

function Probe() {
  const { user, loading, login, register, exploreDemo, logout, updateUser } = useAuth();
  return (
    <div>
      <p data-testid="state">{loading ? 'loading' : user ? `${user.name}|${user.isDemo ? 'demo' : 'real'}|${user.bio}` : 'signed out'}</p>
      <button onClick={() => login('mira@example.com', 'long enough')}>login</button>
      <button onClick={() => register('Mira Patel', 'mira@example.com', 'long enough')}>register</button>
      <button onClick={exploreDemo}>demo</button>
      <button onClick={() => logout()}>logout</button>
      <button onClick={() => updateUser({ bio: 'Builds things' })}>update</button>
    </div>
  );
}

const renderAuth = () =>
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>
  );
const state = () => screen.getByTestId('state').textContent;
const saved = () => JSON.parse(localStorage.getItem('devorbit_user') || 'null');

beforeEach(() => {
  for (const fn of Object.values(mocks.authApi)) fn.mockReset();
  mocks.setAccessToken.mockReset();
  mocks.clearAccessToken.mockReset();
  localStorage.clear();
});

describe('restoring the session on page load', () => {
  it('a valid refresh cookie restores the user and keeps a copy for the next load', async () => {
    mocks.authApi.refresh.mockResolvedValue({ accessToken: 'token-1', user: serverUser });
    renderAuth();
    expect(state()).toBe('loading');
    await waitFor(() => expect(state()).toBe('Mira Patel|real|'));
    expect(mocks.setAccessToken).toHaveBeenCalledWith('token-1');
    expect(saved()).toMatchObject({ id: 'u1', name: 'Mira Patel', isDemo: false });
  });

  it('no valid session: signed out, token and saved copy removed', async () => {
    localStorage.setItem('devorbit_user', JSON.stringify({ id: 'old', name: 'Old' }));
    mocks.authApi.refresh.mockRejectedValue(new Error('Session expired.'));
    renderAuth();
    await waitFor(() => expect(state()).toBe('signed out'));
    expect(mocks.clearAccessToken).toHaveBeenCalled();
    expect(localStorage.getItem('devorbit_user')).toBeNull();
  });

  it('a demo identity saved by an older build is removed and never restores a login', async () => {
    localStorage.setItem('devorbit_user', JSON.stringify({ id: 'demo-user', isDemo: true }));
    mocks.authApi.refresh.mockReturnValue(new Promise(() => {})); // still waiting
    renderAuth();
    expect(localStorage.getItem('devorbit_user')).toBeNull();
    expect(state()).toBe('loading');
  });

  it('a damaged saved copy is ignored instead of crashing', async () => {
    localStorage.setItem('devorbit_user', '{not json');
    mocks.authApi.refresh.mockRejectedValue(new Error('no session'));
    renderAuth();
    await waitFor(() => expect(state()).toBe('signed out'));
  });

  it('nothing is updated when the page closes before the refresh answers', async () => {
    let finish;
    mocks.authApi.refresh.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const { unmount } = renderAuth();
    unmount();
    await act(async () => {
      finish({ accessToken: 'late', user: serverUser });
    });
    expect(mocks.setAccessToken).not.toHaveBeenCalled();
    expect(localStorage.getItem('devorbit_user')).toBeNull();
  });

  it('nothing is cleared when the page closes before the refresh fails', async () => {
    let fail;
    mocks.authApi.refresh.mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject;
      })
    );
    const { unmount } = renderAuth();
    unmount();
    await act(async () => {
      fail(new Error('late failure'));
    });
    expect(mocks.clearAccessToken).not.toHaveBeenCalled();
  });
});

describe('log in, sign up, demo, update and log out', () => {
  beforeEach(() => {
    mocks.authApi.refresh.mockRejectedValue(new Error('no session'));
  });

  it('US-02 log in stores the access token in memory and the user', async () => {
    mocks.authApi.login.mockResolvedValue({ accessToken: 'token-2', user: serverUser });
    renderAuth();
    await waitFor(() => expect(state()).toBe('signed out'));
    fireEvent.click(screen.getByText('login'));
    await waitFor(() => expect(state()).toBe('Mira Patel|real|'));
    expect(mocks.authApi.login).toHaveBeenCalledWith({ email: 'mira@example.com', password: 'long enough' });
    expect(mocks.setAccessToken).toHaveBeenLastCalledWith('token-2');
  });

  it('US-01 sign up signs the new user in straight away', async () => {
    mocks.authApi.register.mockResolvedValue({ accessToken: 'token-3', user: serverUser });
    renderAuth();
    await waitFor(() => expect(state()).toBe('signed out'));
    fireEvent.click(screen.getByText('register'));
    await waitFor(() => expect(state()).toBe('Mira Patel|real|'));
    expect(mocks.authApi.register).toHaveBeenCalledWith({ name: 'Mira Patel', email: 'mira@example.com', password: 'long enough' });
  });

  it('the demo identity lives in memory only and is never saved', async () => {
    renderAuth();
    await waitFor(() => expect(state()).toBe('signed out'));
    fireEvent.click(screen.getByText('demo'));
    expect(state()).toBe('Aarav Mehta|demo|Full-stack developer · Building useful things');
    expect(localStorage.getItem('devorbit_user')).toBeNull();
    expect(mocks.clearAccessToken).toHaveBeenCalled();
  });

  it('updateUser merges the change into the current user and saves it', async () => {
    mocks.authApi.login.mockResolvedValue({ accessToken: 't', user: serverUser });
    renderAuth();
    await waitFor(() => expect(state()).toBe('signed out'));
    fireEvent.click(screen.getByText('login'));
    await waitFor(() => expect(state()).toBe('Mira Patel|real|'));
    fireEvent.click(screen.getByText('update'));
    expect(state()).toBe('Mira Patel|real|Builds things');
    expect(saved().bio).toBe('Builds things');
  });

  it('US-03 log out ends the server session and clears everything', async () => {
    mocks.authApi.login.mockResolvedValue({ accessToken: 't', user: serverUser });
    mocks.authApi.logout.mockResolvedValue({ message: 'Logged out successfully.' });
    renderAuth();
    await waitFor(() => expect(state()).toBe('signed out'));
    fireEvent.click(screen.getByText('login'));
    await waitFor(() => expect(state()).toBe('Mira Patel|real|'));
    fireEvent.click(screen.getByText('logout'));
    await waitFor(() => expect(state()).toBe('signed out'));
    expect(mocks.authApi.logout).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('devorbit_user')).toBeNull();
  });

  it('US-03 log out still clears the screen when the server call fails (session already gone)', async () => {
    mocks.authApi.login.mockResolvedValue({ accessToken: 't', user: serverUser });
    mocks.authApi.logout.mockRejectedValue(new Error('Network down'));
    renderAuth();
    await waitFor(() => expect(state()).toBe('signed out'));
    fireEvent.click(screen.getByText('login'));
    await waitFor(() => expect(state()).toBe('Mira Patel|real|'));
    fireEvent.click(screen.getByText('logout'));
    await waitFor(() => expect(state()).toBe('signed out'));
  });

  it('logging out of the demo (or when signed out) never calls the server', async () => {
    renderAuth();
    await waitFor(() => expect(state()).toBe('signed out'));
    fireEvent.click(screen.getByText('logout'));
    fireEvent.click(screen.getByText('demo'));
    fireEvent.click(screen.getByText('logout'));
    await waitFor(() => expect(state()).toBe('signed out'));
    expect(mocks.authApi.logout).not.toHaveBeenCalled();
  });

  it('an expired session (event from the API layer) signs the user out', async () => {
    mocks.authApi.login.mockResolvedValue({ accessToken: 't', user: serverUser });
    renderAuth();
    await waitFor(() => expect(state()).toBe('signed out'));
    fireEvent.click(screen.getByText('login'));
    await waitFor(() => expect(state()).toBe('Mira Patel|real|'));
    act(() => {
      window.dispatchEvent(new Event('devorbit:session-expired'));
    });
    expect(state()).toBe('signed out');
    expect(localStorage.getItem('devorbit_user')).toBeNull();
  });
});
