// [Testing · Sprint 1 · white box] Sign-up page (US-01), log-in page (US-02) and the shared auth layout,
// written from the coverage report: every submit path (success, server error, no message), the loading
// state, the demo button, the tab buttons and the theme switch.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const auth = vi.hoisted(() => ({ login: vi.fn(), register: vi.fn(), exploreDemo: vi.fn() }));
const theme = vi.hoisted(() => ({ dark: true, toggle: vi.fn() }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../context/ThemeContext', () => ({ useTheme: () => theme }));

import SignupPage from './SignupPage';
import LoginPage from './LoginPage';
import AuthLayout from '../components/AuthLayout';

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname}</p>;
}

function renderAt(entry) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route
          path="/signup"
          element={
            <>
              <SignupPage />
              <Where />
            </>
          }
        />
        <Route
          path="/login"
          element={
            <>
              <LoginPage />
              <Where />
            </>
          }
        />
        <Route
          path="/layout"
          element={
            <>
              <AuthLayout mode="something-else">
                <p>child</p>
              </AuthLayout>
              <Where />
            </>
          }
        />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
}

const where = () => screen.getByTestId('where').textContent;
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
};

beforeEach(() => {
  auth.login.mockReset();
  auth.register.mockReset();
  auth.exploreDemo.mockReset();
  theme.dark = true;
  theme.toggle.mockReset();
});

function fillSignup() {
  fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Mira Patel' } });
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'mira@example.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'long enough' } });
}

describe('Sign-up page (US-01)', () => {
  it('creates the account with the typed values and opens the dashboard', async () => {
    const pending = deferred();
    auth.register.mockReturnValue(pending.promise);
    renderAt('/signup');
    expect(screen.getByRole('heading', { name: 'Create your account' })).toBeTruthy();
    fillSignup();
    fireEvent.click(screen.getByRole('button', { name: /Create account/ }));

    expect(auth.register).toHaveBeenCalledWith('Mira Patel', 'mira@example.com', 'long enough');
    expect(screen.getByRole('button', { name: /Creating account/ }).disabled).toBe(true); // loading state
    pending.resolve({});
    await waitFor(() => expect(where()).toBe('/dashboard'));
  });

  it('shows the server message when the account cannot be created, and the button works again', async () => {
    auth.register.mockRejectedValue(new Error('An account with this email already exists.'));
    renderAt('/signup');
    fillSignup();
    fireEvent.click(screen.getByRole('button', { name: /Create account/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('An account with this email already exists.');
    expect(screen.getByRole('button', { name: /Create account/ }).disabled).toBe(false);
    expect(where()).toBe('/signup');
  });

  it('explains how to continue when the API cannot be reached (error without a message)', async () => {
    auth.register.mockRejectedValue({});
    renderAt('/signup');
    fillSignup();
    fireEvent.click(screen.getByRole('button', { name: /Create account/ }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not connect to the API/);
  });
});

describe('Log-in page (US-02)', () => {
  const fillLogin = () => {
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'mira@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'long enough' } });
  };

  it('logs in and goes back to the page that asked for the login', async () => {
    auth.login.mockResolvedValue({});
    renderAt({ pathname: '/login', state: { from: { pathname: '/project/p1', search: '?tab=tasks' } } });
    fillLogin();
    fireEvent.click(screen.getByRole('button', { name: /Log in to DevOrbit/ }));
    expect(auth.login).toHaveBeenCalledWith('mira@example.com', 'long enough');
    await waitFor(() => expect(where()).toBe('/project/p1'));
  });

  it('shows the confirmation sent by the password reset page', () => {
    renderAt({ pathname: '/login', state: { notice: 'Your password has been changed.' } });
    expect(screen.getByRole('status').textContent).toBe('Your password has been changed.');
  });

  it('ignores a notice that is not text', () => {
    renderAt({ pathname: '/login', state: { notice: { html: '<b>x</b>' } } });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows the server message for a wrong password, and a hint when the API is unreachable', async () => {
    auth.login.mockRejectedValueOnce(new Error('Invalid email or password.'));
    renderAt('/login');
    fillLogin();
    fireEvent.click(screen.getByRole('button', { name: /Log in to DevOrbit/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('Invalid email or password.');

    auth.login.mockRejectedValueOnce(undefined);
    fireEvent.click(screen.getByRole('button', { name: /Log in to DevOrbit/ }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Could not connect to the DevOrbit API/));
    expect(where()).toBe('/login');
  });

  it('the demo button opens the interactive demo', () => {
    renderAt('/login');
    fireEvent.click(screen.getByRole('button', { name: /Explore the interactive demo/ }));
    expect(auth.exploreDemo).toHaveBeenCalledTimes(1);
    expect(where()).toBe('/dashboard');
  });

  it('"Forgot password?" opens the reset page', () => {
    renderAt('/login');
    fireEvent.click(screen.getByRole('link', { name: 'Forgot password?' }));
    expect(where()).toBe('/forgot-password');
  });
});

describe('Auth layout', () => {
  it('the Sign up and Log in tabs switch between the two pages', () => {
    renderAt('/login');
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    expect(where()).toBe('/signup');
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(where()).toBe('/login');
  });

  it('marks the tab of the current page as active', () => {
    renderAt('/signup');
    expect(screen.getByRole('button', { name: 'Sign up' }).className).toBe('active');
    expect(screen.getByRole('button', { name: 'Log in' }).className).toBe('');
  });

  it('an unknown mode falls back to the log-in heading', () => {
    renderAt('/layout');
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeTruthy();
    expect(screen.getByText('child')).toBeTruthy();
  });

  it('the theme button says what it will switch to, and switches', () => {
    const { unmount } = renderAt('/login');
    const dark = screen.getByRole('button', { name: 'Toggle theme' });
    expect(dark.title).toBe('Switch to light mode');
    fireEvent.click(dark);
    expect(theme.toggle).toHaveBeenCalledTimes(1);
    unmount();

    theme.dark = false;
    renderAt('/login');
    expect(screen.getByRole('button', { name: 'Toggle theme' }).title).toBe('Switch to dark mode');
  });
});
