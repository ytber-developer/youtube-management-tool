export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3006';

export const API_ENDPOINTS = {
  ACCOUNTS: {
    LIST: '/api/v1/accounts',
    EXPORT: '/api/v1/accounts/export',
    OPEN_BROWSER: (id: number) => `/api/v1/accounts/${id}/open-browser`,
    FINGERPRINT: (id: number) => `/api/v1/accounts/${id}/fingerprint`,
    FINGERPRINT_REGENERATE: (id: number) => `/api/v1/accounts/${id}/fingerprint/regenerate`,
    DELETE: (id: number) => `/api/v1/accounts/${id}`,
    DELETE_ALL: '/api/v1/accounts',
    DELETE_BULK: '/api/v1/accounts/bulk'
  },
  WATCH: {
    BATCH: '/api/v1/watch/video',
    BATCH_ACCOUNTS: '/api/v1/watch/batch-accounts',
  },
  CAMPAIGNS: {
    LIST: '/api/v1/campaigns',
    CREATE: '/api/v1/campaigns',
    GET: (id: number) => `/api/v1/campaigns/${id}`,
    HOLD: (id: number) => `/api/v1/campaigns/${id}/hold`,
    RELEASE: (id: number) => `/api/v1/campaigns/${id}/release`,
    STOP: (id: number) => `/api/v1/campaigns/${id}/stop`,
    DELETE: (id: number) => `/api/v1/campaigns/${id}`,
  },
  UPLOAD: {
    DOWNLOAD_AND_UPLOAD: '/api/v1/upload/download-and-upload',
    BATCH_UPLOAD: '/api/v1/upload/batch-upload',
    BATCH_UPLOAD_FILES: '/api/v1/upload/batch-upload-files',
    YOUTUBE: '/api/v1/upload/youtube',
    DOWNLOAD: '/api/v1/upload/download',
    DOWNLOADS: '/api/v1/upload/downloads',
    VIDEOS: '/api/v1/upload/videos',
    CAMPAIGNS: '/api/v1/upload/campaigns',
    CAMPAIGNS_FILES: '/api/v1/upload/campaigns/files',
    FOLDER_SCAN: '/api/v1/upload/folder/scan',
    CAMPAIGNS_FOLDER: '/api/v1/upload/campaigns/folder',
    CAMPAIGNS_FOLDER_PATH: '/api/v1/upload/campaigns/folder-path',
    CAMPAIGN_STATUS: (id: number) => `/api/v1/upload/campaigns/${id}/status`,
    CAMPAIGN_VIDEO_DELETE: (campaignId: number, videoId: number) => `/api/v1/upload/campaigns/${campaignId}/videos/${videoId}`,
  },
  PROXIES: {
    LIST: '/api/v1/proxies',
    CREATE: '/api/v1/proxies',
    UPDATE: (id: number) => `/api/v1/proxies/${id}`,
    DELETE: (id: number) => `/api/v1/proxies/${id}`,
    CHECK: (id: number) => `/api/v1/proxies/${id}/check`,
    CHECK_ALL: '/api/v1/proxies/check-all',
    ASSIGN: '/api/v1/proxies/assign',
    AUTO_ASSIGN: '/api/v1/proxies/auto-assign',
  },
  CONTENT: {
    LIST: '/api/v1/content',
    DETAIL: (id: string) => `/api/v1/content/${id}`,
    FILE: (id: string, file: string) => `/api/v1/content/file/${id}/${file}`,
    UPLOAD: '/api/v1/content/upload',
    UPLOAD_CANCEL: (id: string) => `/api/v1/content/upload/${id}`,
  },
  FBPAGE: {
    POSTS: '/api/v1/fbpage/posts',
    POST: (id: string) => `/api/v1/fbpage/posts/${id}`,
    VIDEO: (id: string) => `/api/v1/fbpage/posts/${id}/video`,
  },
  CRAWLER: {
    JOBS: '/api/v1/crawler/jobs',
    JOB: (id: string) => `/api/v1/crawler/jobs/${id}`,
    DOWNLOADS: '/api/v1/crawler/downloads',
    SOUNDS: '/api/v1/crawler/sounds',
    SCHEDULE: '/api/v1/crawler/schedule',
    SCHEDULE_PREVIEW: '/api/v1/crawler/schedule/preview',
    SCHEDULED: '/api/v1/crawler/scheduled',
    SCHEDULED_ITEM: (id: number) => `/api/v1/crawler/scheduled/${id}`,
    SCHEDULED_RETRY: (id: number) => `/api/v1/crawler/scheduled/${id}/retry`,
    CANCEL: (id: string) => `/api/v1/crawler/jobs/${id}/cancel`,
    COOKIES: '/api/v1/crawler/cookies',
    COOKIE: (platform: string) => `/api/v1/crawler/cookies/${platform}`,
  },
  AUTHENTICATOR: '/api/v1/authenticator',
  AUTHENTICATOR_RETRY: (id: number) => `/api/v1/authenticator/retry/${id}`,
  SETUP: {
    STATUS: '/api/v1/setup/status',
    MIGRATE: '/api/v1/setup/migrate',
    PULL: '/api/v1/setup/pull',
  },
};

export const buildApiUrl = (endpoint: string): string => {
  return `${API_BASE_URL}${endpoint}`;
};
