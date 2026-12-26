// A place as words: 1st, 2nd, 3rd, 11th.
const RULES = new Intl.PluralRules('en', { type: 'ordinal' });
export const ordinal = (n) => `${n}${{ one: 'st', two: 'nd', few: 'rd' }[RULES.select(n)] ?? 'th'}`;
