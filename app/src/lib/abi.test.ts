import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { potAbi, potFactoryAbi, slipForwarderAbi } from './abi.generated';

const out = join(__dirname, '..', '..', '..', 'contracts', 'out');
const compiled = (name: string) =>
  (JSON.parse(readFileSync(join(out, `${name}.sol`, `${name}.json`), 'utf8')) as { abi: unknown }).abi;

describe.skipIf(!existsSync(out))('generated ABIs match the compiled contracts', () => {
  it.each([
    ['Pot', potAbi],
    ['PotFactory', potFactoryAbi],
    ['SlipForwarder', slipForwarderAbi],
  ] as const)('%s', (name, abi) => {
    expect(abi).toEqual(compiled(name));
  });
});
