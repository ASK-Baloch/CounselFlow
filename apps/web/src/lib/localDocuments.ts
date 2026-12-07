// Phase 2 plan D13: documents now live in the workspace (R2 + MongoDB), not in the browser.
// Earlier builds kept uploaded PDFs in this IndexedDB database; logout still deletes it so no
// document from those builds stays behind on a shared computer (UC-03).
const LEGACY_DB_NAME = 'counselflow-local-documents';

/** UC-03: removes PDFs that earlier builds stored in this browser. */
export function clearLocalDocuments(): Promise<void> {
  if (typeof indexedDB === 'undefined') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(LEGACY_DB_NAME);
    request.onsuccess = () => resolve();
    // Another tab still holds the database open; it is deleted once that tab lets go.
    request.onblocked = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('Could not clear local documents.'));
  });
}
