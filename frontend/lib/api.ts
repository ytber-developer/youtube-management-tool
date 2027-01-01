import { API_BASE_URL, API_ENDPOINTS, buildApiUrl } from './constants';

// Types
export interface WatchVideoRequest {
  videoUrl: string;
  tabs?: number;
  duration?: number;
  useAccounts?: boolean;
  humanBehavior?: boolean;
  randomDuration?: boolean;
  autoSubscribe?: boolean;
  autoComment?: boolean;
  autoLike?: boolean;
  batchSize?: number;
}

export interface WatchVideoResponse {
  success: boolean;
  message: string;
  data?: any[];
  summary?: {
    total: number;
    success: number;
    failed: number;
    videoUrl: string;
    duration: number;
  };
}

export interface Account {
  id: number;
  email: string;
  channelName?: string;
  channelLink?: string;
  isAuthenticator?: boolean;
  isCreateChannel?: boolean;
  isUploadAvatar?: boolean;
  avatarUrl?: string;
  imageName?: string;
  proxyId?: number | null;
}

export interface AccountsResponse {
  success: boolean;
  data: Account[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ImportChannelsResponse {
  success: boolean;
  message: string;
  data?: any;
}

export interface RetryVerifyResponse {
  success: boolean;
  message: string;
  data: {
    id: number;
    email: string;
    channelName?: string;
    channelLink?: string;
    is_authenticator: boolean;
    is_create_channel: boolean;
  };
  error?: string;
}

export interface UploadVideoRequest {
  id?: number;
  email?: string;
  sourceUrl?: string; // Optional when uploading file
  videoFile?: File; // For direct file upload
  title?: string;
  description?: string;
  visibility?: 'public' | 'unlisted' | 'private';
  tags?: string[];
  scheduleDate?: string; // ISO format: '2025-01-27T20:00:00'
}

export interface UploadVideoResponse {
  success: boolean;
  message: string;
  data?: {
    email: string;
    videoUrl: string;
    title: string;
    visibility: string;
    download?: {
      filePath: string;
      title: string;
      description: string;
    };
    upload?: {
      email: string;
      videoUrl: string;
      title: string;
      visibility: string;
    };
  };
  error?: string;
}

export interface BatchUploadVideoItem {
  sourceUrl: string;
  title?: string;
  description?: string;
  visibility?: 'public' | 'unlisted' | 'private';
  tags?: string[];
  scheduleDate?: string;
}

export interface CreateUploadCampaignRequest {
  id?: number;
  email?: string;
  name?: string;
  visibility?: 'public' | 'unlisted' | 'private';
  scheduleDate?: string;
  randomOutro?: boolean; // ghép âm thanh ngẫu nhiên vào cuối video (video sau khi ghép > 3 phút)
  videos: Array<{ sourceUrl: string; title?: string; description?: string; scheduledStartAt?: string }>;
}

export interface UploadCampaignVideo {
  id: number;
  order_index: number;
  title: string | null;
  source_url: string;
  sourceUrl?: string;
  status: 'pending' | 'downloading' | 'uploading' | 'completed' | 'failed' | 'skipped';
  video_url: string | null;
  videoUrl?: string | null;
  error_message: string | null;
  errorMessage?: string | null;
  uploaded_at: string | null;
  scheduled_start_at?: string | null;
  scheduledStartAt?: string | null;
  schedule_date?: string | null;
  scheduleDate?: string | null;
  local_file_path?: string | null;
  localFilePath?: string | null;
}

export interface UploadCampaign {
  id: number;
  name: string;
  email: string;
  status: 'new' | 'running' | 'pending' | 'done';
  scheduled_start_at: string | null;
  total_videos: number;
  completedVideos: number;
  failedVideos: number;
  pendingVideos: number;
  activeVideos: number;
  videos: UploadCampaignVideo[];
  account?: { id: number; email: string; channel_name: string | null };
  createdAt: string;
}

export interface BatchUploadRequest {
  id?: number;
  email?: string;
  videos: BatchUploadVideoItem[];
}

export interface BatchUploadResult {
  index: number;
  sourceUrl: string;
  success: boolean;
  message: string;
  videoUrl?: string;
  error?: string;
}

export interface UploadedVideo {
  id: number;
  account_youtube_id: number;
  email: string;
  video_url: string | null;
  title: string | null;
  source_url: string | null;
  video_visibility: 'public' | 'unlisted' | 'private';
  schedule_date: string | null;
  scheduled_start_at: string | null;
  status: 'pending' | 'downloading' | 'uploading' | 'completed' | 'failed' | 'skipped';
  error_message: string | null;
  uploaded_at: string | null;
  created_at: string;
  updated_at: string;
  account?: { id: number; email: string; channel_name: string | null; channel_link: string | null };
}

export interface UploadedVideosResponse {
  success: boolean;
  data: UploadedVideo[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface BatchUploadResponse {
  success: boolean;
  message: string;
  data?: {
    results: BatchUploadResult[];
    summary: {
      total: number;
      success: number;
      failed: number;
    };
  };
}

// AdSense check result type
export interface AdsenseCheckResult {
  email: string;
  success: boolean;
  status: 'ok' | 'fail';
  message: string;
  screenshotBase64?: string | null;
}

export interface AdsenseCheckResponse {
  success: boolean;
  count: number;
  data: AdsenseCheckResult[];
}

// Helper function for API requests
async function request<T>(endpoint: string, options?: RequestInit): Promise<T> {
  const url = buildApiUrl(endpoint);
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: 'Request failed' }));
    throw new Error(error.message || `HTTP ${response.status}`);
  }

