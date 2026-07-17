export type SignedUploadRequest =
  | {
      bucket: string;
      kind: "supabase";
      storagePath: string;
      token: string;
    }
  | {
      kind: "url";
      storagePath: string;
      uploadUrl: string;
    };

export type StorageObject = {
  etag?: string;
  key: string;
  sizeBytes: number;
};

export type StorageProvider = {
  createSignedDownloadUrl(input: {
    bucket: string;
    expiresIn: number;
    key: string;
  }): Promise<string>;
  createSignedUploadRequest(input: {
    bucket: string;
    contentType?: string | null;
    expiresIn: number;
    key: string;
  }): Promise<SignedUploadRequest>;
};

export type StorageProviderName = "cos" | "supabase";
