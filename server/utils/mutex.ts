import { AsyncLocalStorage } from 'node:async_hooks';

// Simple in-process async mutex manager keyed by resource name.
// Tasks sharing a key run sequentially; tasks with disjoint keys run in parallel.
// Re-entrant calls within the same async execution chain skip re-acquiring keys they already hold.

const activeQueues = new Map<string, Promise<void>>();
const heldLocksStorage = new AsyncLocalStorage<Set<string>>();

async function acquireSingleLock(key: string): Promise<() => void> {
  const previousTail = activeQueues.get(key) ?? Promise.resolve();

  let releaseCurrent!: () => void;
  const currentGate = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });

  const nextTail = previousTail.then(() => currentGate);
  activeQueues.set(key, nextTail);

  await previousTail;

  return () => {
    releaseCurrent();
    if (activeQueues.get(key) === nextTail) {
      activeQueues.delete(key);
    }
  };
}

export async function withTransactionLock<T>(
  keys: string | string[],
  fn: () => Promise<T>
): Promise<T> {
  const alreadyHeld = heldLocksStorage.getStore() ?? new Set<string>();
  const rawList = Array.isArray(keys) ? keys : [keys];

  // Sort unique unheld keys alphabetically to prevent cross-key deadlocks
  const keysToAcquire = Array.from(
    new Set(rawList.filter((key) => Boolean(key) && !alreadyHeld.has(key)))
  ).sort();

  if (keysToAcquire.length === 0) {
    return fn();
  }

  const releases: Array<() => void> = [];
  const nextHeld = new Set(alreadyHeld);
  for (const key of keysToAcquire) {
    nextHeld.add(key);
  }

  try {
    for (const key of keysToAcquire) {
      const release = await acquireSingleLock(key);
      releases.push(release);
    }
    return await heldLocksStorage.run(nextHeld, fn);
  } finally {
    for (let i = releases.length - 1; i >= 0; i -= 1) {
      releases[i]();
    }
  }
}
