/**
 * ADR-008: the gateway's only view of object storage. Routes and jobs depend on this interface,
 * so R2 (production) and the in-memory fake (tests) are interchangeable.
 */
export interface PresignedUpload {
  url: string;
  /** Headers the client must send with the PUT exactly as given (they are signed). */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface StoredObject {
  sizeBytes: number;
}

export interface DocumentStorage {
  presignUpload(
    key: string,
    options: { contentType: string; contentLength: number; expiresInSeconds: number },
  ): Promise<PresignedUpload>;
  presignDownload(key: string, expiresInSeconds: number): Promise<string>;
  /** Size of the stored object, or null if nothing was uploaded under the key. */
  head(key: string): Promise<StoredObject | null>;
  /** The first `byteCount` bytes (a ranged GET), used for the `%PDF-` magic-byte check. */
  readPrefix(key: string, byteCount: number): Promise<Uint8Array>;
  /** Deleting a missing key is not an error (idempotent cleanup). */
  delete(key: string): Promise<void>;
}

// D12: no user input ever appears in an object key.
export function documentObjectKey(workspaceId: string, documentId: string): string {
  return `workspaces/${workspaceId}/documents/${documentId}.pdf`;
}
