// [Testing · Sprint 1 · white box] My profile (US-05), "Projects I'm building": a project card without a tech
// list. The real adapter toProfileProject() always fills `tech`, so it is replaced here by one that does not,
// which isolates the page's own `(p.tech || [])` fallback. Written from the run-5 coverage report.
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const auth = vi.hoisted(() => ({
  user: { id: 'u1', name: 'Mira Patel', fullName: 'Mira Patel', username: '', bio: 'Hi', skills: ['React'], isDemo: false },
  updateUser: () => {},
}));
const mocks = vi.hoisted(() => ({
  profileApi: { snapshot: () => Promise.resolve({ snapshot: null }) },
  projectApi: { list: () => Promise.resolve({ projects: [{ _id: 'p1', name: 'Bare project' }] }) },
  toProfileProject: (project) => ({
    name: project.name,
    role: 'Member',
    color: 'violet',
    status: 'In progress',
    progress: 0,
    id: project._id,
  }),
}));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../components/MyPortfolioPanel', () => ({ default: () => null }));
vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal()), ...mocks }));

import ProfilePage from './ProfilePage';

describe('ProfilePage project card without tech tags', () => {
  it('shows the card with an empty tag row', async () => {
    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>
    );
    const card = await screen.findByRole('button', { name: /Bare project/ });
    expect(card.querySelector('.tags').children).toHaveLength(0);
  });
});
