/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const loadReports = vi.hoisted(() => vi.fn(() => Promise.resolve({})));
vi.mock('../../lib/mudavym/routeChunks', () => ({
  loadReports,
  ROUTE_LOADERS: { '/reports': loadReports },
}));

// The rail's Communications room says how many people wait on the house (DD-r108-44,
// mail-fix); only the count's read is mocked, here and in every test below.
const waiting = vi.hoisted(() => ({ n: 0 }));
vi.mock('../../pages/communications/next/useMailWaiting', () => ({
  SIDEBAR_WAITING_ON: 'the house',
  useMailWaiting: () => waiting.n,
}));

import { HouseRail, RoomsList, __resetIntent } from './HouseRail';

function rail() {
  render(
    <MemoryRouter>
      <HouseRail role="owner" flags={{ connections: true }} tucked={false} onToggle={() => {}} mod="Ctrl" />
    </MemoryRouter>,
  );
}
const setSaveData = (v: boolean | undefined) =>
  Object.defineProperty(navigator, 'connection', { value: v === undefined ? undefined : { saveData: v }, configurable: true });

beforeEach(() => {
  loadReports.mockClear();
  __resetIntent();
  setSaveData(undefined);
});
afterEach(cleanup);

describe('the rail fetches /reports on intent', () => {
  it('does not fetch on mount', () => {
    rail();
    expect(loadReports).not.toHaveBeenCalled();
  });

  it('pointerenter then focus call the loader once', () => {
    rail();
    const link = screen.getByRole('link', { name: 'Reports' });
    fireEvent.pointerEnter(link);
    fireEvent.focus(link);
    fireEvent.touchStart(link);
    expect(loadReports).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['pointerenter', fireEvent.pointerEnter],
    ['focus', fireEvent.focus],
    ['touchstart', fireEvent.touchStart],
  ])('%s alone is enough', (_n, fire) => {
    rail();
    fire(screen.getByRole('link', { name: 'Reports' }));
    expect(loadReports).toHaveBeenCalledTimes(1);
  });

  it('a room with no loader asks for nothing', () => {
    rail();
    fireEvent.pointerEnter(screen.getByRole('link', { name: 'Settings' }));
    expect(loadReports).not.toHaveBeenCalled();
  });

  it('never when the person asked to save data', () => {
    setSaveData(true);
    rail();
    const link = screen.getByRole('link', { name: 'Reports' });
    fireEvent.pointerEnter(link);
    fireEvent.focus(link);
    fireEvent.touchStart(link);
    expect(loadReports).not.toHaveBeenCalled();
  });
});

const FLAGS = {} as never;
const draw = () =>
  render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <RoomsList role="owner" flags={FLAGS} />
    </MemoryRouter>,
  );

describe('the rail count on Communications', () => {
  beforeEach(() => {
    waiting.n = 0;
  });

  it('draws the count and names it for a screen reader', () => {
    waiting.n = 6;
    draw();
    expect(screen.getByRole('link', { name: 'Communications, 6 waiting on the house' })).toBeInTheDocument();
    expect(screen.getByTestId('rail-waiting')).toHaveTextContent('6');
  });

  it('draws no number and keeps the plain name at zero, with the slot still reserved', () => {
    draw();
    expect(screen.getByRole('link', { name: 'Communications' })).toBeInTheDocument();
    expect(screen.getByTestId('rail-waiting')).toHaveTextContent('');
    expect(screen.getByTestId('rail-waiting').className).toContain('mdv-rail__count');
  });
});

describe('the phone Rooms sheet', () => {
  it('carries the same count, because it draws the same list', () => {
    waiting.n = 2;
    render(
      <MemoryRouter initialEntries={['/communications']}>
        <RoomsList role="manager" flags={FLAGS} onNavigate={() => {}} />
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'Communications, 2 waiting on the house' });
    expect(link.getAttribute('aria-current')).toBe('page');
  });
});
