const youtubeUploadService = require('../services/youtube.upload.service');
const VideoDownloadService = require('../services/video.download.service');
const { AccountYoutube, UploadedVideo } = require('../models');
const path = require('path');
const fs = require('fs');
const { Op } = require('sequelize');

/**
 * Delete local file/folder referenced by UploadedVideo.local_file_path.
 * - Supports absolute and relative paths
 * - Removes empty parent folders (bounded) under uploads/videos or downloads
 */
function deleteLocalVideoFile(rawPath) {
  if (!rawPath) return { deleted: false, found: false, path: null };

  const normalized = String(rawPath).trim();
  if (!normalized) return { deleted: false, found: false, path: null };

  const candidates = [normalized];
  if (!path.isAbsolute(normalized)) {
    candidates.push(path.resolve(process.cwd(), normalized));
  }

  let targetFile = null;
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      targetFile = candidate;
      break;
    }
  }

  if (!targetFile) {
    return { deleted: false, found: false, path: normalized };
  }

  try {
    const stat = fs.statSync(targetFile);
    if (stat.isFile()) {
      fs.unlinkSync(targetFile);
    } else if (stat.isDirectory()) {
      fs.rmSync(targetFile, { recursive: true, force: true });
    } else {
      return { deleted: false, found: true, path: targetFile, error: 'Unsupported file type' };
    }
  } catch (err) {
    return { deleted: false, found: true, path: targetFile, error: err.message };
  }

  // Cleanup empty parent folders up to uploads/videos or downloads
  try {
    const stopDirs = [
      path.resolve(process.cwd(), 'uploads', 'videos'),
      path.resolve(process.cwd(), 'downloads')
    ];

    let parent = path.dirname(targetFile);
    for (let depth = 0; depth < 5; depth++) {
      if (stopDirs.includes(parent)) break;
      if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) break;
      const items = fs.readdirSync(parent);
      if (items.length > 0) break;
      fs.rmdirSync(parent);
      parent = path.dirname(parent);
    }
  } catch (e) {
    // ignore cleanup folder errors
  }

  return { deleted: true, found: true, path: targetFile };
}

/** true / 'true' / '1' (multipart gửi chuỗi) → boolean */
const isOn = v => v === true || v === 'true' || v === '1' || v === 1;

class UploadController {
  async scanFolderVideos(req, res) {
    try {
      const { folderPath } = req.body || {};
      if (!folderPath || typeof folderPath !== 'string') {
        return res.status(400).json({ success: false, message: 'folderPath là bắt buộc' });
      }

      const absFolder = path.resolve(folderPath.trim());
      if (!fs.existsSync(absFolder)) {
        return res.status(404).json({ success: false, message: 'Folder không tồn tại' });
      }
      if (!fs.statSync(absFolder).isDirectory()) {
        return res.status(400).json({ success: false, message: 'Đường dẫn không phải folder' });
      }

      const exts = new Set(['.mp4', '.mov', '.avi', '.mkv', '.webm', '.m4v', '.flv']);
      const files = fs.readdirSync(absFolder)
        .filter(name => exts.has(path.extname(name).toLowerCase()))
        .map(name => path.join(absFolder, name));

      return res.json({
        success: true,
        message: `Tìm thấy ${files.length} video`,
        data: { folderPath: absFolder, totalVideos: files.length, files }
      });
    } catch (error) {
      console.error('❌ Scan folder videos error:', error);
      return res.status(500).json({ success: false, message: 'Internal server error', error: error.message });
    }
  }

