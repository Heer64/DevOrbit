// [Sprint 7 · Auth: GitHub ID] GitHub ID + repository link next to the project name.
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import ProjectGithubLinks, { safeGithubHref } from './ProjectGithubLinks';
import { NOTIFICATION_KINDS } from './NotificationBell';

const github = (extra = {}) => ({
  login: 'heer64',
  profileUrl: 'https://github.com/heer64',
  source: 'connection',
  repository: { name: 'devorbit', fullName: 'heer64/devorbit', private: false, url: 'https://github.com/heer64/devorbit' },
  ...extra,
});

describe('ProjectGithubLinks', () => {
  it('shows the GitHub ID linking to the GitHub profile and the repository linking to GitHub', () => {
    render(<ProjectGithubLinks github={github()} />);
    const id = screen.getByRole('link', { name: /@heer64/ });
    expect(id.getAttribute('href')).toBe('https://github.com/heer64');
    expect(id.getAttribute('target')).toBe('_blank');
    expect(id.getAttribute('rel')).toContain('noopener');
    const repo = screen.getByRole('link', { name: /heer64\/devorbit/ });
    expect(repo.getAttribute('href')).toBe('https://github.com/heer64/devorbit');
    expect(screen.queryByText(/Private on GitHub/)).toBeNull();
  });

  it('a repository private on GitHub shows its name and a "Private on GitHub" label, without a link', () => {
    render(
      <ProjectGithubLinks github={github({ repository: { name: 'devorbit', fullName: 'heer64/devorbit', private: true, url: null } })} />
    );
    expect(screen.getByText('heer64/devorbit')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /heer64\/devorbit/ })).toBeNull();
    expect(screen.getByText(/Private on GitHub/)).toBeTruthy();
  });

  it('only a GitHub ID (no repository connected yet)', () => {
    render(<ProjectGithubLinks github={github({ repository: null })} />);
    expect(screen.getByRole('link', { name: /@heer64/ })).toBeTruthy();
    expect(screen.queryByText('Repository')).toBeNull();
  });

  it('renders nothing when there is nothing to show (no broken link)', () => {
    const { container, rerender } = render(<ProjectGithubLinks github={null} />);
    expect(container.innerHTML).toBe('');
    rerender(<ProjectGithubLinks github={{ login: null, repository: null }} />);
    expect(container.innerHTML).toBe('');
  });

  it('never links anywhere but https://github.com', () => {
    render(
      <ProjectGithubLinks
        github={github({
          profileUrl: 'javascript:alert(1)',
          repository: { fullName: 'a/b', private: false, url: 'https://evil.example/a/b' },
        })}
      />
    );
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.getByText('@heer64')).toBeTruthy();
    expect(safeGithubHref('https://github.com/a/b')).toBe('https://github.com/a/b');
    expect(safeGithubHref('http://github.com/a')).toBe('');
    expect(safeGithubHref(undefined)).toBe('');
  });
});

describe('[Sprint 7 · Auth: Queries] notification labels', () => {
  it('has labels for the two query notifications', () => {
    expect(NOTIFICATION_KINDS.query.label).toBe('Project query');
    expect(NOTIFICATION_KINDS.query_reply.label).toBe('Query answered');
  });
});
