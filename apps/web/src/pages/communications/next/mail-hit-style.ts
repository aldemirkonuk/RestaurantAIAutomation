import type { CSSProperties } from 'react';
import { markedParts } from './mail-format';

/** The look of a text-link act in Mail, for the parts that sit beside MailTab. */
export const LINK_BUTTON_STYLE: CSSProperties = {
  background: 'none',
  border: 0,
  padding: 0,
  cursor: 'pointer',
  fontSize: 12,
  fontWeight: 600,
  color: 'var(--seal-deep, #14515C)',
};

/** Whether a letter's words hold the search term, by the folding the marks use. */
export function holdsWords(text: string, term: string): boolean {
  return term !== '' && markedParts(text, term).some((p) => p.hit);
}
