/**
 * Upload Queue Service
 *
 * Mirrors the WatchCampaign / campaign.service.js pattern for uploads.
 *
 * Campaign statuses:
 *   new     — created, waiting in queue
 *   running — currently being processed (max 1 globally)
 *   pending — manually held, skipped by cron
 *   done    — all videos finished
 *
 * Cron logic each tick (every 5 minutes):
 *   1. If isProcessing flag → skip
 *   2. If any UploadedVideo is downloading/uploading → skip (job still active)
 *   3. Find single 'running' campaign → process next pending video in it
 *   4. If none, promote oldest 'new' campaign with scheduled_start_at <= now → running
 *   5. 'pending' campaigns are never auto-promoted
 *
 * Within a campaign, videos are processed ONE AT A TIME in order_index ASC.
 * When all videos are done/failed/skipped → campaign → 'done'.
 */

const cron = require('node-cron');
const { Op } = require('sequelize');
const fs = require('fs');
const { UploadedVideo, UploadCampaign, AccountYoutube } = require('../models');
const youtubeUploadService = require('./youtube.upload.service');
const VideoDownloadService = require('./video.download.service');

let cronJob = null;
let isProcessing = false;

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
// "YYYY-MM-DDTHH:mm:ss" in VN time — used for DB storage and WHERE comparisons
const vnNow = () => new Date(Date.now() + VN_OFFSET_MS).toISOString().slice(0, 19);
// Convert any parseable datetime string (incl. +07:00 from frontend) → VN naive string
const toVNString = (s) => {
  if (!s) return null;
  return new Date(new Date(s).getTime() + VN_OFFSET_MS).toISOString().slice(0, 19);
};

// ─── Cron tick ────────────────────────────────────────────────────────────────

async function cronTick() {
  if (isProcessing) {
    console.log('⏭️  [UploadQueue] Previous tick still running, skipping');
    return;
  }

  isProcessing = true;

  try {
    console.log(`🕒 [UploadQueue] cron tick - VN now: ${vnNow()}`);

    // If any video is actively downloading/uploading → skip (browser still open)
    const activeCount = await UploadedVideo.count({
      where: { status: { [Op.in]: ['downloading', 'uploading'] } }
    });
    if (activeCount > 0) {
      console.log(`⏳ [UploadQueue] ${activeCount} video(s) still active — skipping tick`);
      return;
    }

    // New behavior: ignore campaign ordering, pick a pending video globally.
    // Priority: oldest ASAP (scheduled_start_at IS NULL) by createdAt, else pending video with scheduled_start_at closest to current VN time.
    let video = null;
    // 1) Oldest ASAP
    video = await UploadedVideo.findOne({
      where: { status: 'pending', scheduled_start_at: null },
      order: [['created_at', 'ASC'], ['id', 'ASC']]
    });

    let campaign = null;

    if (!video) {
      // 2) Scheduled videos that are due (scheduled_start_at <= now)
      const nowStr = vnNow();
      video = await UploadedVideo.findOne({
        where: {
          status: 'pending',
          scheduled_start_at: { [Op.lte]: nowStr }
        },
        order: [['scheduled_start_at', 'ASC'], ['created_at', 'ASC'], ['id', 'ASC']]
      });

      if (!video) {
        console.log('💤 [UploadQueue] No scheduled videos due (scheduled_start_at <= now)');
        return;
      }
    }

    if (!video) {
      console.log('💤 [UploadQueue] No pending videos found');
      return;
    }

    // Load related campaign (if any) to get options and for later completion checks
    if (video.campaign_id) campaign = await UploadCampaign.findByPk(video.campaign_id);

    // We intentionally DO NOT change campaign.status here — running is not tracked at campaign level any more

    console.log(`\n📹 [UploadQueue] Video #${video.id} "${video.title || video.source_url}" (campaign #${campaign ? campaign.id : 'N/A'})`);

    // Ensure we have the account (video may carry account_youtube_id)
    const accountId = video.account_youtube_id || (campaign && campaign.account_youtube_id);
    if (!accountId) {
      await video.update({ status: 'failed', error_message: 'Account not found' });
      return;
    }

    // If the video belongs to a campaign, mark that campaign as running (for UI/monitoring)
    if (campaign && campaign.status !== 'running') {
      try {
        await campaign.update({ status: 'running' });
        console.log(`▶️  [UploadQueue] Marked campaign #${campaign.id} as running`);
      } catch (e) {
        console.warn(`⚠️  Failed to mark campaign #${campaign.id} running: ${e.message}`);
      }
    }

    const account = await AccountYoutube.findByPk(accountId);
    if (!account) {
      await video.update({ status: 'failed', error_message: 'Account not found' });
      return;
    }

    await uploadVideo(video, account, (campaign && campaign.options) || {});

    // If video belonged to a campaign, mark campaign done when no pending videos remain
    if (campaign) {
      const remaining = await UploadedVideo.count({
        where: { campaign_id: campaign.id, status: { [Op.notIn]: ['completed', 'failed', 'skipped'] } }
      });
      if (remaining === 0) {
        try {
          await campaign.update({ status: 'done' });
          console.log(`🏁 [UploadQueue] Campaign #${campaign.id} all done`);
        } catch (e) {
          console.warn(`⚠️ Failed to mark campaign #${campaign.id} done: ${e.message}`);
        }
      }
    }

  } catch (err) {
    console.error('❌ [UploadQueue] Cron error:', err.message);
  } finally {
    isProcessing = false;
  }
}

