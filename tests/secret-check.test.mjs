import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const scanner = fileURLToPath(new URL('../scripts/check-secrets.py', import.meta.url));
const pushHook = fileURLToPath(new URL('../.githooks/pre-push', import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'cyferion-secret-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git('init', '-q');
  git('config', 'user.name', 'Isolated test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'core.hooksPath', '/dev/null');
  const write = (name, content) => {
    mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
    writeFileSync(path.join(cwd, name), content);
    git('add', '--force', '--', name);
  };
  const scan = (...args) => spawnSync('python3', [scanner, ...args], { cwd, encoding: 'utf8' });
  return { cwd, git, write, scan };
}

test('nested environment paths are blocked, including templates and unusual names', t => {
  const f = fixture(t);
  const name = process.platform === 'win32'
    ? 'nested folder/.env.example'
    : 'nested folder/line\nbreak/.env.example';
  f.write(name, 'NOT_A_REAL_SECRET=placeholder\n');
  const result = f.scan('--staged');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /prohibited credential\/environment path/);
});

test('scans index blobs rather than unstaged replacement and redacts values', t => {
  const f = fixture(t);
  const fakeCredential = ['gh', 'p_', 'A'.repeat(36)].join('');
  f.write('application.js', `const token = '${fakeCredential}'`);
  writeFileSync(path.join(f.cwd, 'application.js'), 'safe working tree');
  const result = f.scan('--staged');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /value redacted/);
  assert.equal(result.stderr.includes(fakeCredential), false);
});

test('safe documentation and staged deletions pass', t => {
  const f = fixture(t);
  f.write('README.md', 'Configure JWT_SECRET outside version control.\n');
  assert.equal(f.scan('--staged').status, 0);
  f.git('commit', '-qm', 'fixture baseline');
  f.git('rm', 'README.md');
  assert.equal(f.scan('--staged').status, 0);
});

test('push range catches a credential removed by a later commit', t => {
  const f = fixture(t);
  f.write('README.md', 'safe\n');
  f.git('commit', '-qm', 'fixture baseline');
  const before = f.git('rev-parse', 'HEAD');
  f.write('.env', 'placeholder\n');
  f.git('commit', '-qm', 'fixture unsafe path');
  f.git('rm', '.env');
  f.git('commit', '-qm', 'fixture removal');
  const after = f.git('rev-parse', 'HEAD');
  assert.equal(f.scan('--range', `${before}..${after}`).status, 1);
});

test('pre-push permits ref deletion and checks new branch history', t => {
  const f = fixture(t);
  mkdirSync(path.join(f.cwd, 'scripts'));
  copyFileSync(scanner, path.join(f.cwd, 'scripts/check-secrets.py'));
  f.write('.env', 'placeholder\n');
  f.git('commit', '-qm', 'fixture unsafe initial commit');
  const head = f.git('rev-parse', 'HEAD');
  const zero = '0'.repeat(40);
  const shell = process.platform === 'win32'
    ? path.resolve(f.git('--exec-path'), '..', '..', '..', 'bin', 'sh.exe')
    : 'sh';
  const deletion = spawnSync(shell, [pushHook], {
    cwd: f.cwd, encoding: 'utf8', input: `(delete) ${zero} refs/heads/test ${head}\n`,
  });
  assert.ifError(deletion.error);
  assert.equal(deletion.status, 0, deletion.stderr);
  const addition = spawnSync(shell, [pushHook], {
    cwd: f.cwd, encoding: 'utf8', input: `refs/heads/test ${head} refs/heads/test ${zero}\n`,
  });
  assert.ifError(addition.error);
  assert.equal(addition.status, 1);
});

test('merge commits cannot introduce a credential only in the merge result', t => {
  const f = fixture(t);
  f.write('README.md', 'baseline\n');
  f.git('commit', '-qm', 'fixture baseline');
  const main = f.git('branch', '--show-current');
  const before = f.git('rev-parse', 'HEAD');
  f.git('checkout', '-qb', 'side');
  f.write('side.md', 'safe side branch\n');
  f.git('commit', '-qm', 'fixture side');
  f.git('checkout', '-q', main);
  f.git('merge', '--no-ff', '--no-commit', 'side');
  f.write('.env', 'placeholder\n');
  f.git('commit', '-qm', 'fixture merge-only credential');
  const after = f.git('rev-parse', 'HEAD');
  assert.equal(f.scan('--range', `${before}..${after}`).status, 1);
});
