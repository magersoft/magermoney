import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const web = resolve(__dirname, '..');
const golos = resolve(web, 'src/app/styles/golos');
const plex = resolve(
  web,
  'node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2',
);

describe('the faces of the interface', () => {
  it('come from the app itself, never from another host', () => {
    const shell = readFileSync(resolve(web, 'index.html'), 'utf8');
    expect(shell).not.toMatch(/fonts\.(googleapis|gstatic)\.com|rel="preconnect"/);
  });

  it('weigh no more than what Google used to send for the same letters', () => {
    const files = readdirSync(golos).filter((name) => name.endsWith('.woff2'));
    expect(files).toHaveLength(3);
    const total = [...files.map((name) => resolve(golos, name)), plex].reduce(
      (sum, file) => sum + statSync(file).size,
      0,
    );
    // Instrument Sans and IBM Plex Mono, Latin and Cyrillic, measured on 2026-12-27.
    expect(total).toBeLessThanOrEqual(60_912);
  });
});
