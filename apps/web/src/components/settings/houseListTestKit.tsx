import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render } from '@testing-library/react';

/** Rows start closed, and a closed row is hidden from `getByRole`: open every one. Call again once late data has landed. */
export function openRows() {
  document
    .querySelectorAll<HTMLElement>('.hl-fold > .hl-row[aria-expanded="false"]')
    .forEach((b) => act(() => { fireEvent.click(b); }));
}

/** Render with a router (rows read the address) and every row open. */
export function renderRows(ui: ReactElement) {
  const view = render(ui, { wrapper: MemoryRouter });
  openRows();
  return view;
}
