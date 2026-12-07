import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function ensureDir(dirPath: string): Promise<void> {
  await fs.mkdir(dirPath, { recursive: true });
}

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

// Writes content to a temporary file in the same directory, then atomically renames it.
export async function atomicWriteFile(
  filePath: string,
  content: string | Buffer
): Promise<void> {
  const dir = path.dirname(filePath);
  await ensureDir(dir);

  const tempPath = `${filePath}.tmp.${process.pid}.${crypto.randomUUID()}`;
  try {
    if (typeof content === 'string') {
      await fs.writeFile(tempPath, content, 'utf8');
    } else {
      await fs.writeFile(tempPath, content);
    }
    await fs.rename(tempPath, filePath);
  } catch (error) {
    try {
      if (await fileExists(tempPath)) {
        await fs.unlink(tempPath);
      }
    } catch {
      // Ignore cleanup failure when reporting primary write error
    }
    throw error;
  }
}

export async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === 'ENOENT') {
      return fallback;
    }
    throw error;
  }
}
