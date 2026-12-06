export function documentWorkPath(caseId: string, workId: string): string {
  return '/cases/' + encodeURIComponent(caseId) + '/work/' + encodeURIComponent(workId);
}

export function documentEditorPath(caseId: string, workId: string, documentId: string): string {
  return documentWorkPath(caseId, workId) + '/documents/' + encodeURIComponent(documentId);
}

export function documentRefillPath(caseId: string, documentId: string): string {
  return (
    '/cases/' +
    encodeURIComponent(caseId) +
    '/documents/' +
    encodeURIComponent(documentId) +
    '/refill'
  );
}
