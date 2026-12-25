import { fireEvent, screen, waitFor } from '@testing-library/react';

const OPENER = '.menu-line__sum, .menu-kept__open';

/** Test help: open every closed line, lock and kept menu, as a person's press would. */
export async function openLines(root: ParentNode = document): Promise<void> {
  await waitFor(() => {
    if (!root.querySelector(OPENER)) throw new Error('no line to open yet');
  });
  root.querySelectorAll(OPENER).forEach((b) => {
    if (b.getAttribute('aria-expanded') === 'false') fireEvent.click(b);
  });
}

/** A button inside a line, once its line is open. */
export async function lineButton(name: string | RegExp): Promise<HTMLElement> {
  await openLines();
  return screen.findByRole('button', { name });
}

/** What a line says once it is open, by test id. */
export async function onLine(testId: string): Promise<HTMLElement> {
  await openLines();
  return screen.findByTestId(testId);
}

/** Open the "Print and share" sheet. */
export async function openMore(): Promise<void> {
  fireEvent.click(await screen.findByTestId('menu-more'));
}
