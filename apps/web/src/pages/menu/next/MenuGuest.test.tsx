/**
 * r111 menu-g1: the guest's menu at /m/:token, and the owner's Guest link fold on /menu.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { formatMoney } from '@/lib/currency';
import MenuGuest, { NOT_AVAILABLE, guestHeading } from './MenuGuest';
import { MenuGuestLink } from './MenuGuestLink';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('../../../services/api/client', () => ({ default: api }));

const TOKEN = 'A'.repeat(42) + '1';
const ready = {
  state: 'ready',
  house: { name: 'Meyhane A' },
  currency: 'TRY',
  sections: [
    { heading: 'Çorbalar', lines: [{ name: 'Mercimek çorbası', nameAlt: 'Lentil soup', description: 'Lentil soup', marks: ['V'], prices: [{ label: null, amount: 180 }] }] },
    { heading: 'Kırmızı', lines: [{ name: 'Barolo', description: null, marks: [], prices: [{ label: 'Glass', amount: 18 }, { label: 'Bottle', amount: 90 }] }] },
  ],
};

function openGuest(status: number, body: unknown = null) {
  const fetchMock = vi.fn(async () => ({ status, ok: status >= 200 && status < 300, json: async () => body }));
  vi.stubGlobal('fetch', fetchMock);
  render(
    <MemoryRouter initialEntries={[`/m/${TOKEN}`]}>
      <Routes>
        <Route path="/m/:token" element={<MenuGuest />} />
      </Routes>
    </MemoryRouter>,
  );
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the guest menu at /m/:token', () => {
  it('reads the public route with no cookie and prints the house, its sections and prices in its money', async () => {
    const fetchMock = openGuest(200, ready);
    await screen.findByTestId('menu-print-foot');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(new RegExp(`/api/v1/public/menus/${TOKEN}$`));
    expect(init.credentials).toBe('omit');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Meyhane A');
    expect(screen.getAllByTestId('menu-print-price').map((p) => p.textContent)).toEqual([
      formatMoney(180, 'TRY'),
      `Glass ${formatMoney(18, 'TRY')} · Bottle ${formatMoney(90, 'TRY')}`,
    ]);
    expect(screen.getAllByTestId('menu-print-line')[0]).toHaveTextContent('Mercimek çorbası · Lentil soup V');
    expect(screen.getAllByTestId('menu-print-alt')).toHaveLength(1);
  });

  it('r113 menu-g2b: prints a line\'s options under it in the house money; labels only while updating or sold out', async () => {
    const options = [
      { label: 'add chicken', delta_minor: 400, price_kind: 'add' },
      { label: 'choice of fries or salad', delta_minor: null, price_kind: null },
    ];
    const lines = [
      { name: 'Burger', description: null, marks: [], prices: [{ label: null, amount: 300 }], options },
      { name: 'Köfte', description: null, marks: [], soldOut: true, options },
      { name: 'Pilav', description: null, marks: [], prices: [{ label: null, amount: 120 }] },
    ];
    openGuest(200, { ...ready, sections: [{ heading: 'Ana yemek', lines }] });
    await screen.findByTestId('menu-print-foot');
    const said = screen.getAllByTestId('menu-print-options').map((p) => p.textContent);
    expect(said).toEqual([
      `Options: add chicken +${formatMoney(4, 'TRY')}, choice of fries or salad`,
      'Options: add chicken, choice of fries or salad',
    ]);
    cleanup();
    vi.unstubAllGlobals();
    openGuest(200, { ...ready, state: 'updating', sections: [{ heading: 'Ana yemek', lines }] });
    await screen.findByTestId('menu-guest-updating');
    expect(screen.getAllByTestId('menu-print-options')[0].textContent).toBe('Options: add chicken, choice of fries or salad');
    expect(screen.getByTestId('menu-guest')).not.toHaveTextContent(formatMoney(4, 'TRY'));
  });

  it('r114: a line that prints no price shows its options without a delta (ADR 0403 item 5)', async () => {
    const options = [{ label: 'extra glass', delta_minor: 900, price_kind: 'add' }];
    const lines = [
      { name: 'Chianti', description: null, marks: [], prices: [], options },
      { name: 'Barolo', description: null, marks: [], options },
    ];
    openGuest(200, { ...ready, sections: [{ heading: 'Red', lines }] });
    await screen.findByTestId('menu-print-foot');
    expect(screen.getAllByTestId('menu-print-options').map((p) => p.textContent)).toEqual(['Options: extra glass', 'Options: extra glass']);
    expect(screen.getByTestId('menu-guest')).not.toHaveTextContent(formatMoney(9, 'TRY'));
  });

  it('while the menu updates, says so and prints no price', async () => {
    openGuest(200, { ...ready, state: 'updating', sections: [{ heading: 'Çorbalar', lines: [{ name: 'Mercimek çorbası', description: null, marks: [], prices: [{ label: null, amount: 180 }] }] }] });
    await screen.findByTestId('menu-guest-updating');
    expect(screen.queryAllByTestId('menu-print-price')).toHaveLength(0);
    expect(screen.getByTestId('menu-guest')).not.toHaveTextContent(formatMoney(180, 'TRY'));
  });

  it('r112 menu-g1: a line sold out today stays on the menu and says "Sold out today" where its prices go', async () => {
    openGuest(200, {
      ...ready,
      sections: [
        {
          heading: 'Ana yemek',
          lines: [
            // A stray price beside soldOut is never printed: the mark wins.
            { name: 'Lamb shank', description: null, marks: [], soldOut: true, prices: [{ label: null, amount: 640 }] },
            { name: 'Pilav', description: null, marks: [], prices: [{ label: null, amount: 120 }] },
          ],
        },
      ],
    });
    await screen.findByTestId('menu-print-foot');
    const [lamb, pilav] = screen.getAllByTestId('menu-print-line');
    expect(lamb).toHaveTextContent('Lamb shank');
    expect(lamb).toHaveTextContent('Sold out today');
    expect(lamb.textContent).not.toContain(formatMoney(640, 'TRY'));
    expect(screen.getAllByTestId('menu-print-sold-out')).toHaveLength(1);
    expect(pilav.textContent).toContain(formatMoney(120, 'TRY'));
    expect(pilav).not.toHaveTextContent('Sold out');
  });

  describe('the section bar (r113 menu-r113-g4)', () => {
    const three = {
      ...ready,
      sections: ['Çorbalar', 'Kırmızı', 'Tatlılar'].map((heading) => ({
        heading,
        lines: [{ name: `${heading} line`, description: null, marks: [], prices: [{ label: null, amount: 10 }] }],
      })),
    };
    let io: { cb: (e: Array<{ target: Element; isIntersecting: boolean }>) => void; opts: IntersectionObserverInit | undefined };
    let scrolled: Array<{ id: string; arg: ScrollIntoViewOptions }>;
    function stubs(reduced: boolean) {
      scrolled = [];
      Element.prototype.scrollIntoView = function (this: Element, arg?: boolean | ScrollIntoViewOptions) {
        scrolled.push({ id: this.id, arg: arg as ScrollIntoViewOptions });
      };
      vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduced && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} }));
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(cb: typeof io.cb, opts?: IntersectionObserverInit) {
            io = { cb, opts };
          }
          observe() {}
          disconnect() {}
        },
      );
    }

    it('shows nothing under three sections and a chip per section from three', async () => {
      stubs(false);
      openGuest(200, ready);
      await screen.findByTestId('menu-print-foot');
      expect(screen.queryByTestId('menu-guest-bar')).toBeNull();
      cleanup();
      openGuest(200, three);
      await screen.findByTestId('menu-guest-bar');
      expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Çorbalar', 'Kırmızı', 'Tatlılar']);
      expect(document.querySelectorAll('.mdv-menu-print__section[id]')).toHaveLength(3);
    });

    it('a tap scrolls to its section, smooth normally and at once under reduced motion', async () => {
      stubs(false);
      openGuest(200, three);
      fireEvent.click(await screen.findByRole('button', { name: 'Kırmızı' }));
      expect(scrolled).toEqual([{ id: 'mdv-gsec-1', arg: { behavior: 'smooth', block: 'start' } }]);
      cleanup();
      stubs(true);
      openGuest(200, three);
      fireEvent.click(await screen.findByRole('button', { name: 'Tatlılar' }));
      expect(scrolled).toEqual([{ id: 'mdv-gsec-2', arg: { behavior: 'auto', block: 'start' } }]);
    });

    it('the section crossing the middle marks its chip aria-current, and the observer watches the middle line', async () => {
      stubs(false);
      openGuest(200, three);
      await screen.findByTestId('menu-guest-bar');
      expect(io.opts?.rootMargin).toBe('-50% 0px -50% 0px');
      const chips = screen.getAllByRole('button');
      expect(chips[0]).toHaveAttribute('aria-current', 'true');
      act(() => {
        window.dispatchEvent(new Event('scroll'));
      });
      act(() => io.cb([{ target: document.getElementById('mdv-gsec-2')!, isIntersecting: true }]));
      expect(chips[2]).toHaveAttribute('aria-current', 'true');
      expect(chips[0]).not.toHaveAttribute('aria-current');
      expect(screen.getByTestId('menu-guest-bar-line').style.transform).toMatch(/^translateX\(.*\) scaleX\(.*\)$/);
    });

    // r114 menu-7 (a): the observer's first report names the section on the middle line of a page that fits the screen.
    it('keeps the first chip active until the page is scrolled, whatever the observer first says', async () => {
      stubs(false);
      openGuest(200, three);
      await screen.findByTestId('menu-guest-bar');
      const chips = screen.getAllByRole('button');
      act(() => io.cb([{ target: document.getElementById('mdv-gsec-1')!, isIntersecting: true }]));
      expect(chips[0]).toHaveAttribute('aria-current', 'true');
      expect(chips[1]).not.toHaveAttribute('aria-current');
    });

    // r114 menu-7 (b): a smooth scroll crosses every section, and a short last section never reaches the middle.
    it('a tap holds its chip while the scroll goes on, and lets go once the page has been still', async () => {
      stubs(false);
      openGuest(200, three);
      const tatlilar = await screen.findByRole('button', { name: 'Tatlılar' });
      vi.useFakeTimers();
      try {
        fireEvent.click(tatlilar);
        const chips = screen.getAllByRole('button');
        expect(chips[2]).toHaveAttribute('aria-current', 'true');
        // The scroll passes Kırmızı and, at the end, lands with another section on the middle line.
        for (const id of ['mdv-gsec-1', 'mdv-gsec-0']) {
          act(() => {
            window.dispatchEvent(new Event('scroll'));
            io.cb([{ target: document.getElementById(id)!, isIntersecting: true }]);
            vi.advanceTimersByTime(100);
          });
          expect(chips[2]).toHaveAttribute('aria-current', 'true');
        }
        act(() => {
          vi.advanceTimersByTime(200);
        });
        act(() => io.cb([{ target: document.getElementById('mdv-gsec-1')!, isIntersecting: true }]));
        expect(chips[1]).toHaveAttribute('aria-current', 'true');
      } finally {
        vi.useRealTimers();
      }
    });

    // r114 menu-7 (c): chips cut off at an edge fade there; nothing fades when they all fit.
    it('marks the edge that has more chips, from where the bar is scrolled', async () => {
      stubs(false);
      const dims = { scrollWidth: 600, clientWidth: 375 };
      const sw = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
      const cw = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
      Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => dims.scrollWidth });
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => dims.clientWidth });
      try {
        openGuest(200, three);
        const bar = await screen.findByTestId('menu-guest-bar');
        expect(bar).toHaveAttribute('data-fade-right', 'true');
        expect(bar).not.toHaveAttribute('data-fade-left');
        const scroller = screen.getByTestId('menu-guest-bar-scroll');
        act(() => {
          scroller.scrollLeft = 225;
          scroller.dispatchEvent(new Event('scroll'));
        });
        expect(bar).toHaveAttribute('data-fade-left', 'true');
        expect(bar).not.toHaveAttribute('data-fade-right');
        cleanup();
        dims.scrollWidth = 375;
        openGuest(200, three);
        const fits = await screen.findByTestId('menu-guest-bar');
        expect(fits).not.toHaveAttribute('data-fade-left');
        expect(fits).not.toHaveAttribute('data-fade-right');
      } finally {
        if (sw) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', sw);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollWidth;
        if (cw) Object.defineProperty(HTMLElement.prototype, 'clientWidth', cw);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
      }
    });

    // r114 menu-7 (c), walk finding 2: the guest page swaps DM Sans in after the first measure, so the
    // chips change width with no scroll or resize; the fade and the underline must be measured again.
    it('measures the fade and the underline again when the chips change width (a font swap)', async () => {
      stubs(false);
      const dims = { scrollWidth: 600, clientWidth: 375, chip: 80 };
      const watchers: Array<() => void> = [];
      class FakeResizeObserver {
        constructor(cb: () => void) {
          watchers.push(cb);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
      vi.stubGlobal('ResizeObserver', FakeResizeObserver);
      const sw = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
      const cw = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
      const ow = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
      Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => dims.scrollWidth });
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => dims.clientWidth });
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => dims.chip });
      try {
        openGuest(200, three);
        const bar = await screen.findByTestId('menu-guest-bar');
        const rule = screen.getByTestId('menu-guest-bar-line');
        expect(bar).toHaveAttribute('data-fade-right', 'true');
        expect(rule.style.transform).toContain('scaleX(80)');
        // Fonts arrive: every chip fits, and each is a little narrower.
        dims.scrollWidth = 371;
        dims.clientWidth = 371;
        dims.chip = 76;
        act(() => watchers.forEach((w) => w()));
        expect(bar).not.toHaveAttribute('data-fade-right');
        expect(rule.style.transform).toContain('scaleX(76)');
      } finally {
        vi.unstubAllGlobals();
        if (sw) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', sw);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollWidth;
        if (cw) Object.defineProperty(HTMLElement.prototype, 'clientWidth', cw);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
        if (ow) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', ow);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetWidth;
      }
    });
  });

  it('a link that opens no menu says the one sentence', async () => {
    openGuest(404);
    expect(await screen.findByTestId('menu-guest-gone')).toHaveTextContent(NOT_AVAILABLE);
  });
});

function mountFold(canManage: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MenuGuestLink canManage={canManage} />
    </QueryClientProvider>,
  );
}

describe('the Guest link fold on /menu', () => {
  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
    api.delete.mockReset();
  });

  it('staff see nothing and nothing is read', () => {
    const { container } = mountFold(false);
    expect(container).toBeEmptyDOMElement();
    expect(api.get).not.toHaveBeenCalled();
  });

  it('an owner opens it to a 160 px QR of the /m/ link, with the four controls at 44 px', async () => {
    api.get.mockResolvedValue({ data: { link: { token: TOKEN, createdAt: null, revokedAt: null } } });
    mountFold(true);
    const toggle = screen.getByRole('button', { name: 'Guest link' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    const qr = (await screen.findByTestId('menu-guest-qr')).querySelector('svg')!;
    expect(qr.getAttribute('width')).toBe('160');
    expect(screen.getByTestId('menu-guest-url')).toHaveTextContent(`${window.location.origin}/m/${TOKEN}`);
    for (const name of ['Copy link', 'Download QR (SVG)', 'New link', 'Turn off']) {
      expect(screen.getByRole('button', { name })).toHaveStyle({ minHeight: '44px' });
    }
    // The fold inks in on the ink token class; no height is animated.
    const body = document.getElementById('menu-guest-link-body')!;
    expect(body).toHaveClass('mdv-row');
    expect(body).toHaveAttribute('data-new', 'true');
    expect(body.style.height).toBe('');
  });

  it('Turn off asks first, then turns it off', async () => {
    api.get.mockResolvedValue({ data: { link: { token: TOKEN, createdAt: null, revokedAt: null } } });
    api.delete.mockResolvedValue({ data: { link: { token: TOKEN, createdAt: null, revokedAt: '2026-12-02T00:00:00Z' } } });
    mountFold(true);
    fireEvent.click(screen.getByRole('button', { name: 'Guest link' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
    expect(api.delete).not.toHaveBeenCalled();
    expect(screen.getByTestId('menu-guest-confirm')).toHaveTextContent('stops every QR printed so far');
    fireEvent.click(screen.getByRole('button', { name: 'Turn it off' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/menus/guest-link'));
    expect(await screen.findByText('The guest link is off: no QR opens the menu.')).toBeInTheDocument();
    expect(screen.queryByTestId('menu-guest-qr')).not.toBeInTheDocument();
  });
});

describe('the guest menu section heading (r112 menu-r112-8)', () => {
  it('says a lowercase heading as the owner does, and leaves a heading with a capital as typed', () => {
    expect(guestHeading('red')).toBe('Red wine');
    expect(guestHeading('soft drink')).toBe('Soft drinks');
    expect(guestHeading('small plates')).toBe('Small Plates');
    expect(guestHeading('çorbalar')).toBe('Çorbalar');
    expect(guestHeading('Çorbalar')).toBe('Çorbalar');
    expect(guestHeading('BBQ')).toBe('BBQ');
    expect(guestHeading(null)).toBeNull();
    // The "i" is raised in the house's alphabet, not the guest's browser locale (r112 review of #2763).
    expect(guestHeading('içecekler')).toBe('İçecekler');
    expect(guestHeading('icecekler', 'TRY')).toBe('İcecekler');
    expect(guestHeading('ice cream / iced tea', 'USD')).toBe('Ice Cream / Iced Tea');
    expect(guestHeading('küçük tabaklar', 'TRY')).toBe('Küçük Tabaklar');
    expect(guestHeading('  ')).toBe('  ');
  });

  it('the page prints it', async () => {
    openGuest(200, { ...ready, sections: [{ heading: 'red', lines: ready.sections[1].lines }] });
    expect(await screen.findByRole('heading', { name: 'Red wine' })).toBeInTheDocument();
  });
});
