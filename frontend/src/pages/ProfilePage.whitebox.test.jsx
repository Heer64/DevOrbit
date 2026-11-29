// [Testing · Sprint 1 · white box] Edit my profile (US-05): bio, skill tags (add / duplicate / remove), links,
// saving (success and failure), the photo checks (type and 2 MB limit, before anything is sent), photo
// upload and removal, the demo profile, and the page's navigation buttons. Written from the coverage report.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const auth = vi.hoisted(() => ({ user: null, updateUser: vi.fn() }));
const mocks = vi.hoisted(() => ({
  profileApi: { snapshot: vi.fn(), followers: vi.fn(), following: vi.fn(), update: vi.fn(), uploadAvatar: vi.fn(), removeAvatar: vi.fn() },
  projectApi: { list: vi.fn() },
}));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../components/MyPortfolioPanel', () => ({ default: () => null }));
vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal()), ...mocks }));

import ProfilePage from './ProfilePage';

const realUser = () => ({
  id: 'u1',
  name: 'Mira Patel',
  fullName: 'Mira Patel',
  username: 'mira',
  bio: 'I build things.',
  skills: ['React'],
  isDemo: false,
});

function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.hash}`}</p>;
}
const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/profile']}>
      <Routes>
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
const where = () => screen.getByTestId('where').textContent;
const openEditor = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Edit profile' }));
  return screen.getByRole('heading', { name: 'Edit your profile' });
};
const photoInput = () => screen.getByLabelText('Profile photo file');
const choose = (file) => fireEvent.change(photoInput(), { target: { files: file ? [file] : [] } });

beforeEach(() => {
  vi.clearAllMocks();
  auth.user = realUser();
  mocks.profileApi.snapshot.mockResolvedValue({
    snapshot: {
      projects: 1,
      completedProjects: 0,
      tasksCompleted: 0,
      tasksCompletedThisWeek: 0,
      messagesPosted: 0,
      decisionsRecorded: 0,
      collaborators: 0,
      followerCount: 1,
      followingCount: 0,
      joinedAt: null,
    },
  });
  mocks.profileApi.followers.mockResolvedValue({ people: [], total: 1, page: 1, pageSize: 20, hasMore: false });
  mocks.profileApi.following.mockResolvedValue({ people: [], total: 0, page: 1, pageSize: 20, hasMore: false });
  mocks.projectApi.list.mockResolvedValue({ projects: [] });
});

describe('US-05 edit the profile', () => {
  it('bio, skill tags and links are saved together, and the page confirms it', async () => {
    mocks.profileApi.update.mockImplementation((payload) => Promise.resolve({ user: { ...auth.user, ...payload } }));
    renderPage();
    await openEditor();

    fireEvent.change(screen.getByLabelText(/Headline \/ bio/), { target: { value: '  Builds realtime apps  ' } });
    expect(screen.getByText('24/500')).toBeTruthy(); // live character count
    const skillBox = screen.getByPlaceholderText('e.g. TypeScript');
    fireEvent.change(skillBox, { target: { value: ' Rust ' } });
    fireEvent.keyDown(skillBox, { key: 'Enter' }); // Enter adds
    fireEvent.change(skillBox, { target: { value: 'Rust' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' })); // a duplicate is not added twice
    fireEvent.change(skillBox, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' })); // blank is ignored
    fireEvent.keyDown(skillBox, { key: 'a' }); // other keys do nothing
    fireEvent.change(screen.getByPlaceholderText('https://github.com/username'), { target: { value: ' github.com/mira ' } });
    fireEvent.change(screen.getByPlaceholderText('https://linkedin.com/in/username'), {
      target: { value: 'https://linkedin.com/in/mira/' },
    });
    fireEvent.change(screen.getByPlaceholderText('e.g. Realtime collaboration tools'), { target: { value: ' Live apps ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await screen.findByText('Profile updated successfully.');
    expect(mocks.profileApi.update).toHaveBeenCalledWith({
      bio: 'Builds realtime apps',
      headline: 'Builds realtime apps',
      skills: ['React', 'Rust'],
      githubUrl: 'github.com/mira',
      linkedinUrl: 'https://linkedin.com/in/mira/',
      focus: 'Live apps',
      exploring: '',
      openTo: '',
    });
    expect(auth.updateUser).toHaveBeenCalled();
    const hrefs = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
    expect(hrefs).toContain('https://github.com/mira'); // https:// added to a bare address
    expect(hrefs).toContain('https://linkedin.com/in/mira/');
    expect(screen.getByText('linkedin.com/in/mira')).toBeTruthy(); // shown without https:// and trailing slash
  });

  it('removing a skill chip takes it out of the list; at most 10 skills can be added', async () => {
    auth.user = { ...realUser(), skills: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] };
    renderPage();
    await openEditor();
    const skillBox = screen.getByPlaceholderText('e.g. TypeScript');
    fireEvent.change(skillBox, { target: { value: 'Eleventh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.queryByRole('button', { name: 'Eleventh' })).toBeNull(); // boundary: the 11th is refused
    fireEvent.click(screen.getByRole('button', { name: 'J' }));
    expect(screen.queryByRole('button', { name: 'J' })).toBeNull();
  });

  it('a failed save keeps the editor open with the server message, or a fallback text', async () => {
    mocks.profileApi.update.mockRejectedValueOnce(new Error('Bio must be 500 characters or fewer.')).mockRejectedValueOnce({});
    renderPage();
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Bio must be 500 characters or fewer.');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not save your profile.'));
    expect(screen.getByRole('heading', { name: 'Edit your profile' })).toBeTruthy();
  });

  it('Cancel closes the editor; the About, Skills and "Add a skill" buttons open it', async () => {
    renderPage();
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { name: 'Edit your profile' })).toBeNull();
    for (const name of ['Edit about', 'Edit skills', 'Add a skill', 'Add details']) {
      fireEvent.click(screen.getByRole('button', { name }));
      expect(screen.getByRole('heading', { name: 'Edit your profile' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    }
  });
});

describe('US-05 profile photo (JPEG or PNG, at most 2 MB)', () => {
  it('a wrong type or a file over 2 MB is refused before anything is uploaded', async () => {
    renderPage();
    await openEditor();
    choose(new File(['gif'], 'cat.gif', { type: 'image/gif' }));
    expect(screen.getByRole('alert').textContent).toBe('Photo must be a JPEG or PNG image.');
    choose(new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' }));
    expect(screen.getByRole('alert').textContent).toBe('Photo must be 2 MB or smaller.');
    choose(null); // the picker was closed without a file
    expect(mocks.profileApi.uploadAvatar).not.toHaveBeenCalled();
  });

  it('a valid photo of exactly 2 MB is uploaded straight away', async () => {
    const stored = { ...realUser(), avatarUrl: '/uploads/avatars/a.jpg' };
    let finish;
    mocks.profileApi.uploadAvatar.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    renderPage();
    await openEditor();
    const file = new File([new Uint8Array(2 * 1024 * 1024)], 'me.jpg', { type: 'image/jpeg' });
    choose(file);
    expect(mocks.profileApi.uploadAvatar).toHaveBeenCalledWith(file);
    expect(screen.getByRole('button', { name: 'Working…' }).disabled).toBe(true);
    await act(async () => finish({ user: stored }));
    expect(auth.updateUser).toHaveBeenCalledWith(stored);
  });

  it('upload and removal errors are shown (with a fallback text)', async () => {
    auth.user = { ...realUser(), avatarUrl: '/uploads/avatars/old.png' };
    mocks.profileApi.uploadAvatar.mockRejectedValueOnce({});
    mocks.profileApi.removeAvatar.mockRejectedValueOnce(new Error('Storage is down.')).mockRejectedValueOnce({});
    renderPage();
    await openEditor();
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeTruthy();
    choose(new File(['png'], 'me.png', { type: 'image/png' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Could not upload your photo.');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Storage is down.'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not remove your photo.'));
  });

  it('removing the photo saves the change', async () => {
    auth.user = { ...realUser(), avatarUrl: '/uploads/avatars/old.png' };
    mocks.profileApi.removeAvatar.mockResolvedValue({ user: realUser() });
    renderPage();
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(auth.updateUser).toHaveBeenCalledWith(realUser()));
  });

  it('the camera button opens the file picker', async () => {
    renderPage();
    await openEditor();
    const click = vi.spyOn(photoInput(), 'click');
    fireEvent.click(screen.getByRole('button', { name: 'Upload photo' }));
    expect(click).toHaveBeenCalled();
  });
});

describe('the demo profile', () => {
  beforeEach(() => {
    auth.user = { id: 'demo-user', name: 'Aarav Mehta', fullName: 'Aarav Mehta', username: '', bio: '', skills: [], isDemo: true };
  });

  it('shows the sample projects and skills and never calls the API', async () => {
    renderPage();
    expect(await screen.findByText('Orbit dashboard')).toBeTruthy();
    expect(screen.getAllByText('UI thinking').length).toBeGreaterThan(0);
    expect(screen.getByText('@aarav.mehta · Builder')).toBeTruthy(); // no username: made from the name
    expect(mocks.profileApi.snapshot).not.toHaveBeenCalled();
    expect(mocks.projectApi.list).not.toHaveBeenCalled();
    expect(screen.queryByText('See how others view your profile')).toBeNull();
  });

  it('saving, a photo and removing it change the demo user in memory only', async () => {
    const createObjectURL = vi.fn(() => 'blob:preview');
    globalThis.URL.createObjectURL = createObjectURL;
    renderPage();
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Profile updated successfully.');
    expect(mocks.profileApi.update).not.toHaveBeenCalled();

    await openEditor();
    choose(new File(['jpg'], 'me.jpg', { type: 'image/jpeg' }));
    await waitFor(() => expect(auth.updateUser).toHaveBeenLastCalledWith(expect.objectContaining({ avatarUrl: 'blob:preview' })));
    expect(mocks.profileApi.uploadAvatar).not.toHaveBeenCalled();
  });

  it('removing the demo photo needs no API either', async () => {
    auth.user = { ...auth.user, avatarUrl: 'blob:preview' };
    renderPage();
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(auth.updateUser).toHaveBeenLastCalledWith(expect.objectContaining({ avatarUrl: '' })));
    expect(mocks.profileApi.removeAvatar).not.toHaveBeenCalled();
  });
});

describe('projects, numbers and navigation', () => {
  it('lists my projects and opens one; reloads when projects change', async () => {
    mocks.projectApi.list.mockResolvedValue({ projects: [{ _id: 'p1', name: 'Pulse', members: [], status: 'In progress', progress: 40 }] });
    renderPage();
    const project = await screen.findByRole('button', { name: /Pulse/ });
    expect(project.textContent).toContain('40%');
    expect(await screen.findByText('Follower')).toBeTruthy(); // one follower: singular
    act(() => {
      window.dispatchEvent(new Event('devorbit:projects-updated'));
    });
    await waitFor(() => expect(mocks.projectApi.list).toHaveBeenCalledTimes(2));
    expect(mocks.profileApi.snapshot).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: /Pulse/ }));
    expect(where()).toBe('/project/p1');
  });

  it('when projects or numbers cannot be loaded, the page still works', async () => {
    mocks.projectApi.list.mockRejectedValue(new Error('down'));
    mocks.profileApi.snapshot.mockRejectedValue(new Error('down'));
    renderPage();
    expect(await screen.findByText(/No projects yet/)).toBeTruthy();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0); // numbers shown as a dash
  });

  it.each([
    ['Settings', '/settings#settings-privacy'],
    ['See how others view your profile', '/people/mira'],
    ['Explore more', '/discover'],
    ['Discover projects', '/discover'],
  ])('"%s" opens %s', async (name, path) => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(name) }));
    expect(where()).toBe(path);
  });
});

// ================================================================ final coverage pass (run 5 -> 100 %)

describe('thin accounts, no account, and answers after leaving the page', () => {
  it('a real user with no bio, headline, skills or full name: the hints, and the plain name', async () => {
    auth.user = { id: 'u2', name: 'Kabir Rao', username: 'kabir', isDemo: false };
    mocks.profileApi.snapshot.mockResolvedValue({}); // no snapshot in the answer
    mocks.projectApi.list.mockResolvedValue({}); // no projects list in the answer
    renderPage();
    expect(await screen.findByText(/No projects yet/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Kabir Rao' })).toBeTruthy();
    expect(screen.getByText('Add a short bio to introduce yourself to the DevOrbit community.')).toBeTruthy();
    expect(screen.getByText('No skills added yet.')).toBeTruthy();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });

  it('with nobody signed in the page shows the placeholder name and asks the API nothing', async () => {
    auth.user = null;
    renderPage();
    expect(screen.getByRole('heading', { name: 'Aarav Mehta' })).toBeTruthy();
    expect(screen.getByText('@aarav.mehta · Builder')).toBeTruthy();
    await act(async () => {});
    expect(mocks.projectApi.list).not.toHaveBeenCalled();
    expect(mocks.profileApi.snapshot).not.toHaveBeenCalled();
  });

  it('numbers and projects that arrive (or fail) after the page closed are dropped', async () => {
    const later = () => {
      let resolve;
      let reject;
      const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };
    const snapshot = later();
    const projects = later();
    mocks.profileApi.snapshot.mockReturnValueOnce(snapshot.promise);
    mocks.projectApi.list.mockReturnValueOnce(projects.promise);
    const first = renderPage();
    first.unmount();
    await act(async () => {
      snapshot.resolve({ snapshot: { projects: 3 } });
      projects.resolve({ projects: [{ _id: 'p1', name: 'Late' }] });
    });

    const failingSnapshot = later();
    const failingProjects = later();
    mocks.profileApi.snapshot.mockReturnValueOnce(failingSnapshot.promise);
    mocks.projectApi.list.mockReturnValueOnce(failingProjects.promise);
    const second = renderPage();
    second.unmount();
    await act(async () => {
      failingSnapshot.reject(new Error('late'));
      failingProjects.reject(new Error('late'));
    });
    expect(screen.queryByText('Late')).toBeNull();
  });
});
