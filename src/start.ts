// What scripts/strt.sh does, in TypeScript so it runs on Windows too: asks how to start,
// then joins a party, or opens a tunnel, tells the gist where it is and hosts one.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { findProgram, stopAll, typedPath } from './os.js';

const APP = fileURLToPath(new URL('..', import.meta.url));
process.env.PUSHB_FROM ||= process.env.INIT_CWD || process.cwd();
process.chdir(APP);

const TAGS = [
  'tags/yo-pierre-you-wanna-come-out-here-original-tag.mp3',
  'tags/honorable_cnote.mp3',
  'tags/young-metro-dont-trust-you.mp3',
].map((file) => path.join(APP, file));
const PORT = Number(process.env.PUSHB_PORT) || 7875;
const SAVED = path.join(homedir(), '.pushtag-user');
const SESSIONS = path.join(homedir(), '.pushtag-sessions');
const NODE = [process.execPath, ...process.execArgv];

function fail(message: string): never {
  console.log(message);
  process.exit(1);
}

const typed: string[] = [];
const waiting: ((line: string | undefined) => void)[] = [];
let closed = false;
let reader: ReturnType<typeof createInterface> | undefined;

function listen() {
  reader = createInterface({ input: process.stdin, terminal: false });
  reader.on('line', (line) => (waiting.length ? waiting.shift()!(line) : typed.push(line)));
  reader.on('close', () => {
    closed = true;
    for (const answer of waiting.splice(0)) answer(undefined);
  });
}

async function ask(question: string) {
  process.stdout.write(question);
  const line = typed.length ? typed.shift() : closed ? undefined : await new Promise<string | undefined>((r) => waiting.push(r));
  // nobody is left to answer
  if (line === undefined) process.exit(1);
  return line.trim();
}

function need(program: string, where: string) {
  if (!findProgram(program)) fail(`PushB needs ${program}. Get it from ${where}`);
}

function gh(args: string[], input?: string) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile('gh', args, { maxBuffer: 10 * 1024 * 1024, windowsHide: true }, (err, stdout) =>
      err ? reject(err) : resolve(stdout.trim()),
    );
    child.stdin?.on('error', () => {});
    child.stdin?.end(input ?? '');
  });
}

const ghJson = async <T>(...args: string[]) => JSON.parse(await gh(['api', ...args])) as T;

function git(folder: string, ...args: string[]) {
  return new Promise<string>((resolve) =>
    execFile('git', ['-C', folder, ...args], { windowsHide: true }, (err, stdout) => resolve(err ? '' : stdout.trim())),
  );
}

function pushb(...args: string[]) {
  const child = spawn(NODE[0]!, [...NODE.slice(1), 'src/cli.ts', ...args], {
    stdio: ['pipe', 'inherit', 'inherit'],
    // messages are kept with node:sqlite, which prints a warning on every start otherwise
    env: { ...process.env, NODE_OPTIONS: [process.env.NODE_OPTIONS, '--disable-warning=ExperimentalWarning'].filter(Boolean).join(' ') },
  });
  started.add(child);
  // lines typed while the setup was busy go to PushB first, then everything after them
  const input = child.stdin!;
  input.on('error', () => {});
  for (const line of typed.splice(0)) input.write(`${line}\n`);
  reader?.removeAllListeners('line').on('line', (line) => input.write(`${line}\n`));
  reader?.on('close', () => input.end());
  if (closed) input.end();
  return child;
}

function ended(child: ChildProcess) {
  return new Promise<number>((resolve) => child.on('exit', (code) => resolve(code ?? 1)));
}

const started = new Set<ChildProcess>();
// a setup that stops halfway still ends the tunnel and PushB it started
process.on('exit', () => started.forEach((child) => stopAll(child, true)));

// what quitting means changes as the setup goes on. The full-screen PushB says "quit"
// as a message, because Windows has no signals to send
let onQuit: () => void = () => process.exit(0);
process.on('message', () => onQuit());
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => onQuit());

