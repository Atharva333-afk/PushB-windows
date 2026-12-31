import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { playFile } from '../os.js';

export function playIntro(done: () => void) {
  const { columns, rows } = process.stdout;
  if (columns < 78 || rows < 16) {
    done();
    return () => {};
  }

  const size = columns >= 150 && rows >= 29 ? 150 : 78;
  const frames = gunzipSync(readFileSync(`assets/intro-${size}.txt.gz`)).toString().split('\f');
  const sound = playFile('assets/intro.m4a', 1);
  sound.done.catch(() => {});
  process.on('exit', sound.stop);
  process.stdout.write('\x1b[?25l\x1b[2J');

  let next = 0;
  const timer = setInterval(() => {
    if (next === frames.length) return stop();
    process.stdout.write(`\x1b[H${frames[next++]}\n`);
  }, 1000 / 15);

  function stop() {
    clearInterval(timer);
    sound.stop();
    process.stdout.write('\x1b[?25h\x1b[2J');
    done();
  }
  return stop;
}