import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// sendsEnabled() is async. A call without await is a truthy promise and would treat "off" as "on".
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? files(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []);

it('awaits every sending check', () => {
  const missed: string[] = [];
  let calls = 0;
  for (const file of ['app', 'lib', 'components'].flatMap(files)) {
    const source = readFileSync(file, 'utf8');
    const names = ['sendsEnabled', ...[...source.matchAll(/sendsEnabled as (\w+)/g)].map(match => match[1])];
    source.split('\n').forEach((line, index) => {
      for (const match of line.matchAll(new RegExp(`(\\S+\\s+)?!?\\b(?:${names.join('|')})\\(\\)`, 'g'))) {
        if (/function\s/.test(match[0])) continue;
        calls++;
        if (!/await\s+(?:sendsEnabled|\w+)\(\)$/.test(match[0])) missed.push(`${file}:${index + 1}`);
      }
    });
  }
  expect(calls).toBeGreaterThan(8);
  expect(missed).toEqual([]);
});
