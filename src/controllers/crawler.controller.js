const fs = require('fs');
const path = require('path');
const multer = require('multer');
const crawler = require('../services/video.crawler.service');
const outro = require('../services/video.outro.service');
const { successResponse, errorResponse } = require('../helpers/response.helper');

/** Tóm tắt job cho danh sách (không kèm toàn bộ video) */
function summarize(job) {
  if (job.type === 'download') {
    return { ...job, items: undefined, count: job.items.length, done: job.items.filter(i => i.status === 'done' || i.status === 'exists').length };
  }
  return {
    ...job,
    targets: job.targets.map(t => ({ ...t, videos: undefined, count: t.videos.length })),
  };
}

/** POST /api/v1/crawler/jobs  { urls: string[] | string, max?: number } */
exports.create = (req, res) => {
  try {
    let { urls, max } = req.body || {};
    if (typeof urls === 'string') urls = urls.split(/\r?\n/);
    if (!Array.isArray(urls)) return res.status(400).json(errorResponse('urls phải là mảng link hoặc chuỗi nhiều dòng'));
    const job = crawler.createJob(urls, { max });
    return res.json(successResponse(job, 'Đã bắt đầu crawl'));
  } catch (e) {
    return res.status(400).json(errorResponse(e.message));
  }
};

/** GET /api/v1/crawler/jobs */
exports.list = (req, res) => res.json(successResponse(crawler.listJobs().map(summarize)));

/** GET /api/v1/crawler/jobs/:id  (kèm danh sách video) */
exports.get = (req, res) => {
  const job = crawler.getJob(req.params.id);
  if (!job) return res.status(404).json(errorResponse('Không tìm thấy job'));
  return res.json(successResponse(job));
};

/** GET /api/v1/crawler/jobs/:id/uploads → { [uploadId]: { status, videoUrl, error } } (trạng thái upload YouTube) */
exports.uploads = async (req, res) => {
  try {
    const job = crawler.getJob(req.params.id);
    if (!job) return res.status(404).json(errorResponse('Không tìm thấy job'));
    const ids = (job.items || []).map(i => i.uploadId).filter(Boolean);
    return res.json(successResponse(await require('../services/video.publish.service').uploadStates(ids)));
  } catch (e) {
    return res.status(500).json(errorResponse(e.message));
  }
};

/** GET /api/v1/crawler/cookies  → { tiktok: { count, loggedIn, updatedAt, appliedAt } | null, douyin: ... } */
exports.cookieStatus = (req, res) => res.json(successResponse(crawler.cookieStatus()));

/** PUT /api/v1/crawler/cookies/:platform  { cookies: string }  (JSON export hoặc chuỗi "a=1; b=2") */
exports.saveCookies = (req, res) => {
  try {
    const data = crawler.saveCookies(req.params.platform, (req.body || {}).cookies);
    return res.json(successResponse(data, `Đã lưu ${data.count} cookie, sẽ nạp ở lần lấy link tới`));
  } catch (e) {
    return res.status(400).json(errorResponse(e.message));
  }
};

/** DELETE /api/v1/crawler/cookies/:platform */
exports.clearCookies = (req, res) => res.json(successResponse(crawler.clearCookies(req.params.platform), 'Đã xoá cookie đã lưu'));

/**
 * POST /api/v1/crawler/downloads
 * { items: CrawledVideo[] }  (từ kết quả crawl) hoặc { urls: string[] | string }  (link video dán tay)
 */
exports.download = (req, res) => {
  try {
    let { items, urls, outro } = req.body || {};
    if (!items) {
      if (typeof urls === 'string') urls = urls.split(/\r?\n/);
      items = (Array.isArray(urls) ? urls : []).map(u => String(u).trim()).filter(Boolean).map(url => ({ url }));
    }
    const job = crawler.createDownloadJob(items, { outro: outro || null });
    return res.json(successResponse(job, `Đã xếp hàng tải ${job.items.length} video${job.outro ? ` (ghép ${job.outro} vào cuối)` : ''}`));
  } catch (e) {
    return res.status(400).json(errorResponse(e.message));
  }
};

