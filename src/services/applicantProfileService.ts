import { isApiMode } from '../config/dataSource';
import {
  AAMS_STORAGE_KEYS,
  commitCollectionsAtomically,
  getCollection,
  initializeSeedData,
  simulatedDelay,
} from '../data/store';
import type { Applicant, ApplicationFormData, PublicUser, User } from '../data/types';
import { apiRequest } from '../lib/apiClient';
import { assertApplicantOwnership, assertUserOwnership } from './ownership';

export interface ApplicantProfileView {
  user: User;
  applicant: Applicant;
}

export interface ProfileUpdateInput extends Partial<ApplicationFormData> {
  fullName?: string;
  profilePhotoDataUrl?: string;
}

export const applicantProfileService = {
  async getApplicantByUserId(userId: string): Promise<Applicant | null> {
    if (isApiMode()) {
      try {
        const res = await apiRequest<{ user: PublicUser; applicant: Applicant }>(
          '/api/applicant/profile'
        );
        return res.applicant;
      } catch {
        return null;
      }
    }

    initializeSeedData();
    await simulatedDelay(50);
    assertUserOwnership(userId);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    return applicants.find((a) => a.userId === userId) ?? null;
  },

  async getMyProfile(applicantId: string): Promise<ApplicantProfileView | null> {
    if (isApiMode()) {
      try {
        const res = await apiRequest<{ user: PublicUser; applicant: Applicant }>(
          '/api/applicant/profile'
        );
        return {
          user: res.user as User,
          applicant: res.applicant,
        };
      } catch {
        return null;
      }
    }

    initializeSeedData();
    await simulatedDelay(70);
    assertApplicantOwnership(applicantId);
    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const applicant = applicants.find((a) => a.id === applicantId);
    if (!applicant) return null;
    const user = users.find((u) => u.id === applicant.userId);
    if (!user) return null;
    return { user, applicant };
  },

  async saveAccountIdentity(
    applicantId: string,
    data: { fullName?: string; profilePhotoDataUrl?: string }
  ): Promise<ApplicantProfileView> {
    if (isApiMode()) {
      const res = await apiRequest<{ user: PublicUser; applicant: Applicant }>(
        '/api/applicant/profile',
        {
          method: 'PUT',
          body: JSON.stringify(data),
        }
      );
      return {
        user: res.user as User,
        applicant: res.applicant,
      };
    }

    initializeSeedData();
    await simulatedDelay(90);
    assertApplicantOwnership(applicantId);

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const existing = applicants.find((a) => a.id === applicantId);
    if (!existing) {
      throw new Error('Applicant profile not found.');
    }

    const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
    const existingUser = users.find((u) => u.id === existing.userId);
    if (!existingUser) {
      throw new Error('User account not found.');
    }

    let updatedUser = existingUser;
    const writes: Array<{ key: string; value: unknown[] }> = [];
    if (data.fullName !== undefined) {
      const trimmedName = data.fullName.trim();
      if (trimmedName.length < 3) {
        throw new Error('Full name must be at least 3 characters.');
      }
      if (trimmedName.length > 100) {
        throw new Error('Full name cannot exceed 100 characters.');
      }
      updatedUser = { ...existingUser, fullName: trimmedName };
      writes.push({
        key: AAMS_STORAGE_KEYS.USERS,
        value: users.map((u) => (u.id === updatedUser.id ? updatedUser : u)),
      });
    }

    const nextPhoto =
      data.profilePhotoDataUrl === undefined
        ? existing.profilePhotoDataUrl
        : data.profilePhotoDataUrl === ''
          ? undefined
          : data.profilePhotoDataUrl;

    const updatedApplicant: Applicant = {
      ...existing,
      profilePhotoDataUrl: nextPhoto,
    };

    writes.push({
      key: AAMS_STORAGE_KEYS.APPLICANTS,
      value: applicants.map((a) => (a.id === applicantId ? updatedApplicant : a)),
    });
    await commitCollectionsAtomically(writes);

    return { user: updatedUser, applicant: updatedApplicant };
  },

  async saveMyProfile(applicantId: string, data: ProfileUpdateInput): Promise<Applicant> {
    if (isApiMode()) {
      const res = await apiRequest<{ user?: PublicUser; applicant: Applicant }>(
        '/api/applicant/profile',
        {
          method: 'PUT',
          body: JSON.stringify(data),
        }
      );
      return res.applicant;
    }

    initializeSeedData();
    await simulatedDelay(90);
    assertApplicantOwnership(applicantId);

    const applicants = getCollection<Applicant>(AAMS_STORAGE_KEYS.APPLICANTS);
    const existing = applicants.find((a) => a.id === applicantId);
    if (!existing) {
      throw new Error('Applicant profile not found.');
    }

    const writes: Array<{ key: string; value: unknown[] }> = [];
    if (data.fullName !== undefined) {
      const trimmedName = data.fullName.trim();
      if (trimmedName.length < 3 || trimmedName.length > 100) {
        throw new Error('Full name must be between 3 and 100 characters.');
      }
      const users = getCollection<User>(AAMS_STORAGE_KEYS.USERS);
      writes.push({
        key: AAMS_STORAGE_KEYS.USERS,
        value: users.map((u) =>
          u.id === existing.userId ? { ...u, fullName: trimmedName } : u
        ),
      });
    }

    const nextPhoto =
      data.profilePhotoDataUrl === undefined
        ? existing.profilePhotoDataUrl
        : data.profilePhotoDataUrl === ''
          ? undefined
          : data.profilePhotoDataUrl;

    const updated: Applicant = {
      ...existing,
      profilePhotoDataUrl: nextPhoto,
      dateOfBirth: data.dateOfBirth ?? existing.dateOfBirth,
      gender: data.gender ?? existing.gender,
      nationality: data.nationality ?? existing.nationality,
      religion: data.religion ?? existing.religion,
      bloodGroup: data.bloodGroup ?? existing.bloodGroup,
      fatherName: data.fatherName ?? existing.fatherName,
      motherName: data.motherName ?? existing.motherName,
      guardianPhone: data.guardianPhone ?? existing.guardianPhone,
      guardianOccupation: data.guardianOccupation ?? existing.guardianOccupation,
      guardianName:
        data.fatherName?.trim() ||
        data.motherName?.trim() ||
        existing.guardianName,
      presentAddress: data.presentAddress ?? existing.presentAddress,
      permanentAddress: data.sameAsPresentAddress
        ? (data.presentAddress ?? existing.presentAddress ?? existing.permanentAddress)
        : (data.permanentAddress ?? existing.permanentAddress),
      sameAsPresentAddress: data.sameAsPresentAddress ?? existing.sameAsPresentAddress,
      district: data.district ?? existing.district,
      address: data.presentAddress?.trim() || existing.address,
      quota: data.quota ?? existing.quota,
    };

    const next = applicants.map((a) => (a.id === applicantId ? updated : a));
    writes.push({ key: AAMS_STORAGE_KEYS.APPLICANTS, value: next });
    await commitCollectionsAtomically(writes);
    return updated;
  },
};
