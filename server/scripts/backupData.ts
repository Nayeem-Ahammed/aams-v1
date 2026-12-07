import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.ts';
import { ensureDir, fileExists } from '../utils/atomicFile.ts';

const BACKUP_ROOT = path.resolve(process.cwd(), 'server/backup');
const BACKUP_DATA_DIR = path.join(BACKUP_ROOT, 'data');
const BACKUP_UPLOAD_DIR = path.join(BACKUP_ROOT, 'uploads');

async function copyDirectoryContents(src: string, dest: string): Promise<number> {
  if (!(await fileExists(src))) {
    await ensureDir(dest);
    return 0;
  }

  await ensureDir(dest);
  const entries = await fs.readdir(src, { withFileTypes: true });
  let count = 0;

  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      count += await copyDirectoryContents(srcPath, destPath);
    } else if (entry.isFile()) {
      await fs.copyFile(srcPath, destPath);
      count += 1;
    }
  }
  return count;
}

async function run(): Promise<void> {
  const mode = process.argv[2];

  if (mode === 'backup') {
    const dataCount = await copyDirectoryContents(env.DATA_DIR, BACKUP_DATA_DIR);
    const uploadCount = await copyDirectoryContents(env.UPLOAD_DIR, BACKUP_UPLOAD_DIR);
    console.log(
      `Backup complete -> ${BACKUP_ROOT} (${dataCount} data file(s), ${uploadCount} upload file(s)).`
    );
    return;
  }

  if (mode === 'restore') {
    if (!(await fileExists(BACKUP_ROOT))) {
      console.error(`No backup folder found at ${BACKUP_ROOT}. Run "npm run backup:data" first.`);
      process.exit(1);
    }
    const dataCount = await copyDirectoryContents(BACKUP_DATA_DIR, env.DATA_DIR);
    const uploadCount = await copyDirectoryContents(BACKUP_UPLOAD_DIR, env.UPLOAD_DIR);
    console.log(
      `Restore complete -> ${env.DATA_DIR} & ${env.UPLOAD_DIR} (${dataCount} data file(s), ${uploadCount} upload file(s)).`
    );
    return;
  }

  console.error('Usage: tsx server/scripts/backupData.ts <backup|restore>');
  process.exit(1);
}

run().catch((err) => {
  console.error('Backup/restore command failed:', err);
  process.exit(1);
});