/**
 * POST /api/v1/crawler/publish
 * { items: [{ url, id?, desc?, type?, createTime? }] | urls, accountId, outro?, scheduleStart?, intervalMinutes?,
 *   descriptionExtra?, includeSource?, oldestFirst? }
 * Tải từng video → ghép âm thanh → xếp vào hàng đợi upload YouTube của kênh `accountId`, hẹn giờ công khai.
 */
exports.publish = async (req, res) => {
  try {
    const b = req.body || {};
    let items = b.items;
    if (!items) {
      let urls = b.urls;
      if (typeof urls === 'string') urls = urls.split(/\r?\n/);
      items = (Array.isArray(urls) ? urls : []).map(u => String(u).trim()).filter(Boolean).map(url => ({ url }));
    }
    if (!Array.isArray(items) || !items.length) return res.status(400).json(errorResponse('Chưa có video nào để đăng'));
    if (b.oldestFirst) items = [...items].reverse();
    const publisher = require('../services/video.publish.service');
    const plan = await publisher.createPlan({
      accountId: b.accountId, scheduleStart: b.scheduleStart || null, intervalMinutes: b.intervalMinutes,
      descriptionExtra: b.descriptionExtra, includeSource: b.includeSource, total: items.length,
    });
    const job = crawler.createDownloadJob(items, { outro: b.outro || null, publish: plan });
    plan.total = job.items.length;
    return res.json(successResponse(job, `Đã xếp hàng ${job.items.length} video để tải và đăng lên ${plan.email}`));
  } catch (e) {
    return res.status(400).json(errorResponse(e.message));
  }
};

/** POST /api/v1/crawler/jobs/:id/cancel  — job tải dừng sau video đang tải dở */
exports.cancel = (req, res) => {
  const job = crawler.getJob(req.params.id);
  if (!job) return res.status(404).json(errorResponse('Không tìm thấy job'));
  job.cancelled = true;
  return res.json(successResponse({ id: job.id }, 'Đã yêu cầu dừng'));
};

/** GET /api/v1/crawler/sounds  → [{ name, size, duration }]  (file .wav trong sounds/) */
exports.listSounds = async (req, res) => {
  try {
    return res.json(successResponse(await outro.listSounds()));
  } catch (e) {
    return res.status(500).json(errorResponse(e.message));
  }
};

const soundUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => { fs.mkdirSync(outro.SOUNDS_DIR, { recursive: true }); cb(null, outro.SOUNDS_DIR); },
    filename: (req, file, cb) => {
      // multer đọc tên file là latin1 → đổi lại UTF-8 cho tên tiếng Việt/Trung
      const raw = Buffer.from(file.originalname, 'latin1').toString('utf8');
      const base = path.basename(raw, path.extname(raw)).replace(/[^\p{L}\p{N}._ -]/gu, '_').trim().slice(0, 80) || 'sound';
      let name = `${base}.wav`;
      for (let i = 2; fs.existsSync(path.join(outro.SOUNDS_DIR, name)); i++) name = `${base}-${i}.wav`;
      cb(null, name);
    },
  }),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!/\.wav$/i.test(file.originalname)) return cb(new Error('Chỉ nhận file .wav'));
    cb(null, true);
  },
}).single('file');

/** POST /api/v1/crawler/sounds  (multipart, field "file") */
exports.uploadSound = (req, res) => {
  soundUpload(req, res, async (err) => {
    if (err) return res.status(400).json(errorResponse(err.message));
    if (!req.file) return res.status(400).json(errorResponse('Chưa chọn file'));
    try {
      const info = await outro.probe(req.file.path);
      if (!(info.duration > 0)) throw new Error('File không đọc được (không phải wav hợp lệ?)');
      return res.json(successResponse({ name: req.file.filename, size: req.file.size, duration: info.duration }, 'Đã thêm file âm thanh'));
    } catch (e) {
      try { fs.unlinkSync(req.file.path); } catch (_) { /* ignore */ }
      return res.status(400).json(errorResponse(e.message));
    }
  });
};
