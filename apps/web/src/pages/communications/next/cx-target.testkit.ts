import { readFileSync } from 'node:fs';
import { expect } from 'vitest';

const CSS = readFileSync('src/pages/communications/next/communications.css', 'utf8');

/** The pressed thing wears a class the stylesheet keeps at 44 px on a phone or under a finger. */
export function expectPhoneTarget(el: HTMLElement) {
  const worn = ['cx-btn', 'cx-link', 'cx-chip'].filter((c) => el.classList.contains(c));
  expect(worn, el.className).not.toHaveLength(0);
  const touch = CSS.slice(CSS.indexOf('@media (max-width: 767px), (pointer: coarse)'));
  expect(touch).toMatch(/\.cx-btn, \.cx-link, \.cx-chip, \.cx-field \{ min-height: 44px; \}/);
}
