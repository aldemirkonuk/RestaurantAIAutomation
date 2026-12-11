/**
 * r111 drinks-r111-3: the web's free-of-allergens verdict on what the gateway answers for drinks seeded in the real
 * item_allergens table (#922). The fixture is pinned at the gateway by
 * a-drink-is-free-only-when-all-14-are-stated.spec.ts, and on Postgres by drinks_allergen_free_rule_test.sql.
 */
import { describe, expect, it } from 'vitest';
import fixture from './allergenRule.tables.fixture.json';
import { ALLERGEN_KEYS, allergenVerdict, type AllergenRead } from './allergenRule';

const read = (r: unknown) => r as AllergenRead;

describe('free prints only when all 14 are stated free, from the real tables', () => {
  it('the drink whose every line states all 14 free is free', () => {
    expect(Object.keys((fixture.free as { status: object }).status)).toEqual([...ALLERGEN_KEYS]);
    expect(allergenVerdict(read(fixture.free))).toEqual({ kind: 'free' });
  });

  it('the drink with a line that states only some is never free: the silent line is named', () => {
    const v = allergenVerdict(read(fixture.partial));
    expect(v.kind).toBe('stated');
    expect(v).toMatchObject({ stated: [], unstatedBy: ['Lemon juice'] });
  });

  it('a failed read is unread, never free', () => {
    expect(allergenVerdict(read(fixture.unread))).toEqual({ kind: 'unread' });
  });

  it('one of the 14 no longer stated free is not free', () => {
    const f = fixture.free as { readable: true; status: Record<string, string>; unstatedBy: string[] };
    for (const k of ALLERGEN_KEYS) {
      const { [k]: _gone, ...rest } = f.status;
      expect(allergenVerdict({ ...f, status: rest }).kind).not.toBe('free');
    }
  });
});
