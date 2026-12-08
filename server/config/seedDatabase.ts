import bcrypt from 'bcryptjs';
import {
  SEED_CYCLES,
  SEED_EXAM_CENTERS,
  SEED_EXAM_ROOMS,
  SEED_NOTICES,
  SEED_PROGRAMS,
} from '../../src/data/seed.ts';
import type { User } from '../../src/data/types.ts';
import type { AppEnv } from './env.ts';
import type { ICollectionRepository, EntityRecord } from '../repositories/jsonStore.ts';
import type { ServerRepositories } from '../repositories/index.ts';
import { withTransactionLock } from '../utils/mutex.ts';

async function seedMissingItems<T extends EntityRecord>(
  repo: ICollectionRepository<T>,
  items: T[]
): Promise<void> {
  for (const item of items) {
    const existing = await repo.getById(item.id);
    if (!existing) {
      await repo.insert(item);
    }
  }
}

export async function seedDatabase(
  repos: ServerRepositories,
  appEnv: AppEnv
): Promise<void> {
  const adminEmail = (
    appEnv.ADMIN_SEED_EMAIL.trim() ||
    (appEnv.NODE_ENV !== 'production' ? 'admin@aams.test' : '')
  ).toLowerCase();
  const adminPassword =
    appEnv.ADMIN_SEED_PASSWORD || (appEnv.NODE_ENV !== 'production' ? 'admin' : '');

  if (appEnv.NODE_ENV === 'production' && (!adminEmail || !adminPassword)) {
    throw new Error(
      'ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD must be configured in production.'
    );
  }

  await withTransactionLock(`seed:${repos.store instanceof Object ? 'db' : 'db'}`, async () => {
    if (adminEmail && adminPassword) {
      const existingAdminById = await repos.users.getById('usr_admin_1');
      const existingUsers = await repos.users.find(
        (u) => u.email.trim().toLowerCase() === adminEmail
      );
      if (!existingAdminById && existingUsers.length === 0) {
        const passwordHash = await bcrypt.hash(adminPassword, 10);
        const adminUser: User = {
          id: 'usr_admin_1',
          email: adminEmail,
          passwordHash,
          role: 'ADMIN',
          fullName: 'Admission Portal Administrator',
          phone: '+880-1700-000001',
          isActive: true,
          createdAt: '2026-12-01T09:00:00.000Z',
        };
        await repos.users.insert(adminUser);
      } else if (
        existingAdminById &&
        !appEnv.ADMIN_SEED_EMAIL.trim() &&
        appEnv.NODE_ENV !== 'production' &&
        existingAdminById.email.trim().toLowerCase() !== adminEmail
      ) {
        const passwordHash = await bcrypt.hash(adminPassword, 10);
        await repos.users.update(existingAdminById.id, {
          email: adminEmail,
          passwordHash,
        });
      }
    } else if (appEnv.NODE_ENV !== 'test') {
      console.warn(
        'ADMIN_SEED_EMAIL or ADMIN_SEED_PASSWORD is not set; skipping initial admin account seed.'
      );
    }

    // Seed shared reference data idempotently (no demo applicant on server)
    await seedMissingItems(repos.cycles, SEED_CYCLES);
    await seedMissingItems(repos.programs, SEED_PROGRAMS);
    await seedMissingItems(repos.examCenters, SEED_EXAM_CENTERS);
    await seedMissingItems(repos.examRooms, SEED_EXAM_ROOMS);
    await seedMissingItems(repos.notices, SEED_NOTICES);
  });
}
