import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as Record<string, unknown>;

describe('package', () => {
  it('has zero runtime dependencies', () => {
    expect(pkg.dependencies).toBeUndefined();
    expect(pkg.peerDependencies).toBeUndefined();
  });

  it('is Apache-2.0 compiled ESM with types', () => {
    expect(pkg.license).toBe('Apache-2.0');
    expect(pkg.type).toBe('module');
    const root = (pkg.exports as Record<string, { types: string; default: string }>)['.']!;
    expect(root.types).toMatch(/\.d\.ts$/);
    expect(root.default).toMatch(/^\.\/dist\/.*\.js$/);
  });

  it('ships the rules text next to the code', () => {
    expect((pkg.exports as Record<string, string>)['./rules.md']).toBe('./docs/rules.md');
    expect(readFileSync(new URL('../docs/rules.md', import.meta.url), 'utf8')).toContain('# Rules');
  });
});
