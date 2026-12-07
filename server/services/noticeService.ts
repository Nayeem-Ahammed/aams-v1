import type { Notice } from '../../src/data/types.ts';
import type { ServerRepositories } from '../repositories/index.ts';

export type PublicNotice = Pick<
  Notice,
  | 'id'
  | 'cycleId'
  | 'title'
  | 'summary'
  | 'category'
  | 'publishedDate'
  | 'pdfLabel'
  | 'attachmentFileName'
>;

function toPublicNotice(notice: Notice): PublicNotice {
  return {
    id: notice.id,
    cycleId: notice.cycleId,
    title: notice.title,
    ...(notice.summary !== undefined ? { summary: notice.summary } : {}),
    ...(notice.category !== undefined ? { category: notice.category } : {}),
    publishedDate: notice.publishedDate,
    pdfLabel: notice.pdfLabel,
    ...(notice.attachmentFileName !== undefined
      ? { attachmentFileName: notice.attachmentFileName }
      : {}),
  };
}

export const serverNoticeService = {
  async getPublicNotices(
    repos: ServerRepositories,
    cycleId?: string
  ): Promise<PublicNotice[]> {
    const trimmedCycleId = cycleId?.trim();
    const notices = await repos.notices.find((n) => {
      if (n.isActive === false) return false;
      if (trimmedCycleId && n.cycleId !== trimmedCycleId) return false;
      return true;
    });

    notices.sort((a, b) => b.publishedDate.localeCompare(a.publishedDate));
    return notices.map(toPublicNotice);
  },
};
