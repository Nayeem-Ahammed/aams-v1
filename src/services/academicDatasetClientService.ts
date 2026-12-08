import type {
  AcademicConfirmImportResponse,
  AcademicDatasetInput,
  AcademicGroup,
  AcademicImportHistoryEntry,
  AcademicStatsSummary,
  AcademicValidationPreviewResponse,
  AcademicVerifyInput,
  AcademicVerifyResponse,
  ApplicantVerificationRecord,
  PublicProgram,
  StoredAcademicDatasetRecord,
} from '../data/types';
import { apiRequest, uploadMultipart } from '../lib/apiClient';

export interface AcademicDatasetRecordsPage {
  records: StoredAcademicDatasetRecord[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface AcademicImportHistoryPage {
  history: AcademicImportHistoryEntry[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface EvaluatedEligibilityUnit {
  program: PublicProgram;
  eligible: boolean;
  reasons: string[];
}

export interface BackendEligibilityEvaluationResult {
  verified: boolean;
  verification: ApplicantVerificationRecord | null;
  cycleId: string | null;
  cycleName: string | null;
  results: EvaluatedEligibilityUnit[];
}

export const SAMPLE_ACADEMIC_DATASET_JSON: AcademicDatasetInput[] = [
  {
    student_id: 'AAMS2026001',
    ssc: {
      board_name: 'Dhaka',
      roll: '100137',
      gpa: 5.0,
    },
    hsc: {
      board_name: 'Cumilla',
      roll: '200173',
      gpa: 5.0,
    },
  },
  {
    student_id: 'AAMS2026002',
    ssc: {
      board_name: 'Chattogram',
      roll: '100138',
      gpa: 4.5,
    },
    hsc: {
      board_name: 'Dhaka',
      roll: '200174',
      gpa: 4.2,
    },
  },
  {
    student_id: 'AAMS2026003',
    ssc: {
      board_name: 'Rajshahi',
      roll: '100139',
      gpa: 3.85,
    },
    hsc: {
      board_name: 'Sylhet',
      roll: '200175',
      gpa: 3.75,
    },
  },
];

export const academicDatasetClientService = {
  async validateJsonFile(
    file: File,
    onProgress?: (percent: number) => void
  ): Promise<AcademicValidationPreviewResponse> {
    const formData = new FormData();
    formData.append('file', file);
    return uploadMultipart<AcademicValidationPreviewResponse>(
      '/api/admin/academic-data/validate',
      formData,
      { onProgress }
    );
  },

  async confirmImport(previewToken: string): Promise<AcademicConfirmImportResponse> {
    return apiRequest<AcademicConfirmImportResponse>('/api/admin/academic-data/confirm', {
      method: 'POST',
      body: JSON.stringify({ previewToken }),
    });
  },

  async cancelPreview(previewToken: string): Promise<void> {
    await apiRequest<void>(
      `/api/admin/academic-data/preview/${encodeURIComponent(previewToken)}`,
      { method: 'DELETE' }
    );
  },

  async getStats(): Promise<AcademicStatsSummary> {
    return apiRequest<AcademicStatsSummary>('/api/admin/academic-data/stats');
  },

  async listRecords(params: {
    page?: number;
    limit?: number;
    search?: string;
    board?: string;
  }): Promise<AcademicDatasetRecordsPage> {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.search?.trim()) qs.set('search', params.search.trim());
    if (params.board?.trim()) qs.set('board', params.board.trim());
    const query = qs.toString();
    return apiRequest<AcademicDatasetRecordsPage>(
      query ? `/api/admin/academic-data/records?${query}` : '/api/admin/academic-data/records'
    );
  },

  async listImportHistory(params: {
    page?: number;
    limit?: number;
  }): Promise<AcademicImportHistoryPage> {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    const query = qs.toString();
    return apiRequest<AcademicImportHistoryPage>(
      query ? `/api/admin/academic-data/history?${query}` : '/api/admin/academic-data/history'
    );
  },

  async getMyVerification(): Promise<ApplicantVerificationRecord | null> {
    const res = await apiRequest<{ verification: ApplicantVerificationRecord | null }>(
      '/api/applicant/academic-verification'
    );
    return res.verification;
  },

  async verifyMyAcademicDetails(input: AcademicVerifyInput): Promise<AcademicVerifyResponse> {
    return apiRequest<AcademicVerifyResponse>('/api/applicant/academic-verification/verify', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async evaluateMyEligibility(params?: {
    cycleId?: string;
    hscGroup?: AcademicGroup;
  }): Promise<BackendEligibilityEvaluationResult> {
    return apiRequest<BackendEligibilityEvaluationResult>('/api/applicant/eligibility/evaluate', {
      method: 'POST',
      body: JSON.stringify(params ?? {}),
    });
  },

  async verifyAndEvaluatePublic(
    input: AcademicVerifyInput & { cycleId?: string }
  ): Promise<BackendEligibilityEvaluationResult> {
    return apiRequest<BackendEligibilityEvaluationResult>('/api/eligibility/verify', {
      method: 'POST',
      skipUnauthorizedHandler: true,
      body: JSON.stringify(input),
    });
  },
};
