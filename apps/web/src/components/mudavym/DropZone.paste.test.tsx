/**
 * r115 menu-r115-g4: paste a screenshot or a copied page into the read box. Opt-in by
 * `pasteTarget`; a text field and a text-only clipboard are left alone; images and PDFs only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DropZone } from './DropZone';

function pointer(kind: 'fine' | 'coarse') {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes(`pointer: ${kind}`),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}
const file = (name: string, type: string) => new File(['x'], name, { type });
const data = (...files: File[]) => ({
  items: files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f })),
  files,
});
const textOnly = { items: [{ kind: 'string', type: 'text/plain', getAsFile: () => null }], files: [] };

function mount(over: Partial<React.ComponentProps<typeof DropZone>> = {}) {
  const onFiles = vi.fn();
  const utils = render(
    <>
      <input aria-label="elsewhere" />
      <DropZone files={[]} onFiles={onFiles} accept="image/*,application/pdf" multiple inputLabel="Menu to read" pasteTarget="document" {...over} />
    </>,
  );
  return { onFiles, ...utils };
}

beforeEach(() => pointer('fine'));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('pasting into the drop zone', () => {
  it('holds a pasted image as the next page, named, and says so', () => {
    const { onFiles } = mount();
    fireEvent.paste(document.body, { clipboardData: data(file('image.png', 'image/png')) });
    expect(onFiles).toHaveBeenCalledTimes(1);
    const [files, mode] = onFiles.mock.calls[0];
    expect(mode).toBe('add');
    expect(files.map((f: File) => f.name)).toEqual(['Pasted page 1.png']);
    expect(files[0].type).toBe('image/png');
  });

  it('numbers after the pages already held, and says how many it took', () => {
    const { onFiles } = mount({ files: [file('a.jpg', 'image/jpeg')] });
    fireEvent.paste(document.body, { clipboardData: data(file('x', 'image/png'), file('y', 'image/jpeg')) });
    expect(onFiles.mock.calls[0][0].map((f: File) => f.name)).toEqual(['Pasted page 2.png', 'Pasted page 3.jpg']);
    expect(screen.getByTestId('drop-pasted').textContent).toBe('Pasted 2 pages.');
    expect(screen.getByTestId('drop-pasted').getAttribute('role')).toBe('status');
  });

  it('says "Pasted 1 page."', () => {
    mount({ files: [file('a.jpg', 'image/jpeg')] });
    fireEvent.paste(document.body, { clipboardData: data(file('image.png', 'image/png')) });
    expect(screen.getByTestId('drop-pasted').textContent).toBe('Pasted 1 page.');
  });

  it('takes a pdf and not a docx', () => {
    const { onFiles } = mount();
    fireEvent.paste(document.body, {
      clipboardData: data(file('m.pdf', 'application/pdf'), file('m.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
    });
    expect(onFiles.mock.calls[0][0].map((f: File) => f.name)).toEqual(['Pasted page 1.pdf']);
    onFiles.mockClear();
    fireEvent.paste(document.body, { clipboardData: data(file('m.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')) });
    expect(onFiles).not.toHaveBeenCalled();
  });

  it('falls back to clipboardData.files', () => {
    const { onFiles } = mount();
    fireEvent.paste(document.body, { clipboardData: { items: [], files: [file('s.png', 'image/png')] } });
    expect(onFiles.mock.calls[0][0].map((f: File) => f.name)).toEqual(['Pasted page 1.png']);
  });

  it('leaves a paste into a text field alone', () => {
    const { onFiles } = mount();
    fireEvent.paste(screen.getByLabelText('elsewhere'), { clipboardData: data(file('image.png', 'image/png')) });
    expect(onFiles).not.toHaveBeenCalled();
  });

  it('leaves a contenteditable alone', () => {
    const { onFiles } = mount();
    const div = document.createElement('div');
    div.contentEditable = 'true';
    Object.defineProperty(div, 'isContentEditable', { value: true });
    document.body.appendChild(div);
    fireEvent.paste(div, { clipboardData: data(file('image.png', 'image/png')) });
    expect(onFiles).not.toHaveBeenCalled();
  });

  it('leaves a text-only clipboard alone and does not stop the paste', () => {
    const { onFiles } = mount();
    const ev = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData?: unknown };
    ev.clipboardData = textOnly;
    document.body.dispatchEvent(ev);
    expect(onFiles).not.toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(false);
  });

  it('takes nothing while reading or disabled', () => {
    const a = mount({ files: [file('a.jpg', 'image/jpeg')], reading: true });
    fireEvent.paste(document.body, { clipboardData: data(file('i.png', 'image/png')) });
    expect(a.onFiles).not.toHaveBeenCalled();
    cleanup();
    const b = mount({ disabled: true });
    fireEvent.paste(document.body, { clipboardData: data(file('i.png', 'image/png')) });
    expect(b.onFiles).not.toHaveBeenCalled();
  });

  it('adds no listener without the prop', () => {
    const { onFiles } = mount({ pasteTarget: undefined });
    fireEvent.paste(document.body, { clipboardData: data(file('image.png', 'image/png')) });
    expect(onFiles).not.toHaveBeenCalled();
    expect(screen.queryByTestId('drop-pasted')).toBeNull();
    expect(screen.queryByText(/paste a screenshot/)).toBeNull();
  });

  it('stops listening when it unmounts', () => {
    const { onFiles, unmount } = mount();
    unmount();
    fireEvent.paste(document.body, { clipboardData: data(file('image.png', 'image/png')) });
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("with 'zone' takes a paste inside the box and not one outside it", () => {
    const { onFiles } = mount({ pasteTarget: 'zone' });
    fireEvent.paste(document.body, { clipboardData: data(file('image.png', 'image/png')) });
    expect(onFiles).not.toHaveBeenCalled();
    fireEvent.paste(screen.getByRole('group', { name: 'Menu file' }), { clipboardData: data(file('image.png', 'image/png')) });
    expect(onFiles).toHaveBeenCalledTimes(1);
  });

  it('adds "or paste a screenshot" to the idle prompt on a fine pointer only', () => {
    mount();
    expect(screen.getByText('or choose a file, or paste a screenshot')).toBeTruthy();
    cleanup();
    pointer('coarse');
    mount();
    expect(screen.getByText('or choose a file')).toBeTruthy();
    expect(screen.queryByText(/paste a screenshot/)).toBeNull();
  });
});
