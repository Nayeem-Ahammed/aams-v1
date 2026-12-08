export type DataSourceMode = 'local' | 'api';

// Step B8: Auth, session, applicant profile, notifications, public reference reads
// (cycles, programs, notices), document handling/exceptions, payments/admin payments,
// exam centers/rooms, admit cards, seat plans, result settings, marks, and results
// use the API when VITE_DATA_SOURCE="api".
// Other services (applications, admin dashboard/reports/cycles CRUD) stay on localStorage until B9.
export const DATA_SOURCE: DataSourceMode =
  (import.meta as { env?: { VITE_DATA_SOURCE?: string } }).env?.VITE_DATA_SOURCE === 'api'
    ? 'api'
    : 'local';

export function isApiMode(): boolean {
  return DATA_SOURCE === 'api';
}
