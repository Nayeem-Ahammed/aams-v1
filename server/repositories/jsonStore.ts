import fs from 'node:fs/promises';
import path from 'node:path';
import { conflict, notFound } from '../utils/AppError.ts';
import { atomicWriteFile, ensureDir, fileExists, readJsonFile } from '../utils/atomicFile.ts';
import { withTransactionLock } from '../utils/mutex.ts';

export interface EntityRecord {
  id: string;
}

export interface InsertOptions<T> {
  uniqueCheck?: (existing: T[]) => void;
}

export interface ICollectionRepository<T extends EntityRecord> {
  list(): Promise<T[]>;
  getById(id: string): Promise<T | null>;
  find(predicate: (item: T) => boolean): Promise<T[]>;
  insert(item: T, options?: InsertOptions<T>): Promise<T>;
  update(id: string, patchOrFn: Partial<T> | ((current: T) => T)): Promise<T>;
  remove(id: string): Promise<boolean>;
}

export interface IDataStore {
  collection<T extends EntityRecord>(name: string): ICollectionRepository<T>;
  withSnapshotRollback<R>(collectionNames: string[], fn: () => Promise<R>): Promise<R>;
}

const VALID_COLLECTION_NAME = /^[a-zA-Z0-9_-]+$/;

function assertValidCollectionName(name: string): void {
  if (!VALID_COLLECTION_NAME.test(name)) {
    throw new Error(`Invalid collection name: "${name}"`);
  }
}

export class JsonCollectionRepository<T extends EntityRecord>
  implements ICollectionRepository<T>
{
  private readonly filePath: string;
  private readonly lockKey: string;

  constructor(dataDir: string, collectionName: string) {
    assertValidCollectionName(collectionName);
    this.filePath = path.join(dataDir, `${collectionName}.json`);
    this.lockKey = `store:${dataDir}:${collectionName}`;
  }

  async list(): Promise<T[]> {
    const items = await readJsonFile<T[]>(this.filePath, []);
    return structuredClone(items);
  }

  async getById(id: string): Promise<T | null> {
    const items = await readJsonFile<T[]>(this.filePath, []);
    const found = items.find((item) => item.id === id);
    return found ? structuredClone(found) : null;
  }

  async find(predicate: (item: T) => boolean): Promise<T[]> {
    const items = await readJsonFile<T[]>(this.filePath, []);
    return structuredClone(items.filter(predicate));
  }

  async insert(item: T, options?: InsertOptions<T>): Promise<T> {
    return withTransactionLock(this.lockKey, async () => {
      const items = await readJsonFile<T[]>(this.filePath, []);
      if (items.some((existing) => existing.id === item.id)) {
        throw conflict(`Record with id "${item.id}" already exists.`);
      }
      if (options?.uniqueCheck) {
        options.uniqueCheck(items);
      }
      const nextItem = structuredClone(item);
      items.push(nextItem);
      await atomicWriteFile(this.filePath, JSON.stringify(items, null, 2));
      return structuredClone(nextItem);
    });
  }

  async update(id: string, patchOrFn: Partial<T> | ((current: T) => T)): Promise<T> {
    return withTransactionLock(this.lockKey, async () => {
      const items = await readJsonFile<T[]>(this.filePath, []);
      const idx = items.findIndex((existing) => existing.id === id);
      if (idx === -1) {
        throw notFound(`Record "${id}" not found.`);
      }

      const current = structuredClone(items[idx]);
      const updated =
        typeof patchOrFn === 'function'
          ? patchOrFn(current)
          : { ...current, ...patchOrFn, id: current.id };
      updated.id = current.id;

      items[idx] = structuredClone(updated);
      await atomicWriteFile(this.filePath, JSON.stringify(items, null, 2));
      return structuredClone(updated);
    });
  }

  async remove(id: string): Promise<boolean> {
    return withTransactionLock(this.lockKey, async () => {
      const items = await readJsonFile<T[]>(this.filePath, []);
      const next = items.filter((existing) => existing.id !== id);
      if (next.length === items.length) {
        return false;
      }
      await atomicWriteFile(this.filePath, JSON.stringify(next, null, 2));
      return true;
    });
  }
}

export class JsonStore implements IDataStore {
  public readonly dataDir: string;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
  }

  collection<T extends EntityRecord>(name: string): ICollectionRepository<T> {
    return new JsonCollectionRepository<T>(this.dataDir, name);
  }

  async withSnapshotRollback<R>(
    collectionNames: string[],
    fn: () => Promise<R>
  ): Promise<R> {
    const uniqueNames = Array.from(new Set(collectionNames)).sort();
    for (const name of uniqueNames) {
      assertValidCollectionName(name);
    }

    const lockKeys = uniqueNames.map((name) => `store:${this.dataDir}:${name}`);

    return withTransactionLock(lockKeys, async () => {
      await ensureDir(this.dataDir);
      const snapshots: Array<{ filePath: string; existed: boolean; raw: string | null }> = [];

      for (const name of uniqueNames) {
        const filePath = path.join(this.dataDir, `${name}.json`);
        const existed = await fileExists(filePath);
        const raw = existed ? await fs.readFile(filePath, 'utf8') : null;
        snapshots.push({ filePath, existed, raw });
      }

      try {
        return await fn();
      } catch (error) {
        for (const snap of snapshots) {
          if (snap.existed && snap.raw !== null) {
            await atomicWriteFile(snap.filePath, snap.raw);
          } else if (!snap.existed && (await fileExists(snap.filePath))) {
            await fs.unlink(snap.filePath);
          }
        }
        throw error;
      }
    });
  }
}