  return response.json();
}

// Watch API
export const watchAPI = {
  // Watch video batch
  watchBatch: (data: WatchVideoRequest): Promise<WatchVideoResponse> => {
    return request<WatchVideoResponse>(API_ENDPOINTS.WATCH.BATCH, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
};

/** Fingerprint trình duyệt cố định của một profile */
export interface AccountFingerprint {
  email: string;
  summary: string;
  createdAt: string;
  screen: { width: number; height: number; pixelRatio: number };
  window: { width: number; height: number };
  hardwareConcurrency: number;
  deviceMemory: number;
  webgl: { vendor: string; renderer: string };
  languages: string[];
  timezone: string | null;
}

// Accounts API
export const accountsAPI = {
  getFingerprint: (id: number): Promise<{ success: boolean; data: AccountFingerprint }> => request(API_ENDPOINTS.ACCOUNTS.FINGERPRINT(id)),
  regenerateFingerprint: (id: number): Promise<{ success: boolean; message: string; data: AccountFingerprint }> =>
    request(API_ENDPOINTS.ACCOUNTS.FINGERPRINT_REGENERATE(id), { method: 'POST' }),
  // Get accounts with pagination and search
  getAccounts: (params?: { 
    page?: number; 
    limit?: number; 
    search?: string 
  }): Promise<AccountsResponse> => {
    const searchParams = new URLSearchParams();
    if (params?.page) searchParams.append('page', params.page.toString());
    if (params?.limit) searchParams.append('limit', params.limit.toString());
    if (params?.search) searchParams.append('search', params.search);
    
    const endpoint = `${API_ENDPOINTS.ACCOUNTS.LIST}?${searchParams.toString()}`;
    return request<AccountsResponse>(endpoint);
  },
  
  // Import channels from CSV (with optional avatars ZIP)
  importChannels: async (csvFile: File, avatarsZip?: File): Promise<ImportChannelsResponse> => {
    const formData = new FormData();
    formData.append('file', csvFile);
    if (avatarsZip) {
      formData.append('avatars', avatarsZip);
    }
    
    const url = buildApiUrl(API_ENDPOINTS.AUTHENTICATOR);
    const response = await fetch(url, {
      method: 'POST',
      body: formData,
      // Don't set Content-Type header - browser will set it with boundary for multipart/form-data
    });
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Import failed' }));
      throw new Error(error.message || `HTTP ${response.status}`);
    }
    
    return response.json();
  },
  
  // Retry verify authenticator and create channel for account by ID
  retryVerify: async (id: number): Promise<RetryVerifyResponse> => {
    const url = buildApiUrl(API_ENDPOINTS.AUTHENTICATOR_RETRY(id));
    const response = await fetch(url, {
      method: 'POST',
    });
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Retry verify failed' }));
      throw new Error(error.message || `HTTP ${response.status}`);
    }
    
    return response.json();
  },
  
  // Upload avatars for accounts that failed
  uploadAvatars: async (): Promise<any> => {
    const url = buildApiUrl('/api/v1/youtube/upload-avatar');
    const response = await fetch(url, {
      method: 'POST',
    });
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Upload avatars failed' }));
      throw new Error(error.message || `HTTP ${response.status}`);
    }
    
    return response.json();
  },

  // Upload avatar for single account
  uploadAvatarSingle: async (accountId: number): Promise<any> => {
    const url = buildApiUrl(`/api/v1/youtube/upload-avatar/${accountId}`);
    const response = await fetch(url, {
      method: 'POST',
    });
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Upload avatar failed' }));
      throw new Error(error.message || `HTTP ${response.status}`);
    }
    
    return response.json();
  },

  // Update avatar URL for account
  updateAvatarUrl: async (accountId: number, avatarUrl: string): Promise<any> => {
    const url = buildApiUrl(`/api/v1/accounts/${accountId}/avatar-url`);
    const response = await fetch(url, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ avatarUrl }),
    });
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Update avatar URL failed' }));
      throw new Error(error.message || `HTTP ${response.status}`);
    }
    
    return response.json();
  },

  // Delete all accounts
  deleteAllAccounts: async (): Promise<any> => {
    const url = buildApiUrl(API_ENDPOINTS.ACCOUNTS.DELETE_ALL);
    const response = await fetch(url, { method: 'DELETE' });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Delete all accounts failed' }));
      throw new Error(error.message || `HTTP ${response.status}`);
    }
    return response.json();
  },

  // Delete account by ID
  deleteAccount: async (accountId: number): Promise<any> => {
    const url = buildApiUrl(API_ENDPOINTS.ACCOUNTS.DELETE(accountId));
    const response = await fetch(url, { method: 'DELETE' });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Delete account failed' }));
      throw new Error(error.message || `HTTP ${response.status}`);
    }
    return response.json();
  },

  // Delete multiple accounts by IDs
  deleteAccountsBulk: async (accountIds: number[]): Promise<any> => {
    const url = buildApiUrl(API_ENDPOINTS.ACCOUNTS.DELETE_BULK);
    const response = await fetch(url, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ids: accountIds }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Bulk delete accounts failed' }));
      throw new Error(error.message || `HTTP ${response.status}`);
    }
    return response.json();
  },
};

