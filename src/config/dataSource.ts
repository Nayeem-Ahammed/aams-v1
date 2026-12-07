export type DataSourceMode = 'local' | 'api';

// Step B7: Auth, session, applicant profile, notifications, public reference reads
// (cycles, programs, notices), document handling/exceptions, payments/admin payments,
// exam centers/rooms, admit cards, and seat plans use the API when VITE_DATA_SOURCE="api".
// Other services (applications, results, reports) stay on localStorage until later steps.
export const DATA_SOURCE: DataSourceMode =
  import.meta.env.VITE_DATA_SOURCE === 'api' ? 'api' : 'local';

export function isApiMode(): boolean {
  return DATA_SOURCE === 'api';
}