async function main() {
  listen();
  let loaded = false;
  let choice = '';
  let owner = '';
  let repo = '';
  let n = '';
  let folder = '';
  let session = process.argv[2] ?? '';
  const syncArgs: string[] = [];
  const branchArgs: string[] = [];

  async function askFolder() {
    if (loaded) return;
    folder = typedPath(await ask('Your copy of the repo? (drag the folder here, or Enter to skip) '));
    if (!folder) return;
    if (!path.isAbsolute(folder) || !(await git(folder, 'rev-parse', '--git-dir'))) {
      fail('That is not a git folder. Type its full path, or drag it in.');
    }
    console.log(`That folder is a copy of: ${(await git(folder, 'remote', 'get-url', 'origin')) || 'unknown'}`);
    const mode = await ask('When a teammate pushes: 1) update my copy  2) only warn me ');
    if (mode === '1') syncArgs.push('--folder', folder);
    else if (mode === '2') syncArgs.push('--folder', folder, '--warn-only');
    else fail('Pick 1 or 2.');
  }

  async function saveSetup(lines: string[]) {
    if (loaded) return;
    session = await ask('Save this setup? Type a name, or Enter to skip: ');
    if (!session) return;
    if (!/^[A-Za-z0-9_-]+$/.test(session)) {
      console.log('Use letters, numbers, - and _ only. Not saved.');
      session = '';
      return;
    }
    mkdirSync(SESSIONS, { recursive: true });
    writeFileSync(path.join(SESSIONS, session), `${lines.join('\n')}\n`);
    console.log(`Saved. Next time run: pushb ${session}`);
  }

  if (!session) {
    console.log('1) Create a party   2) Join a party   3) Use a saved setup');
    choice = await ask('Which one? ');
    if (choice === '3') {
      if (existsSync(SESSIONS)) readdirSync(SESSIONS).forEach((name) => console.log(name));
      session = await ask('Setup name? ');
    }
  }

  if (session) {
    const file = path.join(SESSIONS, session);
    if (!/^[A-Za-z0-9_-]+$/.test(session) || !existsSync(file)) fail(`No saved setup called ${session}.`);
    loaded = true;
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const at = line.indexOf('=');
      const [key, value] = [line.slice(0, at), line.slice(at + 1)];
      if (key === 'mode') choice = value;
      if (key === 'owner') owner = value;
      if (key === 'repo') repo = value;
      if (key === 'tag') n = value;
      if (key === 'arg') syncArgs.push(value);
    }
  }

  if (choice === '2') {
    const code = await ask('Party code? ');
    owner ||= await ask("Host's GitHub name? ");
    if (!existsSync(SAVED) || !readFileSync(SAVED, 'utf8').trim()) {
      const user = await ask('Your GitHub username? ');
      if (!/^[A-Za-z0-9-]+$/.test(user)) fail('That is not a GitHub username.');
      writeFileSync(SAVED, `${user}\n`);
    }
    const user = readFileSync(SAVED, 'utf8').trim();
    console.log(`Joining as ${user}. Delete ${SAVED} to change it.`);
    await askFolder();
    await saveSetup(['mode=2', `owner=${owner}`, ...syncArgs.map((arg) => `arg=${arg}`)]);
    if (!loaded && session) syncArgs.push('--save', path.join(SESSIONS, session));
    const member = pushb('join', code, '--owner', owner, '--user', user, ...syncArgs);
    onQuit = () => stopAll(member);
    process.exit(await ended(member));
  }
  if (choice !== '1') fail('Pick 1 or 2.');

  need('gh', 'https://cli.github.com (on Windows: winget install GitHub.cli)');
  need('cloudflared', 'https://github.com/cloudflare/cloudflared/releases (on Windows: winget install Cloudflare.cloudflared)');

  let log = '';
  const tunnel = spawn('cloudflared', ['tunnel', '--url', `http://127.0.0.1:${PORT}`], { windowsHide: true });
  started.add(tunnel);
  // only the start has the address, so the rest is read and let go
  const hear = (chunk: Buffer) => (log = (log + chunk).slice(-8192));
  tunnel.stdout.on('data', hear);
  tunnel.stderr.on('data', hear);
  let server: ChildProcess | undefined;
  let gist = '';

  const tellGist = (content: string) => gh(['api', '-X', 'PATCH', `gists/${gist}`, '--input', '-'], JSON.stringify({ files: { 'pushtag-party.txt': { content } } }));

  let closing = false;
  async function closeParty(code: number) {
    if (closing) return;
    closing = true;
    if (server) stopAll(server);
    stopAll(tunnel);
    if (gist) await tellGist('closed').catch(() => {});
    process.exit(code);
  }
  onQuit = () => void closeParty(0);
  tunnel.on('exit', () => void closeParty(1));
  tunnel.on('error', (err) => {
    console.log(`cloudflared did not start: ${err.message}`);
    void closeParty(1);
  });

  if (!(await gh(['auth', 'token']).then(() => true, () => false))) {
    const login = spawn('gh', ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web'], { stdio: 'inherit' });
    started.add(login);
    if ((await ended(login)) !== 0) return closeParty(1);
  }
  const user = (await ghJson<{ login: string }>('user').catch(() => fail("Can't reach GitHub. Check your internet."))).login;
  writeFileSync(SAVED, `${user}\n`);
  console.log(`Logged in as ${user}`);

  let repos: string[] = [];
  if (!loaded) {
    console.log('Your repos, last pushed first:');
    repos = (await ghJson<{ full_name: string }[]>('user/repos?sort=pushed&per_page=15')).map((r) => r.full_name);
    repos.forEach((name, i) => console.log(`${String(i + 1).padStart(3)}) ${name}`));
    repo = await ask('Pick a number, or type owner/name: ');
  }

  const number = Number(repo);
  if (/^[0-9]+$/.test(repo) && number >= 1 && number <= repos.length) repo = repos[number - 1]!;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) fail('Pick a number from the list, or type owner/name.');

  if (!(await gh(['api', `repos/${repo}`, '--silent']).then(() => true, () => false))) {
    fail(`Can't read ${repo}. Check the name, and that gh auth login is done.`);
  }

  if (!loaded) {
    const refs = await ghJson<{ ref: string }[]>(`repos/${repo}/git/matching-refs/heads`);
    const branches = refs.map((r) => r.ref.replace(/^refs\/heads\//, ''));
    if (branches.length === 0) fail('That repo has no branches yet.');

    console.log('Branches:');
    branches.forEach((name, i) => console.log(`  ${i + 1}) ${name}`));
    const picks = await ask('Which ones? (like 1,3 or all) ');
    if (picks !== 'all') {
      const bad = () => fail('Pick numbers from the list, like 1,3, or type all.');
      for (const pick of picks.split(/[\s,]+/).filter(Boolean)) {
        const i = Number(pick);
        if (!/^[0-9]+$/.test(pick) || i < 1 || i > branches.length) bad();
        branchArgs.push('--branch', branches[i - 1]!);
      }
      if (branchArgs.length === 0) bad();
    }
  }

  n ||= await ask('Your tag? 1) Yo Pierre  2) C-Note  3) Young Metro ');
  const sound = TAGS[Number(n) - 1];
  if (!/^[123]$/.test(n) || !sound) fail('Pick 1, 2 or 3.');

  await askFolder();
  if (folder) {
    const remotes = await git(folder, 'remote', '-v');
    const name = repo.replace(/\./g, '\\.');
    if (!new RegExp(`[/:]${name}(\\.git)?\\s`, 'i').test(`${remotes}\n`)) fail(`That folder is not a copy of ${repo}.`);
  }

  await saveSetup(['mode=1', `repo=${repo}`, `tag=${n}`, ...[...branchArgs, ...syncArgs].map((arg) => `arg=${arg}`)]);

  let url = '';
  for (let i = 0; i < 30 && !url; i++) {
    url = /https:\/\/[a-z0-9]+-[a-z0-9-]+\.trycloudflare\.com/.exec(log)?.[0] ?? '';
    if (!url) await new Promise((r) => setTimeout(r, 1000));
  }
  if (!url) {
    console.log('The tunnel did not start.');
    return closeParty(1);
  }

  process.env.GITHUB_TOKEN = await gh(['auth', 'token']);
  server = pushb('serve', '--sound', sound, '--port', String(PORT), '--user', user, '--tag', n, '--watch', repo, ...branchArgs, ...syncArgs);
  await new Promise((r) => setTimeout(r, 1000));
  if (server.exitCode !== null) {
    console.log('The server did not start.');
    return closeParty(1);
  }
  server.on('exit', () => void closeParty(1));

  const name = new URL(url).hostname.split('.')[0]!;
  const gists = await ghJson<{ id: string; files: Record<string, unknown> }[]>('gists');
  gist = gists.find((g) => g.files['pushtag-party.txt'])?.id ?? '';
  if (!gist) {
    const made = JSON.parse(await gh(['api', 'gists', '--input', '-'], JSON.stringify({ public: true, files: { 'pushtag-party.txt': { content: 'closed' } } })));
    gist = made.id;
  }
  await tellGist(name).catch(() => closeParty(1));

  console.log('Ready. Push to hear your sound. Ctrl+C to stop.');
}

if (process.stdin.isTTY && process.stdout.isTTY && !process.env.PUSHB_SCREEN) {
  await import('./screen.js');
} else {
  await main().catch((err: Error) => fail(`Can't reach GitHub. ${err.message}`));
}
