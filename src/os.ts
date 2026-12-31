// Everything PushB asks of the computer that differs between macOS, Windows and Linux.
import { execFile, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const WINDOWS = process.platform === 'win32';
export const MAC = process.platform === 'darwin';

// a folder dragged into a Mac terminal comes as my\ folder, on Windows the backslashes are the path
export function typedPath(typed: string) {
  const bare = typed.trim().replace(/^(['"])(.*)\1$/, '$2');
  const unescaped = WINDOWS ? bare : bare.replace(/\\(.)/g, '$1');
  return unescaped.replace(/^~(?=$|[\\/])/, homedir());
}

export function findProgram(name: string) {
  // without a shell, Windows only runs .exe and .com files
  const endings = WINDOWS ? ['.exe', '.com'] : [''];
  for (const folder of (process.env.PATH ?? '').split(path.delimiter)) {
    for (const ending of endings) {
      const file = path.join(folder, name + ending);
      if (folder && existsSync(file)) return file;
    }
  }
  return '';
}

// PowerShell gets the file and volume through its environment, so a file name can't run as a command
const WINDOWS_SOUND = `
Add-Type -AssemblyName PresentationCore
$player = New-Object System.Windows.Media.MediaPlayer
$player.Volume = [double]$env:PUSHB_VOLUME
$player.Open([Uri]$env:PUSHB_SOUND)
$player.Play()
$waited = 0
while (-not $player.NaturalDuration.HasTimeSpan -and $waited -lt 60) { Start-Sleep -Milliseconds 50; $waited++ }
if ($player.NaturalDuration.HasTimeSpan) { Start-Sleep -Milliseconds ([int]($player.NaturalDuration.TimeSpan - $player.Position).TotalMilliseconds + 200) }
else { Start-Sleep -Seconds 9 }
$player.Close()
`;

function linuxPlayer(file: string, volume: number): [string, string[]] | undefined {
  const percent = String(Math.round(volume * 100));
  if (findProgram('ffplay')) return ['ffplay', ['-nodisp', '-autoexit', '-loglevel', 'quiet', '-volume', percent, file]];
  if (findProgram('mpv')) return ['mpv', ['--no-video', '--really-quiet', `--volume=${percent}`, file]];
  if (findProgram('mpg123') && file.endsWith('.mp3')) return ['mpg123', ['-q', '-f', String(Math.round(volume * 32768)), file]];
  return undefined;
}

export type Sound = { done: Promise<void>; stop: () => void };

export function playFile(file: string, volume: number): Sound {
  file = path.resolve(file);
  let child: ChildProcess | undefined;
  const done = new Promise<void>((resolve, reject) => {
    const finish = (err: Error | null) => (err && !child?.killed ? reject(err) : resolve());
    if (MAC) {
      child = execFile('afplay', ['-v', String(volume), file], finish);
    } else if (WINDOWS) {
      child = execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_SOUND], {
        // a file:// address, so a # in a folder name is not read as the end of the path
        env: { ...process.env, PUSHB_SOUND: pathToFileURL(file).href, PUSHB_VOLUME: String(volume) },
        windowsHide: true,
      }, finish);
    } else {
      const player = linuxPlayer(file, volume);
      if (player) child = execFile(player[0], player[1], finish);
      else resolve();
    }
  });
  return { done, stop: () => child?.kill() };
}

// reading the text from argv means a weird commit message can't run as AppleScript
const MAC_NOTE = `on run argv
  display notification (item 3 of argv) with title (item 1 of argv) subtitle (item 2 of argv)
end run`;

// PowerShell's own app id is the one Windows always lets show a notification
const WINDOWS_NOTE = `
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
$toast = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText04)
$lines = $toast.GetElementsByTagName('text')
$lines.Item(0).AppendChild($toast.CreateTextNode($env:PUSHB_TITLE)) > $null
$lines.Item(1).AppendChild($toast.CreateTextNode($env:PUSHB_SUBTITLE)) > $null
$lines.Item(2).AppendChild($toast.CreateTextNode($env:PUSHB_MESSAGE)) > $null
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($toast))
`;

function quietly(file: string, args: string[], env: NodeJS.ProcessEnv = process.env) {
  return new Promise<void>((resolve, reject) => {
    execFile(file, args, { env, windowsHide: true }, (err) => (err ? reject(err) : resolve()));
  });
}

export function showNote(title: string, subtitle: string, message: string) {
  if (MAC) return quietly('osascript', ['-e', MAC_NOTE, title, subtitle, message]);
  if (WINDOWS) {
    const env = { ...process.env, PUSHB_TITLE: title, PUSHB_SUBTITLE: subtitle, PUSHB_MESSAGE: message };
    // a missing pop-up is not worth stopping for, the line is already in the terminal
    return quietly('powershell', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_NOTE], env).catch(() => {});
  }
  if (!findProgram('notify-send')) return Promise.resolve();
  return quietly('notify-send', ['--app-name=PushB', title, `${subtitle}\n${message}`]).catch(() => {});
}

export function openUrl(url: string) {
  if (MAC) return quietly('open', [url]);
  if (WINDOWS) return quietly('rundll32', ['url.dll,FileProtocolHandler', url]);
  return quietly('xdg-open', [url]);
}

// Windows has no process groups to signal, so a program and everything it started are ended together
export function stopAll(child: ChildProcess, now = false) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  if (!WINDOWS) {
    child.kill('SIGTERM');
    return;
  }
  const args = ['/pid', String(child.pid), '/T', '/F'];
  // while PushB is closing there is no later to wait for
  if (now) spawnSync('taskkill', args, { windowsHide: true });
  else execFile('taskkill', args, { windowsHide: true }, () => {});
}
