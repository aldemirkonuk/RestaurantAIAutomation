/**
 * r111 onboarding g3: the landing's hero takes the restaurant's name. It rides
 * to sign-up in sessionStorage, never in the address, and a blank field is
 * exactly today's Start free.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate };
});

import { Landing, START } from './Landing';
import { readLandingHouseName } from '../../lib/landingHouseName';

const KEY = 'mudavym:landing-house-name';
const field = () => screen.getByLabelText("Your restaurant's name") as HTMLInputElement;
const mount = () => render(<MemoryRouter><Landing /></MemoryRouter>);

beforeEach(() => {
  navigate.mockClear();
  sessionStorage.clear();
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
});
afterEach(cleanup);

describe('Landing: the restaurant name field', () => {
  it('sits in the same group as Start free, with no word of motion of its own', () => {
    mount();
    const group = field().closest('.ld-cta');
    expect(group).not.toBeNull();
    expect(group?.querySelector('a.ld-btn')?.textContent).toContain('Start free');
    expect(field().className).toBe('ld-start-name');
  });

  it('Enter writes the name to sessionStorage and goes to the new-house form, name not in the address', () => {
    mount();
    fireEvent.change(field(), { target: { value: '  Meyhane Fethiye ' } });
    fireEvent.submit(field().closest('form') as HTMLFormElement);
    expect(readLandingHouseName()).toBe('Meyhane Fethiye');
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('/register?type=new');
    expect(navigate.mock.calls[0][0]).not.toContain('Meyhane');
    expect(START).toBe('/register?type=new');
  });

  it('Start free carries the typed name too', () => {
    mount();
    fireEvent.change(field(), { target: { value: 'Meyhane' } });
    const go = field().closest('.ld-cta')?.querySelector('a.ld-btn') as HTMLAnchorElement;
    fireEvent.click(go);
    expect(readLandingHouseName()).toBe('Meyhane');
    expect(go.getAttribute('href')).toBe('/register?type=new');
  });

  it('the bar, the closing and the dock Start free carry the typed name too', () => {
    mount();
    fireEvent.change(field(), { target: { value: 'Meyhane' } });
    const all = Array.from(document.querySelectorAll('a.ld-btn')).filter((a) => a.textContent?.includes('Start free'));
    expect(all.length).toBe(4);
    for (const a of all) {
      sessionStorage.clear();
      fireEvent.click(a);
      expect(readLandingHouseName()).toBe('Meyhane');
    }
  });

  it('a blank field stores nothing and clears an older name, like today\'s Start free', () => {
    sessionStorage.setItem(KEY, JSON.stringify({ name: 'Old house', at: Date.now() }));
    mount();
    fireEvent.change(field(), { target: { value: '   ' } });
    fireEvent.submit(field().closest('form') as HTMLFormElement);
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(navigate).toHaveBeenCalledWith('/register?type=new');
  });

  it('a name older than 30 minutes is not read', () => {
    sessionStorage.setItem(KEY, JSON.stringify({ name: 'Old house', at: Date.now() - 31 * 60 * 1000 }));
    expect(readLandingHouseName()).toBeNull();
  });
});
