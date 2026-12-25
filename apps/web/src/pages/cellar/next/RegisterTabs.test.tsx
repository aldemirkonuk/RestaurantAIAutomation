import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import RegisterTabs from './RegisterTabs';

const Where = () => <output>{useLocation().pathname}</output>;
const draw = (open: 'beer' | 'cocktails') =>
  render(
    <MemoryRouter initialEntries={['/beer']}>
      <RegisterTabs book="The Bar" ids={['wines', 'beer']} open={open} waiting={false} />
      <Where />
    </MemoryRouter>,
  );

describe('RegisterTabs', () => {
  it('marks the open register, and a phone gets the same ways in one control', () => {
    draw('beer');
    expect(screen.getByRole('link', { name: 'Beer' })).toHaveAttribute('aria-current', 'page');
    const pick = screen.getByRole('combobox', { name: 'Cellar register' });
    expect(pick).toHaveValue('/beer');
    fireEvent.change(pick, { target: { value: '/wines' } });
    expect(screen.getByText('/wines')).toBeInTheDocument();
  });

  it('names an open register this house does not carry instead of claiming another', () => {
    draw('cocktails');
    expect(screen.getByRole('combobox', { name: 'Cellar register' })).toHaveDisplayValue('Cocktails');
  });
});
