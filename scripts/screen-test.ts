// Opens the full-screen PushB in a real terminal (ConPTY on Windows), presses keys like a person
// and reads back what it drew. GitHub runs this on Windows and Linux (.github/workflows/check.yml).
// Needs: npm install --no-save node-pty @xterm/headless
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import xterm from '@xterm/headless';
import pty from 'node-pty';

const COLUMNS = 120;
const ROWS = 40;
const home = mkdtempSync(path.join(tmpdir(), 'pushb-home-'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failed = 0;

function open() {
  const screen = new xterm.Terminal({ cols: COLUMNS, rows: ROWS, allowProposedApi: true });
  const pushb = pty.spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', 'src/start.ts'], {
    name: 'xterm-256color',
    cols: COLUMNS,
    rows: ROWS,
    cwd: process.cwd(),
    // no TERM_PROGRAM, so PushB can't tell it is on a Mac terminal that draws pictures
    env: { ...process.env, HOME: home, USERPROFILE: home, TERM_PROGRAM: '' },
  });
  const run = { pushb, ended: undefined as number | undefined };

  pushb.onData((data) => {
    screen.write(data);
    // answer "what can you draw?" like Windows Terminal does: no pictures
    if (data.includes('\x1b[c')) pushb.write('\x1b[?61;6;7;22;23;24;28;32;42c');
  });
  pushb.onExit(({ exitCode }) => (run.ended = exitCode));

  function shown() {
    const buffer = screen.buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < ROWS; i++) lines.push(buffer.getLine(buffer.viewportY + i)?.translateToString(true) ?? '');
    return lines.join('\n');
  }

  async function waitFor(text: string, seconds = 30) {
    for (let i = 0; i < seconds * 10; i++) {
      await new Promise<void>((r) => screen.write('', r));
      if (shown().includes(text)) return;
      await sleep(100);
    }
    throw new Error(`"${text}" never showed. The screen was:\n${shown()}`);
  }

  async function answer(text: string) {
    for (const key of text) {
      pushb.write(key);
      await sleep(30);
    }
    pushb.write('\r');
    await sleep(300);
  }

  async function quit() {
    pushb.write('\x03');
    await sleep(300);
    pushb.write('\x03');
    for (let i = 0; i < 100 && run.ended === undefined; i++) await sleep(100);
    if (run.ended === undefined) throw new Error(`still running 10s after Ctrl+C twice:\n${shown()}`);
  }

  return { ...run, run, shown, waitFor, answer, quit };
}

async function check(name: string, test: () => Promise<void>) {
  try {
    await test();
    console.log(`ok    ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL  ${name}: ${(err as Error).message}`);
  }
}

let last = '';

const first = open();
await check('opens full screen and asks the first question', async () => {
  await first.waitFor('Which one?', 60);
  await first.waitFor('Create a party');
  await first.waitFor('Press Ctrl+C twice to quit.');
});
await check('Ctrl+C twice quits at the first question', () => first.quit());
if (first.run.ended === undefined) first.pushb.kill();

const second = open();
await check('opens again', () => second.waitFor('Which one?', 60));

await check('Tab opens a section and Esc goes home', async () => {
  second.pushb.write('\t');
  await sleep(800);
  const opened = second.shown();
  second.pushb.write('\x1b');
  await sleep(800);
  if (opened === second.shown()) throw new Error(`Tab changed nothing:\n${opened}`);
  await second.waitFor('Which one?');
});

await check('typed answers reach the setup and PushB itself', async () => {
  await second.answer('2');
  await second.waitFor('Party code?');
  await second.answer('123456');
  await second.waitFor("Host's GitHub name?");
  await second.answer('octocat');
  await second.waitFor('Your GitHub username?');
  await second.answer('tester');
  await second.waitFor('Joining as tester');
  await second.waitFor('Your copy of the repo?');
  await second.answer('');
  await second.waitFor('Save this setup?');
  await second.answer('');
  await second.waitFor('No party is running right now.');
});

await check('quits once the party is gone', () => second.quit());
last = second.shown();
if (second.run.ended === undefined) second.pushb.kill();

if (failed) {
  console.log(`\n${failed} failed. Last screen:\n${last}`);
  process.exit(1);
}
console.log(`\nall good. Last screen:\n${last}`);
process.exit(0);
