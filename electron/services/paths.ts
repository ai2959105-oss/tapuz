import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Folder holding external binaries (yt-dlp, ffmpeg, ffprobe, optional deno).
 * Dev: <project>/bin. Packaged: <resources>/bin (copied by electron-builder extraResources).
 * Compiled location of this file is dist-electron/services/paths.js.
 */
export const BIN_DIR = app.isPackaged
  ? path.join(process.resourcesPath, 'bin')
  : path.join(__dirname, '..', '..', 'bin');

export const binPath = (name: string): string => path.join(BIN_DIR, name);

export const hasBin = (name: string): boolean => fs.existsSync(binPath(name));

/** Default download folder: Downloads\תפוז */
export const defaultOutputDir = (): string => path.join(app.getPath('downloads'), 'תפוז');