// ─── Video uploader ───────────────────────────────────────────────────────────

const SOCIAL_LINK = /^(https?:\/\/)?([\w-]+\.)*(tiktok|douyin)\.com\//i;

async function uploadVideo(video, account, options) {
  let filePath = video.local_file_path || null;
  const extraFiles = []; // bản gốc trước khi ghép âm thanh — xoá cùng file upload (theo deleteAfterUpload)
  const generated = [];  // file do tool tạo ra (bản đã ghép âm thanh) — luôn xoá sau khi upload
  const cleanup = () => {
    generated.forEach(_deleteFile);
    if (options.deleteAfterUpload !== false && !video.content_id) { _deleteFile(filePath); extraFiles.forEach(_deleteFile); }
  };

  // Phase 1: Download (if URL-based and no local file yet)
  const needsDownload = !filePath && video.source_url && video.source_url !== 'uploaded-file';

  if (needsDownload) {
    await video.update({
      status: 'downloading',
      download_attempts: (video.download_attempts || 0) + 1
    });

    try {
      const extra = {};
      if (SOCIAL_LINK.test(video.source_url)) {
        // TikTok/Douyin: tải không cần Chrome (yt-dlp / trang share), rồi ghép 1 âm thanh ngẫu nhiên (nếu campaign bật)
        const { file, item } = await require('./video.grab.service').fetchOne(video.source_url, m => console.log(`   ⬇️ ${m}`));
        filePath = file;
        const cap = require('./video.publish.service').splitCaption(item.desc, video.title);
        extra.title = cap.title;
        if (cap.text) extra.video_description = cap.text.slice(0, 5000);
        if (cap.tags.length) extra.tags = cap.tags;
      } else {
        const downloadService = new VideoDownloadService(account.email);
        const result = await downloadService.downloadVideo(video.source_url, {
          // For Google Drive links, try downloading with the target account profile
          // so both public and account-only shared links can work.
          profileEmail: account.email
        });

        if (!result.success) {
          await video.update({ status: 'failed', error_message: result.message || 'Download failed' });
          console.log(`   ❌ Download failed: ${result.message}`);
          return;
        }

        filePath = result.data.filePath;
        if (!video.title && result.data.title) extra.title = result.data.title;
      }
      await video.update({ local_file_path: filePath, downloaded_at: new Date(), ...extra });
      console.log(`   ✅ Downloaded: ${filePath}`);

    } catch (err) {
      await video.update({ status: 'failed', error_message: err.message });
      console.error(`   ❌ Download error:`, err.message);
      return;
    }
  }

  if (!filePath) {
    await video.update({ status: 'failed', error_message: 'No video file to upload' });
    return;
  }

  // Ghép âm thanh ngẫu nhiên vào cuối (campaign bật randomOutro): video đã dài > 3 phút thì nối 1 sound,
  // còn ngắn thì nối thêm cho tới khi tổng dài hơn 3 phút. Chạy lại sau crash: file đã ghép (__outro.mp4) thì bỏ qua.
  if (options.randomOutro && !/__outro\.mp4$/i.test(filePath)) {
    try {
      const r = await require('./video.outro.service').applyRandom(filePath);
      console.log(`   🎲 Ghép ${r.sounds.length} âm thanh ngẫu nhiên (${r.sounds.join(', ')}) → ${Math.round(r.duration)}s`);
      extraFiles.push(filePath);
      generated.push(r.file);
      filePath = r.file;
      await video.update({ local_file_path: filePath });
    } catch (err) {
      await video.update({ status: 'failed', error_message: `Ghép âm thanh lỗi: ${err.message}` });
      console.error(`   ❌ Outro error:`, err.message);
      return;
    }
  }

  // Phase 2: Upload
  await video.update({
    status: 'uploading',
    upload_attempts: (video.upload_attempts || 0) + 1
  });

  try {
    await video.reload(); // get latest title from download phase

    const uploadResult = await youtubeUploadService.uploadVideo(
      account.email,
      filePath,
      {
        title: video.title,
        description: video.video_description,
        visibility: options.visibility || video.video_visibility || 'public',
        scheduleDate: options.scheduleDate || video.schedule_date,
        tags: video.tags,
        thumbnailPath: video.thumbnail_path
      },
      // Video content: giữ Chrome mở sau khi upload (người dùng muốn xem/đăng tiếp); campaign thường: đóng như cũ
      { closeBrowser: !video.content_id }
    );

    // Video content (content/<date>/<folder>/final.mp4) là file nguồn của pipeline → không bao giờ xoá
    cleanup();

    if (uploadResult.success) {
      await video.update({
        status: 'completed',
        video_url: uploadResult.data?.videoUrl,
        uploaded_at: new Date(),
        local_file_path: video.content_id ? filePath : null,
        error_message: null
      });
      console.log(`   ✅ Uploaded: ${uploadResult.data?.videoUrl}`);
      if (video.content_id) {
        // lazy require: content.upload.service require ngược lại module này
        await require('./content.upload.service').onUploaded(video).catch(e => console.warn(`⚠️ [Content] ${e.message}`));
      }
    } else {
      const errMsg = uploadResult.error || uploadResult.message;
      await video.update({ status: 'failed', error_message: errMsg });
      console.log(`   ❌ Upload failed: ${errMsg}`);
    }

  } catch (err) {
    cleanup();
    await video.update({ status: 'failed', error_message: err.message });
    console.error(`   ❌ Upload error:`, err.message);
  }
}

