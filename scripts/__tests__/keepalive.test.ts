import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Staging paused in Dec 2026 although the weekly keepalive ran: Supabase pauses Free projects on low DATABASE activity over 7 days,
// and the ping only hit /auth/v1/health. The keepalive must run daily, read the database, and stay read-only.
describe('keepalive.yml', () => {
  const wf = readFileSync(join(__dirname, '..', '..', '.github', 'workflows', 'keepalive.yml'), 'utf8');
  it('runs daily', () => {
    expect(wf).toMatch(/cron: '\d+ \d+ \* \* \*'/);
  });
  it('makes a real database read through PostgREST', () => {
    expect(wf).toContain('/rest/v1/tenant?select=id&limit=1');
  });
  it('stays read-only: no write methods, and the key is never echoed', () => {
    expect(wf).not.toMatch(/-X\s*(POST|PATCH|PUT|DELETE)|--data|-d\s/);
    expect(wf).not.toMatch(/echo[^\n]*\$(KEY|SERVICE_KEY)/);
  });
});
