import { describe, expect, it } from 'vitest';
import { LINKS_PER_LETTER, tokenizeLetter, trimLinkEnd } from './letter-links';

const links = (t: string, budget?: number) =>
  tokenizeLetter(t, budget).pieces.filter((p) => p.kind === 'link');

describe('tokenizeLetter', () => {
  it('links http, https, www and bare addresses', () => {
    const l = links('see http://a.com/x and https://b.org then www.c.net or write to sam@d.io now');
    expect(l.map((p) => p.kind === 'link' && p.href)).toEqual([
      'http://a.com/x',
      'https://b.org/',
      'https://www.c.net/',
      'mailto:sam@d.io',
    ]);
  });

  it('trims trailing punctuation and an unbalanced close bracket, keeps a balanced one', () => {
    expect(trimLinkEnd('https://a.com/x.')).toBe('https://a.com/x');
    expect(trimLinkEnd('https://a.com/x?!,;:')).toBe('https://a.com/x');
    expect(trimLinkEnd('https://a.com/x)')).toBe('https://a.com/x');
    expect(trimLinkEnd('https://a.com/w_(y)')).toBe('https://a.com/w_(y)');
    const { pieces } = tokenizeLetter('(see https://a.com/x). Thanks');
    expect(pieces.map((p) => p.text).join('')).toBe('(see https://a.com/x). Thanks');
    expect(links('(see https://a.com/x).')[0]).toMatchObject({ text: 'https://a.com/x' });
  });

  it('never links javascript:, data: or file:', () => {
    expect(links('javascript:alert(1) data:text/html,hi file:///etc/passwd')).toEqual([]);
  });

  it('does not link phone numbers or prices', () => {
    expect(links('call 555-123-4567 about order 100234 at $12.50')).toEqual([]);
  });

  it('names the ASCII host when the written host is not ASCII', () => {
    const [l] = links('go to https://аpple.com/login now');
    expect(l).toMatchObject({ asciiHost: 'xn--pple-43d.com' });
    const [plain] = links('go to https://apple.com/login');
    expect(plain).toMatchObject({ asciiHost: null });
  });

  it('stops at the cap and leaves the rest as words', () => {
    const text = Array.from({ length: 205 }, (_, i) => `https://h${i}.com`).join(' ');
    expect(tokenizeLetter(text).links).toBe(LINKS_PER_LETTER);
    expect(tokenizeLetter(text).pieces.map((p) => p.text).join('')).toBe(text);
    expect(links(text, 3)).toHaveLength(3);
  });
});
