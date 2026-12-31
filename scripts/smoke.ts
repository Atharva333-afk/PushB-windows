// Tries the parts of PushB that differ between Mac, Windows and Linux.
// GitHub runs this on real Windows and Linux machines (.github/workflows/check.yml).
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findProgram, MAC, playFile, showNote, typedPath, WINDOWS } from '../src/os.js';

const NODE = [process.execPath, '--disable-warning=ExperimentalWarning', '--import', 'tsx'];
const home = mkdtempSync(path.join(tmpdir(), 'pushb-home-'));
const env = { ...process.env, HOME: home, USERPROFILE: home, PUSHB_SCREEN: 'smoke' };
let failed = 0;

async function check(name: string, test: () => Promise<string> | string) {
  const started = Date.now();
  try {
    const said = await test();
    console.log(`ok    ${name} (${((Date.now() - started) / 1000).toFixed(1)}s) ${said}`);
  } catch (err) {
    failed++;
    console.log(`FAIL  ${name}: ${(err as Error).message}`);
  }
}

// answers the setup's questions through its input, like a person typing, and returns what it printed
function setup(answers: string, seconds = 60) {
  return new Promise<string>((resolve) => {
    const child = spawn(NODE[0]!, [...NODE.slice(1), 'src/start.ts'], { env });
    let said = '';
    child.stdout.on('data', (chunk) => (said += chunk));
    child.stderr.on('data', (chunk) => (said += chunk));
    child.stdin.end(answers);
    const late = setTimeout(() => child.kill(), seconds * 1000);
    child.on('exit', () => {
      clearTimeout(late);
      resolve(said);
    });
  });
}

function expect(said: string, ...parts: string[]) {
  for (const part of parts) if (!said.includes(part)) throw new Error(`missing "${part}" in:\n${said}`);
}

function running(name: string) {
  const list = WINDOWS ? execFileSync('tasklist', { encoding: 'utf8' }) : execFileSync('ps', ['-e', '-o', 'comm='], { encoding: 'utf8' });
  return list.toLowerCase().includes(name);
}

await check('PushB starts', () => execFileSync(NODE[0]!, [...NODE.slice(1), 'src/cli.ts', '--version'], { encoding: 'utf8' }).trim());

await check('finds programs on PATH', () => {
  if (!findProgram('git')) throw new Error('git not found');
  if (findProgram('no-such-program-pushb')) throw new Error('found a program that is not there');
  return findProgram('git');
});

await check('reads typed folders', () => {
  const typed = WINDOWS ? 'C:\\Users\\me\\beat board' : '/Users/me/beat\\ board';
  const want = WINDOWS ? 'C:\\Users\\me\\beat board' : '/Users/me/beat board';
  if (typedPath(`"${typed}"`) !== want) throw new Error(`got ${typedPath(`"${typed}"`)}`);
  return typedPath('~/code');
});

await check('plays a tag', async () => {
  const sound = playFile('tags/honorable_cnote.mp3', 0.2);
  await sound.done;
  return 'the tag is 2.7s long';
});

await check('stops a tag early', async () => {
  const sound = playFile('assets/intro.m4a', 0.2);
  setTimeout(sound.stop, 1500);
  await sound.done;
  return 'the intro is 8.4s long';
});

await check('shows a notification', async () => {
  await showNote('Push successful by maya', 'beat-board · main · 1 commit', 'Dark mode for the mixer');
  return '';
});

// on a Mac this would write to the real Keychain
if (!MAC) await check('keeps a message key', async () => {
  const out = execFileSync(
    NODE[0]!,
    [...NODE.slice(1), '--input-type=module', '-e', "const k = await import('./src/messages/keychain.ts'); await k.saveToken('tester', 'abc123'); console.log(await k.readToken('tester'))"],
    { env, encoding: 'utf8' },
  );
  if (out.trim() !== 'abc123') throw new Error(`read back ${out}`);
  return '';
});

await check('setup: join a party that is not running', async () => {
  const said = await setup('2\n123456\noctocat\ntester\n\n\n');
  expect(said, '1) Create a party', 'Party code?', 'Joining as tester', 'No party is running right now.');
  if (readFileSync(path.join(home, '.pushtag-user'), 'utf8').trim() !== 'tester') throw new Error('username not saved');
  return '';
});

await check('setup: a wrong answer stops it', async () => {
  const said = await setup('7\n');
  expect(said, 'Pick 1 or 2.');
  return '';
});

// needs cloudflared, and gh signed in with a token that can't read /user, like GitHub's own
if (process.env.CI) await check('setup: hosting starts the tunnel and ends it again', async () => {
  if (!findProgram('cloudflared')) throw new Error('cloudflared is not installed here');
  // the Actions token can't read /user, so the setup stops there, after the tunnel has started
  const said = await setup('1\n');
  expect(said, '1) Create a party');
  if (said.includes('PushB needs')) throw new Error(said);
  await new Promise((r) => setTimeout(r, 2000));
  if (running('cloudflared')) throw new Error(`the tunnel kept running after:\n${said}`);
  return said.trim().split('\n').at(-1) ?? '';
});

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall good');
