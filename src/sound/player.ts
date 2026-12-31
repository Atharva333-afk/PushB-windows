import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { playFile } from '../os.js';
import { live, tell } from '../UI/live.js';

const APP = fileURLToPath(new URL('../..', import.meta.url));

export const MUTE_HELP = `  /mute                 turn sounds off on this computer, /unmute turns them back on`;

export async function play(file: string, volume: number): Promise<void> {
  if (live.muted) return;
  await playFile(path.resolve(APP, file), volume).done;
}

export function onMuteLine(line: string) {
  if (line !== '/mute' && line !== '/unmute') return false;

  tell({ muted: line === '/mute' });
  console.log(live.muted ? 'Sounds are off on this computer. Pop-ups still show.' : 'Sounds are on.');
  return true;
}