import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LetterTrailCard, RewriteBox, trailOf } from './LetterTrailCard';
import { warningsOf } from './DraftedReplyPanel';

/** The shape `buildTrail` saves in the gateway (letter-trail/trail.ts). */
const FLAGS = {
  needs_approval: true,
  reasons: ['price_above_target', 'a_new_code'],
  trail: {
    understood: [
      { quote: 'around 21.50', act: 'offers', about: 'price', sure: 'soft', words: ['around'] },
    ],
    plan: {
      move: 'counter',
      goal: 'Bring the price down',
      because: '21.50 USD is above our target of 18.00 USD.',
      say: [],
      needsYou: ['Approve the order'],
      notSure: ['"around 21.50" is not firm: "around".'],
    },
    agreed: true,
    note: { text: 'push back', means: ['Ask for a better price.'] },
    voice: ['Starts with "Hi"'],
    web_price: null,
  },
};

describe('the reasons a draft waits', () => {
  it('reads the codes the gateway saves, in words, and shows an unknown one as itself', () => {
    expect(warningsOf(FLAGS).map((w) => w.message)).toEqual([
      'Their price is above your target.',
      'a new code',
    ]);
  });
});

describe('the card', () => {
  it('shows what was understood, the plan, the doubt and the note', () => {
    render(<LetterTrailCard trail={trailOf(FLAGS)!} />);
    const card = screen.getByTestId('letter-trail');
    expect(card).toHaveTextContent('“around 21.50”: an offer about price, not firm');
    expect(card).toHaveTextContent('Ask for a better price. 21.50 USD is above our target');
    expect(card).toHaveTextContent('is not firm');
    expect(card).toHaveTextContent('Read as: Ask for a better price.');
  });
  it('is absent on a draft with no record', () => {
    expect(trailOf({ reasons: [] })).toBeNull();
    expect(trailOf(null)).toBeNull();
    expect(trailOf({ trail: 'x' })).toBeNull();
  });
});

describe('asking for another letter', () => {
  it('sends the words as typed and says when nothing came', async () => {
    const onAsk = vi.fn().mockResolvedValue('No new letter was written.');
    render(<RewriteBox busy={false} edited={false} onAsk={onAsk} />);
    expect(screen.getByTestId('draft-rewrite')).toBeDisabled();
    fireEvent.change(screen.getByTestId('draft-rewrite-note'), { target: { value: ' push back ' } });
    fireEvent.click(screen.getByTestId('draft-rewrite'));
    expect(onAsk).toHaveBeenCalledWith('push back');
    await waitFor(() =>
      expect(screen.getByTestId('draft-rewrite-problem')).toHaveTextContent('No new letter'),
    );
  });
});
