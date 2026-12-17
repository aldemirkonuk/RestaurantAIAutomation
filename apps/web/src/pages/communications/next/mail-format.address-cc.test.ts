import { describe, expect, it } from 'vitest';
import { addressLine } from './mail-format';

describe('addressLine tells To from Cc', () => {
  it('names Cc apart and drops the copied people from To', () => {
    expect(
      addressLine({ fromAddress: 'a@x.com', toAddresses: ['b@x.com', 'C@x.com'], ccAddresses: ['c@x.com'] }),
    ).toBe('From a@x.com to b@x.com. Cc c@x.com');
  });
  it('keeps one combined To when the gateway sent no Cc split (staff, old rows)', () => {
    expect(addressLine({ fromAddress: 'a@x.com', toAddresses: ['b@x.com', 'c@x.com'], ccAddresses: null })).toBe(
      'From a@x.com to b@x.com, c@x.com',
    );
    expect(addressLine({ fromAddress: 'a@x.com', toAddresses: ['b@x.com'] })).toBe('From a@x.com to b@x.com');
  });
  it('says nothing extra for an empty Cc', () => {
    expect(addressLine({ fromAddress: 'a@x.com', toAddresses: ['b@x.com'], ccAddresses: [] })).toBe('From a@x.com to b@x.com');
  });
  it('shows a Cc-only letter and still returns null for nothing', () => {
    expect(addressLine({ toAddresses: ['c@x.com'], ccAddresses: ['c@x.com'] })).toBe('Cc c@x.com');
    expect(addressLine({ fromAddress: ' ', toAddresses: [], ccAddresses: [] })).toBeNull();
  });
});
