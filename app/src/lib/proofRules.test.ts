import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RULES } from './proofRules';

const root = join(import.meta.dirname, '../../../contracts/test');
const source = (readdirSync(root, { recursive: true }) as string[])
  .filter((f) => f.endsWith('.t.sol'))
  .map((f) => readFileSync(join(root, f), 'utf8'))
  .join('\n');

describe('the rules on the proof page', () => {
  it.each(RULES.flatMap((r) => r.tests))('%s is a real contract test', (name) => {
    expect(source).toMatch(new RegExp(`function ${name}\\(`));
  });
});
