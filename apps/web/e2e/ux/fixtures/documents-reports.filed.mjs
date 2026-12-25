import documentsReports from './documents-reports.mjs'
/** What is only kept: the reports, and the other registers beside them. */
export default { ...documentsReports, route: '/documents-reports?view=filed' }
