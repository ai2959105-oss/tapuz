import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** Error with a Hebrew message meant for the user, plus optional raw detail for the log. */
export class UserError extends Error {
  constructor(
    message: string,
    public detail?: string,
  ) {
    super(message);
  }
}

/** Kill a process and all of its children (yt-dlp's PyInstaller bootloader, ffmpeg, …). */
export function killTree(proc: ChildProcess): void {
  if (proc.pid == null || proc.exitCode !== null || proc.signalCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
  } else {
    proc.kill('SIGKILL');
  }
}

/**
 * A path in `dir` named `base + ext` that doesn't exist yet: "name.mp4", "name (2).mp4", …
 * Pass `taken` when reserving several names before any of them is written.
 */
export function uniquePath(dir: string, base: string, ext: string, taken?: Set<string>): string {
  let candidate = path.join(dir, base + ext);
  for (let i = 2; fs.existsSync(candidate) || taken?.has(candidate.toLowerCase()); i++) {
    candidate = path.join(dir, `${base} (${i})${ext}`);
  }
  taken?.add(candidate.toLowerCase());
  return candidate;
}

/** Quote an argument for display in the debug log. */
export const quoteArg = (a: string): string => (/[\s"|;]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);
