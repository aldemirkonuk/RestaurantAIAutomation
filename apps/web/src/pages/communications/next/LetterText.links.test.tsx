import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LetterText } from './LetterText';

describe('LetterText links', () => {
  it('renders a safe, new-tab link and keeps the other words', () => {
    render(<LetterText text="Menu at https://a.com/m. Thanks" />);
    const a = screen.getByRole('link', { name: 'https://a.com/m' });
    expect(a).toHaveAttribute('href', 'https://a.com/m');
    expect(a).toHaveAttribute('target', '_blank');
    expect(a).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    expect(a).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(a.closest('p')?.textContent).toBe('Menu at https://a.com/m. Thanks');
  });

  it('shows the real host after a look-alike host', () => {
    render(<LetterText text="https://аpple.com/x" />);
    expect(screen.getByTestId('letter-link-host').textContent).toContain('xn--pple-43d.com');
  });

  it('links inside opened quoted history, not before', () => {
    const text = 'Thanks!\n\nOn Mon, Sam <s@d.io> wrote:\n> see https://q.com/old\n> ok';
    render(<LetterText text={text} />);
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByRole('link', { name: 'https://q.com/old' })).toHaveAttribute(
      'href',
      'https://q.com/old',
    );
  });

  it('links nothing dangerous', () => {
    render(<LetterText text="javascript:alert(1) and data:text/html,x" />);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
