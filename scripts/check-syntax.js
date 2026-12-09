import { execFileSync } from 'node:child_process';
import { globSync } from 'node:fs';

const files = globSync([
  '*.js',
  'backend/src/**/*.js',
  'frontend/*.js',
  'frontend/src/**/*.js',
  'fixtures/**/*.js',
  'scripts/**/*.js',
  'shared/**/*.js',
  'tests/**/*.js',
]).sort();

for (const file of files) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

console.log(`Syntax checked ${files.length} JavaScript files.`);
