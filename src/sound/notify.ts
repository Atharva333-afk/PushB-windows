import { showNote } from '../os.js';

export async function notify(title: string, subtitle: string, message: string) {
  // names and commit messages come from other people, so drop control characters
  const clean = (text: string) => text.replace(/\p{Cc}/gu, '');
  const time = new Date().toLocaleTimeString();
  console.log(`\n${time}  ${clean(title)}\n  ${clean(subtitle)}\n  ${clean(message)}`);

  await showNote(title, subtitle, message);
}