/** Invented, and none of it may ever be in a report. */
export const SECRETS = {
  amount: '48213.77',
  account: 'Tajny Skarbiec',
  note: 'podarok dlya Zoi',
  email: 'zoya.kestrel@example.org',
  userId: '7d3c1f0e-5b1a-4c7e-9a34-0f6d2b8c1e55',
  token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI3ZDNjMWYwZSJ9.c2lnbmF0dXJl',
  ip: '203.0.113.77',
} as const;

/** All of them in one string, for whatever takes a string. */
export const EVERYTHING = Object.values(SECRETS).join(' | ');

/** The names of those that are in the text. */
export const leaksIn = (text: string): string[] =>
  Object.entries(SECRETS)
    .filter(([, value]) =>
      [value, encodeURIComponent(value), value.replaceAll(' ', '+')].some((form) =>
        text.includes(form),
      ),
    )
    .map(([name]) => name);
