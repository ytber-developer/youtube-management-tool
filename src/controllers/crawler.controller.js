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
 * POST /api/v1/crawler/downloads — tải thử video về downloads/ (không đăng)
 * { urls: string[] | string }  (link video dán tay)
 */
exports.download = (req, res) => {
  try {
    let { urls } = req.body || {};
    if (typeof urls === 'string') urls = urls.split(/\r?\n/);
    const items = (Array.isArray(urls) ? urls : []).map(u => String(u).trim()).filter(Boolean).map(url => ({ url }));
    const job = crawler.createDownloadJob(items, {});
    return res.json(successResponse(job, `Đã xếp hàng tải ${job.items.length} video`));
  } catch (e) {
    return res.status(400).json(errorResponse(e.message));
  }
};

/** DELETE /api/v1/crawler/jobs/:id  — xoá job + dữ liệu crawl đã lưu (sau khi đã tải CSV) */
exports.removeJob = (req, res) => {
  try {
    crawler.deleteJob(req.params.id);
    return res.json(successResponse({ id: req.params.id }, 'Đã xoá dữ liệu'));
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

// ─── Hẹn giờ đăng từ file CSV (link_video, channel_name, time) ───────────────

const schedule = require('../services/video.schedule.service');

/** POST /api/v1/crawler/schedule/preview { rows:[{link,channelName,time}] } → kiểm tra từng dòng, không ghi DB */
exports.schedulePreview = async (req, res) => {
  try {
    return res.json(successResponse(await schedule.validate((req.body || {}).rows)));
  } catch (e) {
    return res.status(400).json(errorResponse(e.message));
  }
};

/** POST /api/v1/crawler/schedule { rows } → tạo bản ghi hẹn giờ cho các dòng hợp lệ */
exports.scheduleCreate = async (req, res) => {
  try {
    const r = await schedule.create((req.body || {}).rows);
    return res.json(successResponse(r, r.created ? `Đã hẹn giờ ${r.created} video${r.skipped ? ` (bỏ ${r.skipped} dòng lỗi)` : ''}` : 'Không có dòng nào hợp lệ'));
  } catch (e) {
    return res.status(400).json(errorResponse(e.message));
  }
};

/** GET /api/v1/crawler/scheduled → các bản ghi hẹn giờ + trạng thái */
exports.scheduleList = async (req, res) => {
  try {
    return res.json(successResponse(await schedule.list()));
  } catch (e) {
    return res.status(500).json(errorResponse(e.message));
  }
};

/** DELETE /api/v1/crawler/scheduled/:id */
exports.scheduleRemove = async (req, res) => {
  try {
    await schedule.remove(req.params.id);
    return res.json(successResponse({ id: Number(req.params.id) }, 'Đã xoá'));
  } catch (e) {
    return res.status(400).json(errorResponse(e.message));
  }
};

/** POST /api/v1/crawler/scheduled/:id/retry */
exports.scheduleRetry = async (req, res) => {
  try {
    await schedule.retry(req.params.id);
    return res.json(successResponse({ id: Number(req.params.id) }, 'Đã xếp chạy lại'));
  } catch (e) {
    return res.status(400).json(errorResponse(e.message));
  }
};