function _deleteFile(filePath) {
  if (!filePath) return;
  try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch (e) { /* ignore */ }
}

// ─── Recovery ─────────────────────────────────────────────────────────────────

async function recoverStuckUploads() {
  // Reset videos stuck mid-process
  const stuck = await UploadedVideo.count({
    where: { status: { [Op.in]: ['downloading', 'uploading'] } }
  });
  if (stuck > 0) {
    await UploadedVideo.update(
      { status: 'pending' },
      { where: { status: { [Op.in]: ['downloading', 'uploading'] } } }
    );
    console.log(`♻️  [UploadQueue] Reset ${stuck} stuck video(s) → pending`);
  }

  // Reset campaigns stuck in running (server crashed mid-campaign)
  const stuckCampaigns = await UploadCampaign.count({ where: { status: 'running' } });
  if (stuckCampaigns > 0) {
    await UploadCampaign.update({ status: 'new' }, { where: { status: 'running' } });
    console.log(`♻️  [UploadQueue] Reset ${stuckCampaigns} stuck campaign(s) → new`);
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Create a new upload campaign with video tasks.
 */
async function createUploadCampaign({ name, accountId, email, videos, options = {} }) {
  // If ANY video has no scheduledStartAt (ASAP), treat campaign as ASAP (null)
  const hasASAP = videos.some(v => !v.scheduledStartAt);
  const videoSchedules = videos.map(v => v.scheduledStartAt).filter(Boolean);
  const campaignScheduledAt = hasASAP
    ? null
    : (videoSchedules.length > 0
      ? new Date(Math.min(...videoSchedules.map(s => new Date(s).getTime())))
      : null
    );

  const campaign = await UploadCampaign.create({
    name,
    account_youtube_id: accountId,
    email,
    status: 'new',
    scheduled_start_at: campaignScheduledAt ? toVNString(campaignScheduledAt.toISOString()) : null,
    options,
    total_videos: videos.length
  });

  await UploadedVideo.bulkCreate(
    videos.map((v, i) => ({
      campaign_id: campaign.id,
      order_index: i,
      account_youtube_id: accountId,
      email,
      source_url: v.localFilePath ? 'uploaded-file' : v.sourceUrl,
      local_file_path: v.localFilePath || null,
      title: v.title || null,
      video_description: v.description || null,
      video_visibility: options.visibility || 'public',
      schedule_date: options.scheduleDate || null,
      scheduled_start_at: v.scheduledStartAt ? toVNString(v.scheduledStartAt) : null,
      status: 'pending'
    }))
  );

  console.log(`✅ [UploadQueue] Created campaign #${campaign.id} "${name}" with ${videos.length} video(s)`);
  return campaign;
}

/** Chạy một tick ngay (sau khi vừa xếp video vào hàng đợi) thay vì đợi cron 2 phút */
function triggerTick() {
  setImmediate(() => cronTick().catch(e => console.error('❌ [UploadQueue] tick error:', e.message)));
}

function startUploadCron() {
  if (cronJob) return;
  cronJob = cron.schedule('*/2 * * * *', cronTick);
  console.log('✅ Upload queue cron started (every 2 minutes)');
}

module.exports = { startUploadCron, recoverStuckUploads, createUploadCampaign, triggerTick, toVNString, vnNow };
