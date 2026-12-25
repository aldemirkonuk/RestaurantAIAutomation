import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PageHead } from './PageHead';

describe('PageHead reads its main action first', () => {
  it('writes the action before the rest, and only the picture puts it last', () => {
    const { container } = render(<PageHead title="Orders" action={<button>New order</button>} more={<button>Write an agreement</button>} />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['New order', 'Write an agreement']);
    expect(container.querySelector('.mdv-head__acts')).toHaveAttribute('data-main', 'first');
    expect(readFileSync(join(__dirname, 'page-head.css'), 'utf8')).toMatch(/\[data-main='first'\] > :first-child \{ order: 1; \}/);
  });

  it('leaves a lone act where it is', () => {
    const { container } = render(<PageHead title="Orders" more={<button>Find</button>} />);
    expect(container.querySelector('.mdv-head__acts')).not.toHaveAttribute('data-main');
  });
});
