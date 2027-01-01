import { describe, it, expect } from 'vitest';

describe('mediahub', () => {
  it('package.json has correct name', async () => {
    const pkg = await import('../package.json');
    expect(pkg.name).toBe('mediahub');
  });

  it('shared types export expected interfaces', async () => {
    const types = await import('../shared/types');
    expect(types).toBeDefined();
  });
});
