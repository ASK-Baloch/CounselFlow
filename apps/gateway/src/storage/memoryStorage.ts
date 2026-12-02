import type { DocumentStorage, PresignedUpload, StoredObject } from './documentStorage.js';

/**
 * In-memory storage for tests and the E2E server (Phase 2 D14). `put` stands in for the browser's
 * direct upload to the presigned URL.
 */
export class MemoryDocumentStorage implements DocumentStorage {
  private readonly objects = new Map<string, Uint8Array>();
  /** Every key a presigned upload was issued for, with the signed limits. */
  readonly issuedUploads = new Map<string, { contentType: string; contentLength: number }>();

  constructor(private readonly baseUrl = 'https://storage.invalid') {}

  put(key: string, bytes: Uint8Array): void {
    this.objects.set(key, bytes);
  }

  has(key: string): boolean {
    return this.objects.has(key);
  }

  get size(): number {
    return this.objects.size;
  }

  async presignUpload(
    key: string,
    options: { contentType: string; contentLength: number; expiresInSeconds: number },
  ): Promise<PresignedUpload> {
    this.issuedUploads.set(key, {
      contentType: options.contentType,
      contentLength: options.contentLength,
    });
    return {
      url: `${this.baseUrl}/upload/${encodeURIComponent(key)}`,
      headers: { 'Content-Type': options.contentType },
      expiresAt: new Date(Date.now() + options.expiresInSeconds * 1000),
    };
  }

  async presignDownload(key: string, expiresInSeconds: number): Promise<string> {
    return `${this.baseUrl}/download/${encodeURIComponent(key)}?expires=${expiresInSeconds}`;
  }

  async head(key: string): Promise<StoredObject | null> {
    const bytes = this.objects.get(key);
    return bytes ? { sizeBytes: bytes.byteLength } : null;
  }

  async readPrefix(key: string, byteCount: number): Promise<Uint8Array> {
    return (this.objects.get(key) ?? new Uint8Array()).slice(0, byteCount);
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }
}
