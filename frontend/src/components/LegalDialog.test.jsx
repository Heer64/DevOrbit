// [Final fixes] Terms / Privacy: the links under the sign-in and sign-up forms open a short dialog
// (before, they pointed to #terms / #privacy and went nowhere).
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const theme = vi.hoisted(() => ({ dark: true, toggle: vi.fn() }));
vi.mock('../context/ThemeContext', () => ({ useTheme: () => theme }));

import LegalDialog, { LEGAL_PAGES } from './LegalDialog';
import AuthLayout from './AuthLayout';

describe('LegalDialog', () => {
  it('renders nothing for no page or an unknown page', () => {
    const { container, rerender } = render(<LegalDialog page={null} onClose={vi.fn()} />);
    expect(container.innerHTML).toBe('');
    rerender(<LegalDialog page="cookies" onClose={vi.fn()} />);
    expect(container.innerHTML).toBe('');
  });

  it('shows every section of the Terms and of the Privacy policy', () => {
    for (const page of ['terms', 'privacy']) {
      const { unmount } = render(<LegalDialog page={page} onClose={vi.fn()} />);
      expect(screen.getByRole('dialog', { name: LEGAL_PAGES[page].title })).toBeTruthy();
      for (const [heading] of LEGAL_PAGES[page].sections) expect(screen.getByRole('heading', { name: heading })).toBeTruthy();
      unmount();
    }
  });

  it('closes with "Got it", the X, the backdrop and Escape; other keys and clicks inside do nothing', () => {
    const onClose = vi.fn();
    render(<LegalDialog page="terms" onClose={onClose} />);
    fireEvent.click(screen.getByRole('dialog'));
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Got it'));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(document.querySelector('.modal-back'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(4);
  });

  it('works without an onClose handler', () => {
    render(<LegalDialog page="privacy" />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('AuthLayout: Terms and Privacy Policy links', () => {
  it('open the matching dialog and close it again', () => {
    render(
      <MemoryRouter>
        <AuthLayout mode="login"><p>form</p></AuthLayout>
      </MemoryRouter>
    );
    expect(document.querySelector('a[href="#terms"], a[href="#privacy"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Terms' }));
    expect(screen.getByRole('dialog', { name: 'Terms of use' })).toBeTruthy();
    fireEvent.click(screen.getByText('Got it'));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Privacy Policy' }));
    expect(screen.getByRole('dialog', { name: 'Privacy policy' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
