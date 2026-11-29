import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// 2026-11-29: EAS Hosting's Cloudflare answered 429 to bursts of first-load JS files from two parallel browsers (run 46256774360:
// 3 responses within 63 ms, two tests). Hosted targets run one browser at a time; local/PR CI keeps two (own server, no CDN).
describe('Playwright workers', () => {
  const cfg = readFileSync(join(__dirname, '..', '..', 'playwright.config.ts'), 'utf8');
  it('runs one worker against hosted targets and two on the local stack in CI', () => {
    expect(cfg).toMatch(/workers:\s*process\.env\.CI\s*\?\s*\(isLocal\s*\?\s*2\s*:\s*1\)\s*:\s*undefined/);
  });
});
