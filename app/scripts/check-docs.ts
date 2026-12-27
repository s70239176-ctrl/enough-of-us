/**
 * Keeps the documents honest: `npm run check:docs`.
 *
 *  - Every relative link in README.md and docs/ must point at a file that exists.
 *  - A link to a line, such as [`function release`](contracts/src/Pot.sol#L212), must land on a line that contains
 *    the code it names. Line numbers drift; `npm run check:docs -- --fix` moves them, and refuses to guess when the
 *    code is missing or appears more than once.
 *  - Every Solidity test the documents name must exist.
 *  - The part of the README above "Deep dive" stays under 1,000 words.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const fix = process.argv.includes('--fix');
const problems: string[] = [];
let lineLinks = 0;
let testNames = 0;

const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });

const solidityTests = new Set(
  filesUnder(join(root, 'contracts/test')).flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/function ((?:test|invariant)\w*)/g)].map((m) => m[1]!),
  ),
);

const documents = [join(root, 'README.md'), ...filesUnder(join(root, 'docs')).filter((f) => f.endsWith('.md'))];

for (const document of documents) {
  const name = relative(root, document).replaceAll('\\', '/');
  const text = readFileSync(document, 'utf8');

  const updated = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (link, label: string, target: string) => {
    if (/^(https?:|mailto:|#)/.test(target)) return link;
    const [path, anchor] = target.split('#') as [string, string?];
    const file = resolve(dirname(document), path);
    if (!existsSync(file)) {
      problems.push(`${name}: ${target} does not exist`);
      return link;
    }
    const line = anchor?.match(/^L(\d+)$/)?.[1];
    if (!line) return link;
    lineLinks += 1;

    const code = label.match(/^`(.+)`$/)?.[1];
    if (!code) {
      problems.push(`${name}: the link to ${target} must name the code on that line, in backticks`);
      return link;
    }
    const lines = readFileSync(file, 'utf8').split('\n');
    if (lines[Number(line) - 1]?.includes(code)) return link;
    const matches = lines.flatMap((l, i) => (l.includes(code) ? [i + 1] : []));
    if (fix && matches.length === 1) return `[${label}](${path}#L${matches[0]})`;
    problems.push(`${name}: \`${code}\` is not at ${target} (found on ${matches.length ? `lines ${matches.join(', ')}` : 'no line'})`);
    return link;
  });
  if (fix && updated !== text) writeFileSync(document, updated);

  for (const [, test] of text.matchAll(/`((?:test|testFuzz|invariant)_\w+)`/g)) {
    testNames += 1;
    if (!solidityTests.has(test!)) problems.push(`${name}: there is no Solidity test called ${test}`);
  }
}

const words = (markdown: string) =>
  markdown
    .replace(/<!--[\s\S]*?-->|```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const aboveTheFold = readFileSync(join(root, 'README.md'), 'utf8').split(/^## Deep dive/m)[0]!;
if (words(aboveTheFold) > 1000) problems.push(`README.md: ${words(aboveTheFold)} words above "Deep dive"; the limit is 1,000`);

if (problems.length) {
  console.error(problems.map((p) => `✗ ${p}`).join('\n'));
  process.exit(1);
}
console.log(
  `✓ ${documents.length} documents, ${lineLinks} code links and ${testNames} test names check out. ` +
    `README: ${words(aboveTheFold)} words above "Deep dive".`,
);
