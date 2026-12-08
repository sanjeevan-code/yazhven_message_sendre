export interface StoredFileResult {
  storageKey: string;
  url: string;
  sizeBytes: number;
  mimeType: string;
  fileName: string;
}

export interface MediaStorageProvider {
  readonly name: string;
  saveFile(params: {
    buffer: Buffer;
    originalFileName: string;
    mimeType: string;
  }): Promise<StoredFileResult>;
  deleteFile(storageKey: string): Promise<void>;
}
