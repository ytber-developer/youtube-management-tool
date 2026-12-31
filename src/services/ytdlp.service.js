const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

/**
 * yt-dlp (kèm curl_cffi để giả dấu vân tay TLS của Chrome) — lấy danh sách + tải video TikTok
 * không cần mở trình duyệt, không cần cookie. Gọi API trực tiếp bằng curl/axios thì TikTok chặn
 * (thiếu chữ ký X-Bogus và TLS khác Chrome), nên không tự viết.
 *
 * Cài: `npm run crawler:setup` → .venv-ytdlp/ (gitignored). Tìm theo thứ tự: env YTDLP_BIN,
 * .venv-ytdlp/bin/yt-dlp, yt-dlp trong PATH.
 * Douyin: yt-dlp không có trang user và video lẻ cần cookie → vẫn dùng Chrome (video.crawler.service).
 */

const ROOT = path.join(__dirname, '../..');

function run(bin, args, { timeout = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { maxBuffer: 256 * 1024 * 1024, timeout }, (err, stdout, stderr) => {
      if (err) {
        const msg = String(stderr || '').split('\n').filter(l => /ERROR/.test(l)).pop() || err.message;
        const e = new Error(msg.replace(/^ERROR:\s*/, '').trim());
        e.stderr = stderr;
        return reject(e);
      }
      resolve({ stdout, stderr });
    });
  });
}

class YtdlpService {
  constructor() {
    this._bin = undefined; // undefined = chưa dò, null = không có
  }

  /** Đường dẫn yt-dlp dùng được (có curl_cffi), hoặc null. Kết quả được nhớ lại. */
  async bin() {
    if (this._bin !== undefined) return this._bin;
    const win = process.platform === 'win32';
    const candidates = [
      process.env.YTDLP_BIN,
      path.join(ROOT, '.venv-ytdlp', win ? 'Scripts' : 'bin', win ? 'yt-dlp.exe' : 'yt-dlp'),
      'yt-dlp',
    ].filter(Boolean);
    for (const c of candidates) {
      if (path.isAbsolute(c) && !fs.existsSync(c)) continue;
      try {
        const { stdout } = await run(c, ['--list-impersonate-targets'], { timeout: 20000 });
        if (/curl_cffi/.test(stdout)) {
          this._bin = c;
          console.log(`🧰 [YTDLP] Dùng ${c}`);
          return c;
        }
      } catch (_) { /* thử cái tiếp */ }
    }
    console.log('ℹ️ [YTDLP] Chưa có yt-dlp (chạy `npm run crawler:setup`) → TikTok dùng Chrome');
    this._bin = null;
    return null;
  }

  async available() {
    return !!(await this.bin());
  }

  /**
   * Danh sách video của 1 user TikTok (không tải). Trả mảng theo định dạng của video.crawler.service.
   * @param {string} url  https://www.tiktok.com/@user
   * @param {number} max
   */
  async listTiktokUser(url, max) {
    const bin = await this.bin();
    if (!bin) throw new Error('Chưa cài yt-dlp');
    const { stdout } = await run(bin, [
      '--flat-playlist', '--impersonate', 'chrome', '--no-warnings',
      '-I', `1:${max}`, '-J', url,
    ], { timeout: 10 * 60 * 1000 });
    const data = JSON.parse(stdout);
    return (data.entries || []).filter(e => e && e.id).map(e => {
      const thumbs = Array.isArray(e.thumbnails) ? e.thumbnails : [];
      const user = e.uploader || (String(e.url).match(/@([^/]+)/) || [])[1] || '';
      return {
        id: String(e.id),
        url: e.url || `https://www.tiktok.com/@${user}/video/${e.id}`,
        type: 'video',
        desc: e.description || e.title || '',
        createTime: e.timestamp || null,
        duration: e.duration || null,
        cover: (thumbs.find(t => /cover/i.test(t.id || '')) || thumbs[thumbs.length - 1] || {}).url || null,
        playCount: e.view_count ?? null,
        likeCount: e.like_count ?? null,
        pinned: false,
        author: { id: user, nickname: e.channel || '', secUid: e.channel_id || '' },
        media: [],
      };
    });
  }

  /**
   * Tải 1 video: bản H.264 nét nhất (không watermark — bản "download" có watermark bị yt-dlp xếp cuối).
   * @param {string} url
   * @param {string} destNoExt  đường dẫn file, chưa có đuôi
   * @param {object} [info]  nếu truyền vào, được điền { id, description, title, uploader } của video
   * @returns {Promise<string>} đường dẫn file đã tải
   */
  async download(url, destNoExt, info = null) {
    const bin = await this.bin();
    if (!bin) throw new Error('Chưa cài yt-dlp');
    fs.mkdirSync(path.dirname(destNoExt), { recursive: true });
    const { stdout } = await run(bin, [
      '--impersonate', 'chrome', '--no-playlist', '--no-warnings', '--no-progress',
      '-S', 'vcodec:h264,res,br', '--merge-output-format', 'mp4',
      '-o', `${destNoExt}.%(ext)s`,
      '--print', 'after_move:INFO:%(.{id,description,title,uploader})j',
      '--print', 'after_move:filepath', url,
    ], { timeout: 10 * 60 * 1000 });
    const lines = stdout.trim().split('\n');
    const infoLine = lines.find(l => l.startsWith('INFO:'));
    if (info && infoLine) { try { Object.assign(info, JSON.parse(infoLine.slice(5))); } catch (_) { /* không có caption cũng được */ } }
    const file = lines.filter(l => !l.startsWith('INFO:')).pop();
    if (!file || !fs.existsSync(file)) throw new Error('yt-dlp không trả về file');
    return file;
  }
}

module.exports = new YtdlpService();