// Upload API
export const uploadAPI = {
  // Download video from URL and upload to YouTube
  downloadAndUpload: async (data: UploadVideoRequest): Promise<UploadVideoResponse> => {
    // If uploading a file, use FormData
    if (data.videoFile) {
      const formData = new FormData();
      if (data.id) formData.append('id', data.id.toString());
      if (data.email) formData.append('email', data.email);
      formData.append('videoFile', data.videoFile);
      if (data.title) formData.append('title', data.title);
      if (data.description) formData.append('description', data.description);
      if (data.visibility) formData.append('visibility', data.visibility);
      if (data.scheduleDate) formData.append('scheduleDate', data.scheduleDate);
      if (data.tags) formData.append('tags', JSON.stringify(data.tags));

      const url = buildApiUrl(API_ENDPOINTS.UPLOAD.DOWNLOAD_AND_UPLOAD);
      const response = await fetch(url, {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({ message: 'Upload failed' }));
        throw new Error(error.message || `HTTP ${response.status}`);
      }

      return response.json();
    }

    // Otherwise, use JSON for URL-based download
    return request<UploadVideoResponse>(API_ENDPOINTS.UPLOAD.DOWNLOAD_AND_UPLOAD, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Get uploaded videos list
  getUploadedVideos: (params?: { 
    page?: number; 
    limit?: number; 
    search?: string 
  }): Promise<UploadedVideosResponse> => {
    const searchParams = new URLSearchParams();
    if (params?.page) searchParams.append('page', params.page.toString());
    if (params?.limit) searchParams.append('limit', params.limit.toString());
    if (params?.search) searchParams.append('search', params.search);
    
    const endpoint = `${API_ENDPOINTS.UPLOAD.VIDEOS}?${searchParams.toString()}`;
    return request<UploadedVideosResponse>(endpoint);
  },

  // Batch upload videos (max 15 videos at once)
  batchUpload: (data: BatchUploadRequest): Promise<BatchUploadResponse> => {
    return request<BatchUploadResponse>(API_ENDPOINTS.UPLOAD.BATCH_UPLOAD, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Batch upload files from computer (max 15 files at once)
  batchUploadFiles: async (formData: FormData): Promise<BatchUploadResponse> => {
    const url = buildApiUrl(API_ENDPOINTS.UPLOAD.BATCH_UPLOAD_FILES);
    const response = await fetch(url, {
      method: 'POST',
      body: formData,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Batch file upload failed' }));
      throw new Error(error.message || `HTTP ${response.status}`);
    }

    return response.json();
  },

  // Create upload campaign (cron processes videos sequentially, 1 campaign at a time)
  createUploadCampaign: (data: CreateUploadCampaignRequest): Promise<{ success: boolean; message: string; data?: { id: number; name: string; status: string; totalVideos: number; scheduledStartAt: string | null } }> => {
    return request(API_ENDPOINTS.UPLOAD.CAMPAIGNS, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Create upload campaign from local files (multipart)
  createUploadCampaignFiles: async (formData: FormData): Promise<{ success: boolean; message: string; data?: { id: number; name: string; status: string; totalVideos: number; scheduledStartAt: string | null } }> => {
    const url = buildApiUrl(API_ENDPOINTS.UPLOAD.CAMPAIGNS_FILES);
    const response = await fetch(url, { method: 'POST', body: formData });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Upload failed' }));
      throw new Error(error.message || `HTTP ${response.status}`);
    }
    return response.json();
  },

  scanFolderVideos: (folderPath: string): Promise<{ success: boolean; message: string; data: { folderPath: string; totalVideos: number; files: string[] } }> => {
    return request(API_ENDPOINTS.UPLOAD.FOLDER_SCAN, {
      method: 'POST',
      body: JSON.stringify({ folderPath }),
    });
  },

  createUploadCampaignFromFolder: (data: { id?: number; email?: string; folderPath: string; name?: string; visibility?: 'public' | 'unlisted' | 'private'; scheduleDate?: string; deleteAfterUpload?: boolean; randomOutro?: boolean; videos?: Array<{ filePath?: string; fileName?: string; scheduledStartAt?: string }> }): Promise<{ success: boolean; message: string; data?: { id: number; name: string; status: string; totalVideos: number; folderPath: string; deleteAfterUpload: boolean } }> => {
    return request(API_ENDPOINTS.UPLOAD.CAMPAIGNS_FOLDER, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Alias to support explicit folder-path endpoint
  createUploadCampaignFromFolderPath: (data: { id?: number; email?: string; folderPath: string; name?: string; visibility?: 'public' | 'unlisted' | 'private'; scheduleDate?: string; deleteAfterUpload?: boolean; randomOutro?: boolean; videos?: Array<{ filePath?: string; fileName?: string; scheduledStartAt?: string }> }): Promise<{ success: boolean; message: string; data?: { id: number; name: string; status: string; totalVideos: number; folderPath: string; deleteAfterUpload: boolean } }> => {
    return request(API_ENDPOINTS.UPLOAD.CAMPAIGNS_FOLDER_PATH, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  // Get upload campaigns with progress
  getUploadCampaigns: (params?: { status?: string; page?: number; limit?: number }): Promise<{ success: boolean; data: UploadCampaign[]; pagination: { page: number; limit: number; total: number; totalPages: number } }> => {
    const searchParams = new URLSearchParams();
    if (params?.status) searchParams.append('status', params.status);
    if (params?.page) searchParams.append('page', params.page.toString());
    if (params?.limit) searchParams.append('limit', params.limit.toString());
    return request(`${API_ENDPOINTS.UPLOAD.CAMPAIGNS}?${searchParams.toString()}`);
  },

  // Hold / release / cancel a campaign
  updateUploadCampaignStatus: async (id: number, action: 'hold' | 'release' | 'cancel'): Promise<{ success: boolean; data: { id: number; status: string } }> => {
    const url = buildApiUrl(API_ENDPOINTS.UPLOAD.CAMPAIGN_STATUS(id));
    const response = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Update failed' }));
      throw new Error(error.message || `HTTP ${response.status}`);
    }
    return response.json();
  },

  // Xóa 1 video khỏi campaign
  deleteUploadVideo: async (campaignId: number, videoId: number): Promise<{ success: boolean; message: string }> => {
    const url = buildApiUrl(API_ENDPOINTS.UPLOAD.CAMPAIGN_VIDEO_DELETE(campaignId, videoId));
    const response = await fetch(url, { method: 'DELETE' });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Delete failed' }));
      throw new Error(error.message || `HTTP ${response.status}`);
    }
    return response.json();
  },
};

// AdSense API
export const adsenseAPI = {
  // Upload CSV file (multipart/form-data with field 'file') and check accounts
  checkCsv: async (formData: FormData): Promise<any> => {
    const url = buildApiUrl('/api/v1/accounts/adsense/check');
    const response = await fetch(url, {
      method: 'POST',
      body: formData,
    });

    if (!response.ok) {
      // Try parse JSON error, otherwise throw generic
      const ct = response.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const err = await response.json().catch(() => ({ message: 'Adsense check failed' }));
        throw new Error(err.message || `HTTP ${response.status}`);
      }
      const txt = await response.text().catch(() => 'Request failed');
      throw new Error(txt || `HTTP ${response.status}`);
    }

    // Handle CSV response (download) or JSON
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/csv') || contentType.includes('application/csv')) {
      const blob = await response.blob();
      // Try to extract filename from content-disposition
      const disposition = response.headers.get('content-disposition') || '';
      let filename = 'adsense-results.csv';
      const match = disposition.match(/filename\*=UTF-8''([^;\n\r]+)/i) || disposition.match(/filename="?([^";]+)"?/i);
      if (match && match[1]) {
        filename = decodeURIComponent(match[1]);
      }
      return { isCsv: true, blob, filename };
    }

    // Otherwise parse JSON
    const json = await response.json().catch(() => null);
    return json;
  }
};

export interface SetupStatus {
  connected: boolean;
  totalMigrations: number;
  executedMigrations: number;
  pendingMigrations: number;
  migrations: { name: string; executed_at: string }[];
}

export interface MigrateResponse {
  success: boolean;
  message: string;
  data: { migrated: string[]; message: string };
}

// Setup API
export const setupAPI = {
  getStatus: (): Promise<{ success: boolean; data: SetupStatus }> =>
    request(API_ENDPOINTS.SETUP.STATUS),

  migrate: (): Promise<MigrateResponse> =>
    request(API_ENDPOINTS.SETUP.MIGRATE, { method: 'POST' }),

  pull: (): Promise<{ success: boolean; data: { output: string; message: string } }> =>
    request(API_ENDPOINTS.SETUP.PULL, { method: 'POST' }),
};

// Proxy types
export type ProxyProtocol = 'http' | 'https' | 'socks5' | 'socks4';

export interface ProxyItem {
  id: number;
  label: string;
  protocol: ProxyProtocol;
  host: string;
  port: number;
  username: string;
  hasPassword: boolean;
  country: string;
  status: 'unknown' | 'active' | 'dead';
  lastIp: string;
  lastLatencyMs: number | null;
  lastError: string;
  lastCheckedAt: string | null;
  display: string;
  accounts: { id: number; email: string }[];
}

export interface ProxyInput {
  protocol: ProxyProtocol;
  host: string;
  port: number | string;
  username?: string;
  password?: string;
  label?: string;
  country?: string;
}

interface ApiResult<T> {
  success: boolean;
  message?: string;
  data: T;
}

// Proxy API
export const proxyAPI = {
  list: (): Promise<ApiResult<ProxyItem[]>> =>
    request(API_ENDPOINTS.PROXIES.LIST),

  create: (input: ProxyInput): Promise<ApiResult<{ created: ProxyItem[]; skipped: number; errors: any[] }>> =>
    request(API_ENDPOINTS.PROXIES.CREATE, { method: 'POST', body: JSON.stringify(input) }),

  createBulk: (lines: string, protocol: ProxyProtocol, country?: string): Promise<ApiResult<{ created: ProxyItem[]; skipped: number; errors: { line: number; value: string; error: string }[] }>> =>
    request(API_ENDPOINTS.PROXIES.CREATE, { method: 'POST', body: JSON.stringify({ lines, protocol, country: country || null }) }),

  update: (id: number, input: Partial<ProxyInput>): Promise<ApiResult<ProxyItem>> =>
    request(API_ENDPOINTS.PROXIES.UPDATE(id), { method: 'PUT', body: JSON.stringify(input) }),

  remove: (id: number): Promise<ApiResult<{ id: number }>> =>
    request(API_ENDPOINTS.PROXIES.DELETE(id), { method: 'DELETE' }),

  check: (id: number): Promise<ApiResult<ProxyItem>> =>
    request(API_ENDPOINTS.PROXIES.CHECK(id), { method: 'POST' }),

  checkAll: (): Promise<ApiResult<{ total: number; active: number; dead: number }>> =>
    request(API_ENDPOINTS.PROXIES.CHECK_ALL, { method: 'POST' }),

  assign: (accountIds: number[], proxyId: number | null): Promise<ApiResult<{ updated: number }>> =>
    request(API_ENDPOINTS.PROXIES.ASSIGN, { method: 'POST', body: JSON.stringify({ accountIds, proxyId }) }),

  autoAssign: (maxPerProxy: number): Promise<ApiResult<{ assigned: number; remaining: number }>> =>
    request(API_ENDPOINTS.PROXIES.AUTO_ASSIGN, { method: 'POST', body: JSON.stringify({ maxPerProxy }) }),
};

// ── Content pipeline (/content) — chỉ đọc trạng thái ────────────────────────
export type ContentStepState = 'done' | 'todo' | 'stale' | 'error';
export type ContentStepKey = 'script' | 'images' | 'review' | 'slides' | 'preview' | 'voice' | 'final' | 'uploaded';

export interface ContentStatus {
  steps: Record<ContentStepKey, ContentStepState>;
  stage: string;
  stageKey: ContentStepKey | 'done';
  missingScenes: number[];
  durationEst: number;
  errors: string[];
  uploadedUrl: string | null;
}

/** Bản ghi hàng đợi tự đăng YouTube của một video content (null = chưa xếp hàng) */
export interface ContentUpload {
  id: number;
  status: 'pending' | 'downloading' | 'downloaded' | 'uploading' | 'completed' | 'failed' | 'skipped';
  email: string;
  error: string | null;
  videoUrl: string | null;
  /** giờ công khai trên YouTube (ISO), null = đăng ngay */
  scheduleDate: string | null;
  /** khi nào hàng đợi bắt đầu upload (ISO), null = ngay khi tới lượt */
  scheduledStartAt: string | null;
  uploadedAt: string | null;
  attempts: number;
}

export interface ContentVideo {
  id: string;
  date: string;
  channel: 'cosmic-what-if' | 'inside-your-body';
  number: number;
  slug: string;
  title: string;
  status: ContentStatus;
  /** mtime của thumbnail.png, null nếu chưa có */
  thumbnail: number | null;
  upload: ContentUpload | null;
}

export type ContentFile = 'thumbnail.png' | 'final.mp4' | 'captions.srt';

export interface ContentDetail extends ContentVideo {
  thumbnailText: string;
  description: string;
  tags: string[];
  postTime: { et: string; vn: string };
  /** giờ công khai mặc định (12:00 PM ET ngày đăng) dạng ISO */
  postAt: string;
  files: Record<ContentFile, number | null>;
}

export const contentAPI = {
  list: (): Promise<{ success: boolean; data: ContentVideo[] }> => request(API_ENDPOINTS.CONTENT.LIST),
  detail: (id: string): Promise<{ success: boolean; data: ContentDetail }> => request(API_ENDPOINTS.CONTENT.DETAIL(id)),
  /** URL file của video; v = mtime để trình duyệt không dùng bản cũ */
  fileUrl: (id: string, file: ContentFile, v?: number | null) => buildApiUrl(API_ENDPOINTS.CONTENT.FILE(id, file)) + (v ? `?v=${v}` : ''),
  /** Xếp video vào hàng đợi tự đăng (upload bắt đầu ngay); scheduleAt = giờ công khai (ISO), bỏ trống = 12:00 PM ET ngày đăng */
  queueUpload: (ids: string[], accountId: number, scheduleAt?: string | null):
    Promise<{ success: boolean; message: string; data: { queued: ContentUpload[]; skipped: { id: string; reason: string }[] } }> =>
    request(API_ENDPOINTS.CONTENT.UPLOAD, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, accountId, scheduleAt: scheduleAt || null }) }),
  cancelUpload: (id: string): Promise<{ success: boolean; message: string }> =>
    request(API_ENDPOINTS.CONTENT.UPLOAD_CANCEL(id), { method: 'DELETE' }),
};

// ── Page Facebook (/fb-page) — bài đăng đọc từ content-vi/ ───────────────────
export type FbPostStage = 'planned' | 'written' | 'checked' | 'ready' | 'posted';

export interface FbPost {
  /** <date>/<slug>; null = mới có trong lịch, chưa viết */
  id: string | null;
  date: string;
  title: string;
  area: string;
  format: 'reels' | 'photo';
  hook: string;
  hashtags: string[];
  factChecked: boolean;
  note: string;
  posted: { url: string | null; at: string | null } | null;
  video: { mtime: number; size: number } | null;
  stage: FbPostStage;
  /** hướng nội dung trong lịch (chỉ có khi lấy từ calendar.md) */
  answer?: string;
}

export interface FbPostDetail extends FbPost {
  script: string;
  narration: string;
  caption: string;
  sources: string;
  imageSources: string;
}

export interface FbPostPatch {
  factChecked?: boolean;
  postedUrl?: string | null;
  postedAt?: string | null;
  note?: string;
}

export const fbPageAPI = {
  list: (): Promise<{ success: boolean; data: FbPost[] }> => request(API_ENDPOINTS.FBPAGE.POSTS),
  detail: (id: string): Promise<{ success: boolean; data: FbPostDetail }> => request(API_ENDPOINTS.FBPAGE.POST(id)),
  update: (id: string, patch: FbPostPatch): Promise<{ success: boolean; message: string; data: FbPostDetail }> =>
    request(API_ENDPOINTS.FBPAGE.POST(id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }),
  videoUrl: (id: string, v?: number | null) => buildApiUrl(API_ENDPOINTS.FBPAGE.VIDEO(id)) + (v ? `?v=${v}` : ''),
};

// Crawl link video theo user TikTok / Douyin
export type CrawlPlatform = 'tiktok' | 'douyin';
export interface CrawledVideo {
  id: string;
  url: string;
  type: 'video' | 'photo';
  desc: string;
  createTime: number | null;
  duration: number | null;
  cover: string | null;
  playCount: number | null;
  likeCount: number | null;
  pinned: boolean;
  author?: { id: string; nickname: string; secUid: string } | null;
  media?: string[];
}
export interface CrawlTarget {
  input: string;
  platform: CrawlPlatform | null;
  url: string | null;
  status: 'pending' | 'running' | 'done' | 'failed';
  videos: CrawledVideo[];
  user: { id: string; nickname: string; secUid: string } | null;
  error: string | null;
  savedTo: string | null;
  totalOnProfile?: number | null;
  source?: 'yt-dlp' | 'chrome';
}
export interface CrawlJob {
  id: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  max: number;
  targets: CrawlTarget[];
  message: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface ScheduleRowInput { link: string; channelName: string; time: string }
export interface ScheduleCheckRow extends ScheduleRowInput {
  index: number;
  ok: boolean;
  error: string | null;
  at?: string | null; // ISO UTC của giờ chạy (null = chạy ngay)
  videoId?: string;
  platform?: CrawlPlatform;
  email?: string;
}
export interface ScheduledVideo {
  id: number;
  link: string;
  channelName: string;
  email: string;
  scheduledAt: string | null; // giờ VN dạng trần, vd 2026-12-30T14:00:00
  status: 'pending' | 'downloading' | 'downloaded' | 'uploading' | 'completed' | 'failed' | 'skipped';
  title: string | null;
  videoUrl: string | null;
  error: string | null;
}

export interface SoundFile { name: string; size: number; duration: number | null }

export interface DownloadItem {
  url: string;
  platform: CrawlPlatform | null;
  id: string | null;
  type: 'video' | 'photo';
  desc: string;
  status: 'pending' | 'running' | 'done' | 'exists' | 'skipped' | 'failed';
  error: string | null;
  file: string | null;
  size: number | null;
}
export interface DownloadJob {
  id: string;
  type: 'download';
  status: 'queued' | 'running' | 'done' | 'failed';
  items: DownloadItem[];
  message: string | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface CrawlCookieStatus { count: number; loggedIn: boolean; updatedAt: string; appliedAt: string | null }

export const crawlerAPI = {
  start: (urls: string[], max: number): Promise<{ success: boolean; message: string; data: CrawlJob }> =>
    request(API_ENDPOINTS.CRAWLER.JOBS, { method: 'POST', body: JSON.stringify({ urls, max }) }),
  get: (id: string): Promise<{ success: boolean; data: CrawlJob }> => request(API_ENDPOINTS.CRAWLER.JOB(id)),
  removeJob: (id: string): Promise<{ success: boolean; message: string }> =>
    request(API_ENDPOINTS.CRAWLER.JOB(id), { method: 'DELETE' }),
  download: (urls: string[]): Promise<{ success: boolean; message: string; data: DownloadJob }> =>
    request(API_ENDPOINTS.CRAWLER.DOWNLOADS, { method: 'POST', body: JSON.stringify({ urls }) }),
  getDownload: (id: string): Promise<{ success: boolean; data: DownloadJob }> => request(API_ENDPOINTS.CRAWLER.JOB(id)),
  sounds: (): Promise<{ success: boolean; data: SoundFile[] }> => request(API_ENDPOINTS.CRAWLER.SOUNDS),
  uploadSound: async (file: File): Promise<{ success: boolean; message: string; data: SoundFile }> => {
    const form = new FormData();
    form.append('file', file);
    // không đặt Content-Type: trình duyệt tự thêm boundary cho multipart
    const res = await fetch(buildApiUrl(API_ENDPOINTS.CRAWLER.SOUNDS), { method: 'POST', body: form });
    const json = await res.json().catch(() => ({ message: 'Upload thất bại' }));
    if (!res.ok) throw new Error(json.message || `HTTP ${res.status}`);
    return json;
  },
  schedulePreview: (rows: ScheduleRowInput[]): Promise<{ success: boolean; data: ScheduleCheckRow[] }> =>
    request(API_ENDPOINTS.CRAWLER.SCHEDULE_PREVIEW, { method: 'POST', body: JSON.stringify({ rows }) }),
  schedule: (rows: ScheduleRowInput[]): Promise<{ success: boolean; message: string; data: { created: number; skipped: number; rows: ScheduleCheckRow[] } }> =>
    request(API_ENDPOINTS.CRAWLER.SCHEDULE, { method: 'POST', body: JSON.stringify({ rows }) }),
  scheduled: (): Promise<{ success: boolean; data: ScheduledVideo[] }> => request(API_ENDPOINTS.CRAWLER.SCHEDULED),
  removeScheduled: (id: number): Promise<{ success: boolean; message: string }> =>
    request(API_ENDPOINTS.CRAWLER.SCHEDULED_ITEM(id), { method: 'DELETE' }),
  retryScheduled: (id: number): Promise<{ success: boolean; message: string }> =>
    request(API_ENDPOINTS.CRAWLER.SCHEDULED_RETRY(id), { method: 'POST' }),
  cancel: (id: string): Promise<{ success: boolean; message: string }> =>
    request(API_ENDPOINTS.CRAWLER.CANCEL(id), { method: 'POST' }),
  cookieStatus: (): Promise<{ success: boolean; data: Record<CrawlPlatform, CrawlCookieStatus | null> }> =>
    request(API_ENDPOINTS.CRAWLER.COOKIES),
  saveCookies: (platform: CrawlPlatform, cookies: string): Promise<{ success: boolean; message: string; data: CrawlCookieStatus }> =>
    request(API_ENDPOINTS.CRAWLER.COOKIE(platform), { method: 'PUT', body: JSON.stringify({ cookies }) }),
  clearCookies: (platform: CrawlPlatform): Promise<{ success: boolean; message: string }> =>
    request(API_ENDPOINTS.CRAWLER.COOKIE(platform), { method: 'DELETE' }),
};

// Export a combined API object
export const api = {
  content: contentAPI,
  fbPage: fbPageAPI,
  proxy: proxyAPI,
  watch: watchAPI,
  accounts: accountsAPI,
  upload: uploadAPI,
  adsense: adsenseAPI,
  setup: setupAPI,
};

export default api;