  async createUploadCampaignFromFolder(req, res) {
    try {
      const { id, email, name, visibility, scheduleDate, folderPath, videos: inputVideos = null, randomOutro } = req.body || {};
      const { createUploadCampaign } = require('../services/upload.queue.service');

      if (!id && !email) {
        return res.status(400).json({ success: false, message: 'Cần truyền id hoặc email của account' });
      }
      if (!folderPath || typeof folderPath !== 'string') {
        return res.status(400).json({ success: false, message: 'folderPath là bắt buộc' });
      }

      const absFolder = path.resolve(folderPath.trim());
      if (!fs.existsSync(absFolder) || !fs.statSync(absFolder).isDirectory()) {
        return res.status(400).json({ success: false, message: 'Folder không hợp lệ' });
      }

      const exts = new Set(['.mp4', '.mov', '.avi', '.mkv', '.webm', '.m4v', '.flv']);
      const videoPaths = fs.readdirSync(absFolder)
        .filter(name => exts.has(path.extname(name).toLowerCase()))
        .sort((a, b) => a.localeCompare(b))
        .map(name => path.join(absFolder, name));

      if (videoPaths.length === 0) {
        return res.status(400).json({ success: false, message: 'Không có file video hợp lệ trong folder' });
      }

      const where = id ? { id } : { email };
      const account = await AccountYoutube.findOne({ where });
      if (!account) return res.status(404).json({ success: false, message: 'Không tìm thấy account' });

      const videos = videoPaths.map((p) => {
        const base = path.basename(p);
        const matched = Array.isArray(inputVideos)
          ? inputVideos.find(v => v && (v.filePath === p || v.fileName === base))
          : null;
        return {
          localFilePath: p,
          // Use provided title if present in inputVideos, otherwise fall back to filename without extension
          title: (matched && matched.title) ? String(matched.title).trim() : path.basename(p, path.extname(p)),
          scheduledStartAt: matched?.scheduledStartAt || null
        };
      });

      const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 16).replace('T', ' ');
      const campaignName = name || `Upload folder ${videoPaths.length} file(s) - ${vnNow}`;
      const campaign = await createUploadCampaign({
        name: campaignName,
        accountId: account.id,
        email: account.email,
        videos,
        options: { visibility: visibility || 'public', scheduleDate: scheduleDate || null, deleteAfterUpload: true, randomOutro: isOn(randomOutro) }
      });

      return res.status(201).json({
        success: true,
        message: `Campaign #${campaign.id} đã tạo từ folder — ${videoPaths.length} video`,
        data: { id: campaign.id, name: campaign.name, status: campaign.status, totalVideos: campaign.total_videos, folderPath: absFolder, deleteAfterUpload: true }
      });
    } catch (error) {
      console.error('❌ Create upload campaign from folder error:', error);
      return res.status(500).json({ success: false, message: 'Internal server error', error: error.message });
    }
  }

  // New wrapper: same behavior but exposed at /campaigns/folder-path for clarity
  async createUploadCampaignFromFolderPath(req, res) {
    // Delegate to existing implementation without relying on `this` being bound by Express
    try {
      return await UploadController.prototype.createUploadCampaignFromFolder.call(this, req, res);
    } catch (err) {
      // Fallback: if prototype call fails, attempt direct invocation (safe since method doesn't use `this`)
      return await this.createUploadCampaignFromFolder(req, res);
    }
  }

  /**
   * POST /api/v1/upload/download
   * Tải video từ URL (TikTok, Facebook, etc.) qua taivideo.vn
   */
  async downloadVideo(req, res) {
    try {
      const { videoUrl, quality } = req.body;

      if (!videoUrl) {
        return res.status(400).json({
          success: false,
          message: 'videoUrl là bắt buộc'
        });
      }

      const videoDownloadService = new VideoDownloadService();
      const result = await videoDownloadService.downloadVideo(videoUrl, {
        quality: quality || 'best'
      });

      const statusCode = result.success ? 200 : 400;
      return res.status(statusCode).json(result);

    } catch (error) {
      console.error('❌ Download controller error:', error);
      return res.status(500).json({
        success: false,
        message: 'Internal server error',
        error: error.message
      });
    }
  }

  /**
   * POST /api/v1/upload/youtube
   * Upload video từ file local lên YouTube
   */
  async uploadToYoutube(req, res) {
    try {
      const { id, email, videoPath, title, description, visibility, tags, scheduleDate } = req.body;

      if (!id && !email) {
        return res.status(400).json({
          success: false,
          message: 'Cần truyền id hoặc email của account'
        });
      }

      if (!videoPath) {
        return res.status(400).json({
          success: false,
          message: 'videoPath là bắt buộc'
        });
      }

      // Tìm account
      const where = id ? { id } : { email };
      const account = await AccountYoutube.findOne({ where });

      if (!account) {
        return res.status(404).json({
          success: false,
          message: 'Không tìm thấy account trong database'
        });
      }

      const result = await youtubeUploadService.uploadVideo(
        account.email,
        videoPath,
        { title, description, visibility, tags, scheduleDate },
        { closeBrowser: req.body.closeBrowser || false } // Có thể truyền từ frontend
      );

      const statusCode = result.success ? 200 : 400;
      return res.status(statusCode).json(result);

    } catch (error) {
      console.error('❌ Upload controller error:', error);
      return res.status(500).json({
        success: false,
        message: 'Internal server error',
        error: error.message
      });
    }
  }

  /**
   * POST /api/v1/upload/download-and-upload
   * Flow hoàn chỉnh: Tải video từ URL -> Upload lên YouTube
   * Hoặc: Upload file video từ client -> Upload lên YouTube
   * 
   * Hỗ trợ 2 cách:
   * 1. Truyền sourceUrl: Tải video từ URL (Facebook, TikTok, etc.)
   * 2. Truyền file qua multipart/form-data: Upload file trực tiếp
   */
  async downloadAndUpload(req, res) {
    try {
      const {
        id,
        email,
        sourceUrl,
        title,
        description,
        visibility,
        tags,
        scheduleDate
      } = req.body;

      if (!id && !email) {
        return res.status(400).json({
          success: false,
          message: 'Cần truyền id hoặc email của account'
        });
      }

      // Kiểm tra có file upload không - hỗ trợ cả req.file và req.files
      let uploadedFile = req.file;
      if (!uploadedFile && req.files) {
        // Kiểm tra cả 'video' và 'videoFile' field names
        uploadedFile = req.files.video?.[0] || req.files.videoFile?.[0];
      }
      
      // Phải có ít nhất 1 trong 2: sourceUrl hoặc file
      if (!sourceUrl && !uploadedFile) {
        return res.status(400).json({
          success: false,
          message: 'Cần truyền sourceUrl (URL video) hoặc upload file video'
        });
      }

      // Tìm account
      const where = id ? { id } : { email };
      const account = await AccountYoutube.findOne({ where });

      if (!account) {
        return res.status(404).json({
          success: false,
          message: 'Không tìm thấy account trong database'
        });
      }

      let result;

      // Trường hợp 1: Upload file từ client
      if (uploadedFile) {
        console.log(`\n📤 Upload file từ client: ${uploadedFile.originalname}`);
        
        // Lấy tên file gốc làm title mặc định (bỏ đuôi .mp4, .mov, etc.)
        const defaultTitle = title || uploadedFile.originalname.replace(/\.[^/.]+$/, '');
        
        result = await youtubeUploadService.uploadVideo(
          account.email,
          uploadedFile.path,
          { 
            title: defaultTitle, 
            description, 
            visibility, 
            tags, 
            scheduleDate 
          },
          { closeBrowser: req.body.closeBrowser || false }
        );

        // Xóa file đã upload sau khi hoàn tất (thành công hay thất bại)
        try {
          const fs = require('fs');
          if (fs.existsSync(uploadedFile.path)) {
            fs.unlinkSync(uploadedFile.path);
            console.log(`🗑️  Đã xóa file upload: ${uploadedFile.filename}`);
          }
        } catch (err) {
          console.error(`⚠️  Không thể xóa file upload: ${err.message}`);
        }

        // Lưu vào database nếu thành công
        if (result.success && result.data?.videoUrl) {
          await UploadedVideo.create({
            account_youtube_id: account.id,
            email: account.email,
            video_url: result.data.videoUrl,
            title: title || uploadedFile.originalname,
            source_url: 'uploaded-file',
            status: 'completed',
            uploaded_at: new Date()
          });
        }
      } 
      // Trường hợp 2: Tải từ URL
      else {
        result = await youtubeUploadService.downloadAndUpload(
          account.email,
          sourceUrl,
          { title, description, visibility, tags, scheduleDate }
        );
      }

      const statusCode = result.success ? 200 : 400;
      return res.status(statusCode).json(result);

    } catch (error) {
      console.error('❌ Download and upload controller error:', error);
      
      // Xóa file nếu có lỗi - hỗ trợ cả req.file và req.files
      let fileToDelete = req.file;
      if (!fileToDelete && req.files) {
        fileToDelete = req.files.video?.[0] || req.files.videoFile?.[0];
      }
      
      if (fileToDelete) {
        try {
          const fs = require('fs');
          if (fs.existsSync(fileToDelete.path)) {
            fs.unlinkSync(fileToDelete.path);
          }
        } catch (err) {
          console.error(`⚠️  Không thể xóa file: ${err.message}`);
        }
      }

      return res.status(500).json({
        success: false,
        message: 'Internal server error',
        error: error.message
      });
    }
  }

  /**
   * POST /api/v1/upload/batch-upload
   * Upload nhiều video cùng lúc (tối đa 15 videos)
   * Strategy: Download all videos in parallel FIRST, then upload sequentially
   * Body: {
   *   id: number,
   *   videos: [{sourceUrl, title?, description?, visibility?, tags?, scheduleDate?}]
   * }
   */
  async batchUpload(req, res) {
    try {
      const { id, email, videos } = req.body;

      if (!id && !email) {
        return res.status(400).json({
          success: false,
          message: 'Cần truyền id hoặc email của account'
        });
      }

      if (!videos || !Array.isArray(videos) || videos.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'Cần truyền mảng videos (tối thiểu 1 video)'
        });
      }


      // Validate each video has sourceUrl
      for (let i = 0; i < videos.length; i++) {
        if (!videos[i].sourceUrl) {
          return res.status(400).json({
            success: false,
            message: `Video ${i + 1}: sourceUrl là bắt buộc`
          });
        }
      }

      // Tìm account
      const where = id ? { id } : { email };
      const account = await AccountYoutube.findOne({ where });

      if (!account) {
        return res.status(404).json({
          success: false,
          message: 'Không tìm thấy account trong database'
        });
      }

      console.log(`\n${'='.repeat(60)}`);
      console.log(`📤 BATCH UPLOAD - ${videos.length} VIDEOS`);
      console.log(`📧 Account: ${account.email}`);
      console.log(`${'='.repeat(60)}\n`);

      const VideoDownloadService = require('../services/video.download.service');
      const youtubeUploadService = require('../services/youtube.upload.service');

      // ========== PHASE 1: DOWNLOAD ALL VIDEOS ==========
      console.log(`\n📥 PHASE 1: DOWNLOADING ${videos.length} VIDEOS...`);
      console.log(`⏱️  Start time: ${new Date().toLocaleString()}\n`);

      // Helper: detect Google Drive links which require a logged-in session
      const isDriveLink = (u) => typeof u === 'string' && (u.includes('drive.google.com') || u.includes('docs.google.com') || u.includes('drive.googleusercontent.com'));

      let downloadResults = [];

      // If any Drive link present, download sequentially using a single VideoDownloadService instance
      if (videos.some(v => isDriveLink(v.sourceUrl))) {
        console.log('   ⚠️ Detected Google Drive links - using sequential download with a single logged-in service');
        const downloadService = new VideoDownloadService(account.email);
        for (let index = 0; index < videos.length; index++) {
          const video = videos[index];
          const videoNum = index + 1;
          console.log(`   [${videoNum}/${videos.length}] Starting download: ${video.sourceUrl}`);
          try {
            const downloadResult = await downloadService.downloadVideo(video.sourceUrl, { profileEmail: account.email });
            if (!downloadResult.success) {
              console.log(`   ❌ [${videoNum}/${videos.length}] Download failed: ${downloadResult.message}`);
              downloadResults.push({ index: videoNum, sourceUrl: video.sourceUrl, success: false, phase: 'download', message: downloadResult.message, error: downloadResult.error, videoDetails: video });
              continue;
            }
            console.log(`   ✅ [${videoNum}/${videos.length}] Download complete: ${downloadResult.data.filePath}`);
            downloadResults.push({ index: videoNum, sourceUrl: video.sourceUrl, success: true, phase: 'download', filePath: downloadResult.data.filePath, title: video.title || downloadResult.data.title, description: video.description || downloadResult.data.description, videoDetails: video, downloadService });
          } catch (error) {
            console.error(`   ❌ [${videoNum}/${videos.length}] Download error:`, error.message);
            downloadResults.push({ index: videoNum, sourceUrl: video.sourceUrl, success: false, phase: 'download', message: 'Download failed', error: error.message, videoDetails: video });
          }
        }
      } else {
        // Non-Drive links: download in parallel (existing behavior)
        const downloadPromises = videos.map(async (video, index) => {
          const videoNum = index + 1;
          console.log(`   [${videoNum}/${videos.length}] Starting download: ${video.sourceUrl}`);
          try {
            const downloadService = new VideoDownloadService(`${account.email}-${videoNum}`);
            const downloadResult = await downloadService.downloadVideo(video.sourceUrl, { profileEmail: account.email });
            if (!downloadResult.success) {
              console.log(`   ❌ [${videoNum}/${videos.length}] Download failed: ${downloadResult.message}`);
              return { index: videoNum, sourceUrl: video.sourceUrl, success: false, phase: 'download', message: downloadResult.message, error: downloadResult.error, videoDetails: video };
            }
            console.log(`   ✅ [${videoNum}/${videos.length}] Download complete: ${downloadResult.data.filePath}`);
            return { index: videoNum, sourceUrl: video.sourceUrl, success: true, phase: 'download', filePath: downloadResult.data.filePath, title: video.title || downloadResult.data.title, description: video.description || downloadResult.data.description, videoDetails: video, downloadService };
          } catch (error) {
            console.error(`   ❌ [${videoNum}/${videos.length}] Download error:`, error.message);
            return { index: videoNum, sourceUrl: video.sourceUrl, success: false, phase: 'download', message: 'Download failed', error: error.message, videoDetails: video };
          }
        });
        downloadResults = await Promise.all(downloadPromises);
      }

      const downloadSuccess = downloadResults.filter(r => r.success).length;
      const downloadFailed = downloadResults.length - downloadSuccess;

      console.log(`\n📊 PHASE 1 COMPLETE:`);
      console.log(`   ✅ Downloaded: ${downloadSuccess}/${videos.length}`);
      console.log(`   ❌ Failed: ${downloadFailed}/${videos.length}`);
      console.log(`   ⏱️  End time: ${new Date().toLocaleString()}\n`);

      // If no downloads succeeded, return early
      if (downloadSuccess === 0) {
        return res.json({
          success: false,
          message: 'All downloads failed',
          data: {
            total: videos.length,
            downloaded: 0,
            uploaded: 0,
            failed: videos.length,
            results: downloadResults.map(r => ({
              index: r.index,
              sourceUrl: r.sourceUrl,
              success: false,
              message: r.message || 'Download failed',
              error: r.error
            }))
          }
        });
      }

      // ========== PHASE 2: UPLOAD ALL VIDEOS SEQUENTIALLY ==========
      console.log(`\n📤 PHASE 2: UPLOADING ${downloadSuccess} VIDEOS SEQUENTIALLY...`);
      console.log(`⏱️  Start time: ${new Date().toLocaleString()}\n`);

      const finalResults = [];

      for (const downloadResult of downloadResults) {
        if (!downloadResult.success) {
          // Download failed, add to final results
          finalResults.push({
            index: downloadResult.index,
            sourceUrl: downloadResult.sourceUrl,
            success: false,
            message: downloadResult.message || 'Download failed',
            error: downloadResult.error
          });
          continue;
        }

        const videoNum = downloadResult.index;
        console.log(`\n   [${videoNum}/${videos.length}] Uploading to YouTube: ${downloadResult.filePath}`);

        try {
          // Determine title: prefer user-provided title in videos[].title, then download metadata
          const uploadTitle = downloadResult.title || (downloadResult.videoDetails && downloadResult.videoDetails.title) || 'Untitled';

          // Upload video to YouTube
          const uploadResult = await youtubeUploadService.uploadVideo(
            account.email,
            downloadResult.filePath,
            {
              title: uploadTitle,
              description: downloadResult.description,
              visibility: downloadResult.videoDetails.visibility || 'public',
              tags: downloadResult.videoDetails.tags,
              scheduleDate: downloadResult.videoDetails.scheduleDate
            }
          );

          finalResults.push({
            index: videoNum,
            sourceUrl: downloadResult.sourceUrl,
            success: uploadResult.success,
            message: uploadResult.message,
            videoUrl: uploadResult.data?.videoUrl,
            error: uploadResult.error,
            title: uploadTitle
          });

          if (uploadResult.success) {
            console.log(`   ✅ [${videoNum}/${videos.length}] Upload success: ${uploadResult.data?.videoUrl}`);
            
            // Persist uploaded video record in DB
            try {
              await UploadedVideo.create({
                account_youtube_id: account.id,
                email: account.email,
                video_url: uploadResult.data?.videoUrl,
                title: uploadTitle,
                source_url: downloadResult.sourceUrl,
                status: 'completed',
                uploaded_at: new Date()
              });
            } catch (dbErr) {
              console.warn(`⚠️  Failed to save UploadedVideo record: ${dbErr.message}`);
            }
            
            // Delete downloaded file after successful upload
            if (downloadResult.downloadService) {
              const deleted = downloadResult.downloadService.deleteDownloadedFile(downloadResult.filePath);
              if (deleted) {
                console.log(`   🗑️  [${videoNum}/${videos.length}] Deleted local file`);
              }
            }
          } else {
            console.log(`   ❌ [${videoNum}/${videos.length}] Upload failed: ${uploadResult.message}`);
          }

          // Delay giữa các upload để tránh spam YouTube
          if (videoNum < downloadResults.filter(r => r.success).length) {
            console.log(`   ⏳ Waiting 3s before next upload...`);
            await new Promise(r => setTimeout(r, 3000));
          }

        } catch (error) {
          console.error(`   ❌ [${videoNum}/${videos.length}] Upload error:`, error.message);
          finalResults.push({
            index: videoNum,
            sourceUrl: downloadResult.sourceUrl,
            success: false,
            message: 'Upload failed',
            error: error.message
          });

          // Still delete the file even if upload failed
          if (downloadResult.downloadService) {
            downloadResult.downloadService.deleteDownloadedFile(downloadResult.filePath);
          }
        }
      }

      const uploadSuccess = finalResults.filter(r => r.success).length;
      const uploadFailed = finalResults.length - uploadSuccess;

      console.log(`\n📊 PHASE 2 COMPLETE:`);
      console.log(`   ✅ Uploaded: ${uploadSuccess}/${videos.length}`);
      console.log(`   ❌ Failed: ${uploadFailed}/${videos.length}`);
      console.log(`   ⏱️  End time: ${new Date().toLocaleString()}`);
      console.log(`\n${'='.repeat(60)}`);
      console.log(`🎉 BATCH UPLOAD COMPLETE: ${uploadSuccess}/${videos.length} SUCCESS`);
      console.log(`${'='.repeat(60)}\n`);

      return res.json({
        success: uploadSuccess > 0,
        message: `Uploaded ${uploadSuccess}/${videos.length} videos successfully`,
        data: {
          total: videos.length,
          downloaded: downloadSuccess,
          uploaded: uploadSuccess,
          failed: uploadFailed,
          results: finalResults,
          summary: {
            total: videos.length,
            success: uploadSuccess,
            failed: uploadFailed
          }
        }
      });

    } catch (error) {
      console.error('❌ Batch upload error:', error);
      return res.status(500).json({
        success: false,
        message: 'Internal server error',
        error: error.message
      });
    }
  }

  /**
   * POST /api/v1/upload/batch-upload-files
   * Upload nhiều file video từ máy lên YouTube (tối đa 15 files)
   * Body: FormData with fields:
   *   - id: number (account ID)
   *   - visibility: string (optional)
   *   - scheduleDate: string (optional)
   *   - video_0, video_1, ... video_N: video files
   *   - fileCount: number
   */
  async batchUploadFiles(req, res) {
    try {
      const { id, email, visibility, scheduleDate } = req.body;

      if (!id && !email) {
        return res.status(400).json({
          success: false,
          message: 'Cần truyền id hoặc email của account'
        });
      }

      // req.files is an array when using uploadVideo.array()
      const files = req.files || [];

      if (files.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'Không tìm thấy file nào để upload'
        });
      }


      // Tìm account
      const where = id ? { id } : { email };
      const account = await AccountYoutube.findOne({ where });

      if (!account) {
        return res.status(404).json({
          success: false,
          message: 'Không tìm thấy account trong database'
        });
      }

      console.log(`\n${'='.repeat(60)}`);
      console.log(`📤 BATCH FILE UPLOAD - ${files.length} FILES`);
      console.log(`📧 Account: ${account.email}`);
      console.log(`${'='.repeat(60)}\n`);

      const youtubeUploadService = require('../services/youtube.upload.service');
      const fs = require('fs');
      
      const withOutro = isOn(req.body && req.body.randomOutro);
      const finalResults = [];
      let uploadSuccess = 0;
      let uploadFailed = 0;

      // Upload each file sequentially
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const videoNum = i + 1;
        
        console.log(`\n   [${videoNum}/${files.length}] Uploading file: ${file.originalname}`);
        let outroFile = null; // bản đã ghép âm thanh (nếu có) — xoá cả khi lỗi

        try {
          // Get title from filename (remove extension)
          const title = file.originalname.replace(/\.[^/.]+$/, '');

          // Ghép âm thanh ngẫu nhiên vào cuối (video sau khi ghép dài hơn 3 phút)
          let uploadPath = file.path;
          if (withOutro) {
            const r = await require('../services/video.outro.service').applyRandom(file.path);
            console.log(`   🎲 Ghép ${r.sounds.length} âm thanh (${r.sounds.join(', ')}) → ${Math.round(r.duration)}s`);
            outroFile = r.file;
            uploadPath = r.file;
          }

          const uploadResult = await youtubeUploadService.uploadVideo(
            account.email,
            uploadPath,
            {
              title,
              visibility: visibility || 'public',
              scheduleDate: scheduleDate || undefined
            }
          );

          finalResults.push({
            index: videoNum,
            sourceUrl: file.originalname,
            success: uploadResult.success,
            message: uploadResult.message,
            videoUrl: uploadResult.data?.videoUrl,
            error: uploadResult.error
          });

          if (uploadResult.success) {
            console.log(`   ✅ [${videoNum}/${files.length}] Upload success: ${uploadResult.data?.videoUrl}`);
            uploadSuccess++;
          } else {
            console.log(`   ❌ [${videoNum}/${files.length}] Upload failed: ${uploadResult.message}`);
            uploadFailed++;
          }

          // Delete uploaded file
          try {
            if (outroFile && fs.existsSync(outroFile)) fs.unlinkSync(outroFile);
            if (fs.existsSync(file.path)) {
              fs.unlinkSync(file.path);
              console.log(`   🗑️  [${videoNum}/${files.length}] Deleted local file`);
            }
          } catch (err) {
            console.error(`   ⚠️  Failed to delete file: ${err.message}`);
          }

          // Delay giữa các upload
          if (i < files.length - 1) {
            console.log(`   ⏳ Waiting 3s before next upload...`);
            await new Promise(r => setTimeout(r, 3000));
          }

        } catch (error) {
          console.error(`   ❌ [${videoNum}/${files.length}] Upload error:`, error.message);
          uploadFailed++;
          
          finalResults.push({
            index: videoNum,
            sourceUrl: file.originalname,
            success: false,
            message: 'Upload failed',
            error: error.message
          });

          // Still delete the file
          try {
            if (outroFile && fs.existsSync(outroFile)) fs.unlinkSync(outroFile);
            if (fs.existsSync(file.path)) {
              fs.unlinkSync(file.path);
            }
          } catch (err) {
            console.error(`   ⚠️  Failed to delete file: ${err.message}`);
          }
        }
      }

      console.log(`\n${'='.repeat(60)}`);
      console.log(`🎉 BATCH FILE UPLOAD COMPLETE: ${uploadSuccess}/${files.length} SUCCESS`);
      console.log(`${'='.repeat(60)}\n`);

      return res.json({
        success: uploadSuccess > 0,
        message: `Uploaded ${uploadSuccess}/${files.length} files successfully`,
        data: {
          total: files.length,
          uploaded: uploadSuccess,
          failed: uploadFailed,
          results: finalResults,
          summary: {
            total: files.length,
            success: uploadSuccess,
            failed: uploadFailed
          }
        }
      });

    } catch (error) {
      console.error('❌ Batch file upload error:', error);
      
      // Clean up any uploaded files on error
      if (req.files && Array.isArray(req.files)) {
        const fs = require('fs');
        req.files.forEach(file => {
          try {
            if (fs.existsSync(file.path)) {
              fs.unlinkSync(file.path);
            }
          } catch (err) {
            console.error(`Failed to delete file: ${err.message}`);
          }
        });
      }

      return res.status(500).json({
        success: false,
        message: 'Internal server error',
        error: error.message
      });
    }
  }

  /**
   * GET /api/v1/upload/downloads
   * Lấy danh sách file đã download
   */
  async getDownloadedFiles(req, res) {
    try {
      const files = videoDownloadService.getDownloadedFiles();

      return res.status(200).json({
        success: true,
        message: `Tìm thấy ${files.length} files`,
        data: files
      });

    } catch (error) {
      console.error('❌ Get downloads error:', error);
      return res.status(500).json({
        success: false,
        message: 'Internal server error',
        error: error.message
      });
    }
  }

  /**
   * POST /api/v1/upload/campaigns
   * Tạo upload campaign (xử lý qua cron, 1 campaign / 1 thời điểm)
   * Body: {
   *   id?: number, email?: string,
   *   name?: string,
   *   scheduledStartAt?: string (ISO - khi server bắt đầu),
   *   visibility?: string,
   *   scheduleDate?: string (ISO - ngày YouTube publish),
   *   videos: [{ sourceUrl, title?, description? }]
   * }
   */
  async createUploadCampaign(req, res) {
    try {
      const { id, email, name, visibility, scheduleDate, videos, randomOutro } = req.body;
      const { createUploadCampaign } = require('../services/upload.queue.service');

      if (!id && !email) {
        return res.status(400).json({ success: false, message: 'Cần truyền id hoặc email của account' });
      }
      if (!videos || !Array.isArray(videos) || videos.length === 0) {
        return res.status(400).json({ success: false, message: 'Cần truyền mảng videos (tối thiểu 1)' });
      }
      for (let i = 0; i < videos.length; i++) {
        if (!videos[i].sourceUrl) {
          return res.status(400).json({ success: false, message: `Video ${i + 1}: sourceUrl là bắt buộc` });
        }
      }

      const where = id ? { id } : { email };
      const account = await AccountYoutube.findOne({ where });
      if (!account) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy account' });
      }

      const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 16).replace('T', ' ');
      const campaignName = name || `Upload ${videos.length} video(s) - ${vnNow}`;

      const campaign = await createUploadCampaign({
        name: campaignName,
        accountId: account.id,
        email: account.email,
        videos, // each video may have scheduledStartAt
        options: { visibility: visibility || 'public', scheduleDate: scheduleDate || null, randomOutro: isOn(randomOutro) }
      });

      const timeLabel = campaign.scheduled_start_at || 'ASAP';

      return res.status(201).json({
        success: true,
        message: `Campaign #${campaign.id} đã tạo — ${videos.length} video(s) sẽ upload lúc ${timeLabel}`,
        data: {
          id: campaign.id,
          name: campaign.name,
          status: campaign.status,
          totalVideos: campaign.total_videos,
          scheduledStartAt: campaign.scheduled_start_at
        }
      });

    } catch (error) {
      console.error('❌ Create upload campaign error:', error);
      return res.status(500).json({ success: false, message: 'Internal server error', error: error.message });
    }
  }

  /**
   * POST /api/v1/upload/campaigns/files
   * Tạo upload campaign từ files upload thẳng từ máy tính
   * Multipart form-data:
   *   - video[]: files (tối đa 15)
   *   - id?: number, email?: string
   *   - scheduledStartAt?: string (ISO)
   *   - visibility?: string
   *   - scheduleDate?: string (ISO)
   *   - name?: string
   */
  async createUploadCampaignFiles(req, res) {
    try {
      const { id, email, name, visibility, scheduleDate, randomOutro } = req.body;
      const { createUploadCampaign } = require('../services/upload.queue.service');
      const fs = require('fs');

      if (!id && !email) {
        return res.status(400).json({ success: false, message: 'Cần truyền id hoặc email của account' });
      }

      const files = req.files || [];
      if (files.length === 0) {
        return res.status(400).json({ success: false, message: 'Không tìm thấy file nào' });
      }

      const where = id ? { id } : { email };
      const account = await AccountYoutube.findOne({ where });
      if (!account) {
        files.forEach(f => { try { if (fs.existsSync(f.path)) fs.unlinkSync(f.path); } catch (e) { /* ignore */ } });
        return res.status(404).json({ success: false, message: 'Không tìm thấy account' });
      }

      const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 16).replace('T', ' ');
      const campaignName = name || `Upload ${files.length} file(s) - ${vnNow}`;

      // Per-file schedules sent as scheduledStartAt_0, scheduledStartAt_1, ...
      const videos = files.map((f, i) => ({
        localFilePath: f.path,
        title: (req.body[`title_${i}`] || '').trim() || f.originalname.replace(/\.[^/.]+$/, ''),
        scheduledStartAt: req.body[`scheduledStartAt_${i}`] || null
      }));

      const campaign = await createUploadCampaign({
        name: campaignName,
        accountId: account.id,
        email: account.email,
        videos,
        options: { visibility: visibility || 'public', scheduleDate: scheduleDate || null, deleteAfterUpload: true, randomOutro: isOn(randomOutro) }
      });

      const timeLabel = campaign.scheduled_start_at || 'ASAP';

      return res.status(201).json({
        success: true,
        message: `Campaign #${campaign.id} đã tạo — ${files.length} file(s) sẽ upload lúc ${timeLabel}`,
        data: {
          id: campaign.id,
          name: campaign.name,
          status: campaign.status,
          totalVideos: campaign.total_videos,
          scheduledStartAt: campaign.scheduled_start_at
        }
      });

    } catch (error) {
      console.error('❌ Create upload campaign (files) error:', error);
      return res.status(500).json({ success: false, message: 'Internal server error', error: error.message });
    }
  }

  /**
   * GET /api/v1/upload/campaigns
   * Danh sách upload campaigns với progress
   * @query { status?: string, page?: number, limit?: number }
   */
  async getUploadCampaigns(req, res) {
    try {
      const { UploadCampaign } = require('../models');
      const { status, page = 1, limit = 20 } = req.query;
      const offset = (parseInt(page) - 1) * parseInt(limit);

      const whereClause = status ? { status } : {};

      const { count, rows } = await UploadCampaign.findAndCountAll({
        where: whereClause,
        limit: parseInt(limit),
        offset,
        order: [['createdAt', 'DESC']],
        include: [
          { model: AccountYoutube, as: 'account', attributes: ['id', 'email', 'channel_name'], required: false },
          // include scheduling and local file info so frontend can show details
          { model: UploadedVideo, as: 'videos', attributes: ['id', 'order_index', 'title', 'source_url', 'status', 'video_url', 'error_message', 'uploaded_at', 'scheduled_start_at', 'schedule_date', 'local_file_path'], required: false }
        ]
      });

      // Compute progress counts per campaign and expose detailed per-video info
      const data = rows.map(c => {
        const rawVideos = c.videos || [];
        const videos = rawVideos.map(v => ({
          id: v.id,
          orderIndex: v.order_index,
          title: v.title,
          sourceUrl: v.source_url,
          status: v.status,
          videoUrl: v.video_url,
          errorMessage: v.error_message,
          uploadedAt: v.uploaded_at,
          // scheduling and local path
          scheduledStartAt: v.scheduled_start_at,
          scheduleDate: v.schedule_date,
          localFilePath: v.local_file_path
        }));

        return {
          ...c.toJSON(),
          videos,
          completedVideos: videos.filter(v => v.status === 'completed').length,
          failedVideos: videos.filter(v => v.status === 'failed').length,
          pendingVideos: videos.filter(v => v.status === 'pending').length,
          activeVideos: videos.filter(v => v.status === 'downloading' || v.status === 'uploading').length,
        };
      });

      return res.json({
        success: true,
        data,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total: count,
          totalPages: Math.ceil(count / parseInt(limit))
        }
      });

    } catch (error) {
      console.error('❌ Get upload campaigns error:', error);
      return res.status(500).json({ success: false, message: 'Internal server error', error: error.message });
    }
  }

  /**
   * PATCH /api/v1/upload/campaigns/:id/hold   → status = pending
   * PATCH /api/v1/upload/campaigns/:id/release → status = new
   * DELETE /api/v1/upload/campaigns/:id        → status = done (cancel)
   */
  async updateUploadCampaignStatus(req, res) {
    try {
      const { UploadCampaign } = require('../models');
      const { id } = req.params;
      const { action } = req.body; // 'hold' | 'release' | 'cancel'

      const campaign = await UploadCampaign.findByPk(id);
      if (!campaign) {
        return res.status(404).json({ success: false, message: 'Campaign not found' });
      }

      if (action === 'cancel') {
        // Cancel = hard delete campaign + all videos, and cleanup local files
        const videos = await UploadedVideo.findAll({
          where: { campaign_id: id },
          attributes: ['id', 'local_file_path']
        });

        const fileCleanupResults = videos.map((v) => deleteLocalVideoFile(v.local_file_path));
        const fileErrors = fileCleanupResults.filter((r) => r.error);

        if (fileErrors.length > 0) {
          return res.status(500).json({
            success: false,
            message: 'Không thể dọn một số file local khi cancel campaign',
            data: {
              campaignId: Number(id),
              errors: fileErrors.slice(0, 20)
            }
          });
        }

        const deletedFiles = fileCleanupResults.filter((r) => r.deleted).length;
        const missingFiles = fileCleanupResults.filter((r) => !r.found).length;
        const deletedVideos = await UploadedVideo.destroy({ where: { campaign_id: id } });
        await campaign.destroy();

        return res.json({
          success: true,
          message: 'Campaign đã được xóa',
          data: {
            id: Number(id),
            status: 'deleted',
            deletedVideos,
            deletedFiles,
            missingFiles
          }
        });
      }

      const statusMap = { hold: 'pending', release: 'new' };
      const newStatus = statusMap[action];
      if (!newStatus) {
        return res.status(400).json({ success: false, message: 'action must be hold | release | cancel' });
      }

      await campaign.update({ status: newStatus });
      return res.json({ success: true, data: { id: campaign.id, status: newStatus } });

    } catch (error) {
      console.error('❌ Update campaign status error:', error);
      return res.status(500).json({ success: false, message: 'Internal server error', error: error.message });
    }
  }

  /**
   * GET /api/v1/upload/videos
   * Lấy danh sách video đã upload lên YouTube
   * @query { page?: number, limit?: number, search?: string }
   */
  async getUploadedVideos(req, res) {
    try {
      const { page = 1, limit = 20, search = '' } = req.query;
      const offset = (parseInt(page) - 1) * parseInt(limit);

      // Build where clause for search
      const whereClause = search
        ? {
            [Op.or]: [
              { email: { [Op.like]: `%${search}%` } },
              { title: { [Op.like]: `%${search}%` } },
              { video_url: { [Op.like]: `%${search}%` } },
              { source_url: { [Op.like]: `%${search}%` } }
            ]
          }
        : {};

      // Query with pagination
      const { count, rows } = await UploadedVideo.findAndCountAll({
        where: whereClause,
        limit: parseInt(limit),
        offset: offset,
        order: [['created_at', 'DESC']], // Use snake_case because model has underscored: true
        include: [
          {
            model: AccountYoutube,
            as: 'account',
            attributes: ['id', 'email', 'channel_name', 'channel_link'],
            required: false
          }
        ]
      });

      return res.status(200).json({
        success: true,
        data: rows,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total: count,
          totalPages: Math.ceil(count / parseInt(limit))
        }
      });

    } catch (error) {
      console.error('❌ Get uploaded videos error:', error);
      return res.status(500).json({
        success: false,
        message: 'Internal server error',
        error: error.message
      });
    }
  }
  /**
   * DELETE /api/v1/upload/campaigns/:campaignId/videos/:videoId
   * Xóa 1 video khỏi campaign (chỉ khi chưa completed)
   */
  async deleteUploadVideo(req, res) {
    try {
      const { UploadCampaign } = require('../models');
      const { campaignId, videoId } = req.params;

      const video = await UploadedVideo.findOne({
        where: { id: videoId, campaign_id: campaignId }
      });
      if (!video) {
        return res.status(404).json({ success: false, message: 'Video not found' });
      }
      if (video.status === 'completed') {
        return res.status(400).json({ success: false, message: 'Không thể xóa video đã upload xong' });
      }

      const fileDeleteResult = deleteLocalVideoFile(video.local_file_path);
      if (fileDeleteResult.error) {
        return res.status(500).json({
          success: false,
          message: `Không thể xóa file local: ${fileDeleteResult.error}`,
          data: { localFilePath: video.local_file_path, resolvedPath: fileDeleteResult.path }
        });
      }

      await video.destroy();

      // Nếu campaign không còn video pending nào → mark done
      const remaining = await UploadedVideo.count({
        where: { campaign_id: campaignId, status: { [Op.notIn]: ['completed', 'failed', 'skipped'] } }
      });
      const campaign = await UploadCampaign.findByPk(campaignId);
      if (campaign && remaining === 0 && campaign.status !== 'done') {
        await campaign.update({ status: 'done' });
      }

      return res.json({
        success: true,
        message: 'Đã xóa video',
        data: {
          localFile: {
            requestedPath: video.local_file_path || null,
            resolvedPath: fileDeleteResult.path,
            found: fileDeleteResult.found,
            deleted: fileDeleteResult.deleted
          }
        }
      });
    } catch (error) {
      console.error('❌ Delete upload video error:', error);
      return res.status(500).json({ success: false, message: 'Internal server error', error: error.message });
    }
  }
}

module.exports = new UploadController();
