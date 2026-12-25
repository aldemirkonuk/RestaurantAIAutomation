import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ loading: false, isAuthenticated: false }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => auth }));
import { PublicNotFound, SignedOutNotFound } from './PublicNotFound';

describe('PublicNotFound', () => {
  it('says the page is not here, names the address, and offers the two ways on', () => {
    render(
      <MemoryRouter initialEntries={['/stok?from=mail']}>
        <PublicNotFound />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('This page is not here');
    expect(screen.getByText('/stok?from=mail')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to the front page' }).getAttribute('href')).toBe('/');
    // Signing in brings them back to what they asked for, in case it is a page of the house.
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login?redirect=%2Fstok%3Ffrom%3Dmail');
  });
});

describe('SignedOutNotFound', () => {
  const at = (loading: boolean, isAuthenticated: boolean) => {
    Object.assign(auth, { loading, isAuthenticated });
    const { container } = render(
      <MemoryRouter initialEntries={['/nowhere']}>
        <SignedOutNotFound>the house answers</SignedOutNotFound>
      </MemoryRouter>,
    );
    return container.textContent;
  };
  it('answers only a visitor known to be signed out', () => {
    expect(at(false, false)).toContain('This page is not here');
    expect(at(true, false)).toBe('the house answers');
    expect(at(false, true)).toBe('the house answers');
  });
});
