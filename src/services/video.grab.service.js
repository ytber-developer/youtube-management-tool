const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { pause } = require('../helpers/human.helper');

/**
 * Tải video TikTok / Douyin từ danh sách link (kết quả crawl hoặc link dán tay).
 *
 * - Link file gốc (không watermark) lấy từ lúc crawl (`item.media`). Link này hết hạn sau vài giờ,
 *   hoặc link dán tay thì chưa có → mở trang video trong Chrome crawler để đọc link mới
 *   (TikTok: JSON nhúng trong trang; Douyin: API /aweme/v1/web/aweme/detail/).
 * - Tải bằng Node với đúng User-Agent + cookie của Chrome crawler (CDN TikTok kiểm tra tt_chain_token).
 * - File: downloads/<platform>/<user>/<id>.mp4, kèm index.json (mô tả, ngày đăng, link gốc).
 *   File đã có thì bỏ qua → chạy lại job không tải trùng.
 */

const ROOT = path.join(__dirname, '../..');
const OUT_DIR = path.join(ROOT, 'downloads');
const REFERER = { tiktok: 'https://www.tiktok.com/', douyin: 'https://www.douyin.com/' };
const MIN_BYTES = 50 * 1024;

/** Link video (đầy đủ, rút gọn, text share) → { platform, id, type, url } */
function parseVideoUrl(raw) {
  let s = String(raw || '').trim();
  const m = s.match(/https?:\/\/[^\s]+/);
  if (m) s = m[0];
  if (!/^https?:\/\//.test(s)) s = 'https://' + s;
  let host;
  try { host = new URL(s).hostname; } catch (_) { return { error: `Link không hợp lệ: ${raw}` }; }
  const platform = /tiktok\.com$/.test(host) ? 'tiktok' : /douyin\.com$/.test(host) ? 'douyin' : null;
  if (!platform) return { error: `Không phải link TikTok/Douyin: ${raw}` };
  const v = s.match(/\/(video|photo|note)\/(\d{8,})/);
  const modal = s.match(/[?&](?:modal_id|vid)=(\d{8,})/);
  const id = v ? v[2] : modal ? modal[1] : null;
  const type = v && v[1] !== 'video' ? 'photo' : 'video';
  if (platform === 'douyin' && id) {
    return { platform, id, type, url: `https://www.douyin.com/${type === 'photo' ? 'note' : 'video'}/${id}` };
  }
  return { platform, id, type, url: s }; // TikTok giữ nguyên link (cần @user); link rút gọn → id null, mở trang để biết
}

function safeName(s) {
  return String(s || '').replace(/[^\w.-]/g, '_').slice(0, 80) || 'khac';
}

function itemDir(item) {
  return path.join(OUT_DIR, item.platform, safeName(item.author?.id || item.urlUser || 'khac'));
}

function existingFile(item) {
  if (!item.id) return null;
  const f = path.join(itemDir(item), `${item.id}.mp4`);
  try { return fs.statSync(f).size > MIN_BYTES ? f : null; } catch (_) { return null; }
}

function writeManifest(item, file) {
  const dir = path.dirname(file);
  const mf = path.join(dir, 'index.json');
  let data = {};
  try { data = JSON.parse(fs.readFileSync(mf, 'utf8')); } catch (_) { /* mới */ }
  data[item.id] = {
    id: item.id, platform: item.platform, url: item.url, desc: item.desc || '',
    createTime: item.createTime || null, author: item.author || null,
    file: path.basename(file), downloadedAt: new Date().toISOString(),
    ...(item.outro ? { outro: item.outro, original: path.basename(item.original || '') } : {}),
  };
  fs.writeFileSync(mf, JSON.stringify(data, null, 2));
}

class VideoGrabService {
  constructor() {
    this.parseVideoUrl = parseVideoUrl;
  }

  /** getPage(platform) → { page, ua }: Chrome crawler chỉ mở khi cần (Douyin, hoặc TikTok khi yt-dlp không dùng được) */
  _pageGetter() {
    const crawler = require('./video.crawler.service');
    const browserService = require('./browser.service');
    let page = null;
    let ua = null;
    const cookiesApplied = new Set();
    return async (platform) => {
      if (!page) {
        ({ page } = await browserService.launchBrowser(false, crawler.CRAWLER_PROFILE));
        ua = await page.browser().userAgent();
      }
      if (!cookiesApplied.has(platform)) {
        await crawler._applySavedCookies(page, platform);
        cookiesApplied.add(platform);
      }
      return { page, ua };
    };
  }

  /**
   * Tải 1 video từ link (dùng bởi hàng đợi upload hẹn giờ).
   * @returns {Promise<{ file: string, item: object }>} file = đường dẫn tuyệt đối; item.desc = caption nếu lấy được
   */
  async fetchOne(link, onMessage = () => {}) {
    const p = parseVideoUrl(link);
    if (p.error) throw new Error(p.error);
    const item = { ...p, desc: '', media: [], status: 'running', author: null };
    await this._grabOne(this._pageGetter(), item, onMessage);
    if (item.status === 'skipped') throw new Error(item.error || 'Không tải được (bài ảnh?)');
    if (!item.file) throw new Error(item.error || 'Tải thất bại');
    return { file: path.join(ROOT, item.file), item };
  }

  /** Chạy 1 job tải (gọi từ hàng đợi của video.crawler.service). */
  async run(job) {
    const getPage = this._pageGetter();
    const publisher = require('./video.publish.service');
    const todo = job.items.filter(i => i.status === 'pending');
    console.log(`⬇️ [GRAB] Job ${job.id}: ${todo.length} link`);

    let n = 0;
    for (const item of todo) {
      if (job.cancelled) {
        item.status = 'skipped';
        item.error = 'Đã huỷ';
        continue;
      }
      n++;
      item.status = 'running';
      job.message = `Đang tải ${n}/${todo.length}`;
      try {
        // Đăng YouTube: video này đã có trong hàng đợi/đã đăng lên kênh này → bỏ qua, khỏi tải lại
        if (job.publish) {
          const dup = await publisher.findDuplicate(job.publish, item);
          if (dup) {
            item.status = 'skipped';
            item.error = `Đã xếp hàng/đăng lên kênh này rồi (upload #${dup.id}, ${dup.status})`;
            continue;
          }
        }
        const say = msg => { job.message = `${n}/${todo.length}: ${msg}`; };
        await this._grabOne(getPage, item, say);
        if (job.outro && (item.status === 'done' || item.status === 'exists')) await this._applyOutro(item, job.outro, say);
        if (job.publish && (item.status === 'done' || item.status === 'exists')) {
          say('xếp vào hàng đợi upload YouTube');
          await publisher.enqueue(job.publish, item).catch(e => {
            item.status = 'failed';
            item.error = `Xếp hàng upload lỗi (file đã tải vẫn còn ${item.file}): ${e.message}`;
            throw new Error(item.error);
          });
        }
      } catch (e) {
        item.status = 'failed';
        item.error = e.message;
        console.error(`❌ [GRAB] ${item.url}: ${e.message}`);
      }
      // TikTok chặn IP tạm thời nếu tải dồn dập → giãn cách
      await pause(1500, 3000);
    }
    if (job.publish) await publisher.finish(job.publish);
    const count = s => job.items.filter(i => i.status === s).length;
    console.log(`✅ [GRAB] Job ${job.id}: ${count('done')} tải mới, ${count('exists')} đã có, ${count('skipped')} bỏ qua, ${count('failed')} lỗi`);
  }

  /** TikTok qua yt-dlp; bị chặn IP tạm thời thì chờ rồi thử lại 1 lần. Trả file hoặc null (→ dùng Chrome). */
  /**
   * Douyin không cần Chrome: trang share công khai iesdouyin.com/share/video/<id>/ (giao diện mobile)
   * nhúng sẵn JSON (window._ROUTER_DATA) có thông tin video + link phát. Link "playwm" có watermark,
   * "play" thì không; thử 1080p trước rồi 720p. Trả file hoặc null (→ dùng Chrome).
   */
  async _grabDouyinShare(item, onMessage) {
    if (item.platform !== 'douyin' || !item.id) return null;
    const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
    try {
      onMessage('đọc trang share Douyin');
      const res = await axios.get(`https://www.iesdouyin.com/share/video/${item.id}/`, {
        headers: { 'User-Agent': UA }, timeout: 30000, responseType: 'text',
      });
      const m = String(res.data).match(/window\._ROUTER_DATA\s*=\s*(\{[\s\S]*?\})<\/script>/);
      if (!m) throw new Error('Trang share không có dữ liệu video');
      const loader = JSON.parse(m[1]).loaderData || {};
      const info = Object.values(loader).find(v => v && v.videoInfoRes)?.videoInfoRes?.item_list?.[0];
      if (!info) throw new Error('Không tìm thấy video trong trang share (video bị xoá/riêng tư?)');
      if (Array.isArray(info.images) && info.images.length) {
        item.type = 'photo';
        return null;
      }
      item.desc = item.desc || info.desc || '';
      item.createTime = item.createTime || info.create_time || null;
      if (!item.author?.id) {
        item.author = { id: info.author?.unique_id || info.author?.short_id || info.author?.sec_uid || '', nickname: info.author?.nickname || '', secUid: info.author?.sec_uid || '' };
      }
      const vid = info.video?.play_addr?.uri;
      const fallback = (info.video?.play_addr?.url_list || []).map(u => u.replace('/playwm/', '/play/'));
      const urls = vid
        ? ['1080p', '720p'].map(r => `https://aweme.snssdk.com/aweme/v1/play/?line=0&ratio=${r}&video_id=${vid}`).concat(fallback)
        : fallback;
      const dir = itemDir(item);
      fs.mkdirSync(dir, { recursive: true });
      const dest = path.join(dir, `${item.id}.mp4`);
      let last = null;
      for (const url of urls) {
        try {
          await this._download(url, dest, { ua: UA, cookie: '', platform: 'douyin' }, b => {
            item.size = b;
            onMessage(`${(b / 1048576).toFixed(1)} MB`);
          });
          return dest;
        } catch (e) { last = e.message; }
      }
      throw new Error(last || 'Không có link video');
    } catch (e) {
      item.error = e.message;
      console.warn(`⚠️ [GRAB] Douyin share lỗi ${item.id}: ${e.message} → dùng Chrome`);
      return null;
    }
  }

  async _grabWithYtdlp(item, onMessage) {
    const ytdlp = require('./ytdlp.service');
    if (item.platform !== 'tiktok' || !(await ytdlp.available())) return null;
    const dest = path.join(itemDir(item), String(item.id));
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        onMessage(attempt === 1 ? 'đang tải (yt-dlp)' : 'thử lại (yt-dlp)');
        const meta = {};
        const file = await ytdlp.download(item.url, dest, meta);
        item.desc = item.desc || meta.description || meta.title || '';
        // Bài ảnh: yt-dlp chỉ tải được nhạc nền (.m4a/.mp3) → không phải video
        if (path.extname(file).toLowerCase() !== '.mp4') {
          try { fs.unlinkSync(file); } catch (_) { /* ignore */ }
          item.type = 'photo';
          return null;
        }
        return file;
      } catch (e) {
        item.error = e.message;
        if (/photo|image|no video formats|Unsupported URL/i.test(e.message)) {
          item.type = 'photo';
          return null;
        }
        if (attempt === 1 && /blocked|429|Too Many/i.test(e.message)) {
          onMessage('TikTok chặn tạm, chờ 20 giây');
          await pause(20000, 25000);
          continue;
        }
        console.warn(`⚠️ [GRAB] yt-dlp lỗi ${item.id}: ${e.message} → dùng Chrome`);
        return null;
      }
    }
    return null;
  }

  async _grabOne(getPage, item, onMessage) {
    if (item.type === 'photo') {
      item.status = 'skipped';
      item.error = 'Bài ảnh (không phải video)';
      return;
    }
    if (!item.author?.id) {
      const u = String(item.url).match(/tiktok\.com\/@([^/?#]+)/);
      if (u) item.urlUser = decodeURIComponent(u[1]);
    }

    let file = existingFile(item);
    if (file) return this._finish(item, file, 'exists');

    // Link rút gọn v.douyin.com → theo redirect (không cần Chrome) để biết id
    if (!item.id && item.platform === 'douyin') {
      try {
        const r = await axios.get(item.url, { maxRedirects: 5, timeout: 20000, headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' } });
        const p = parseVideoUrl(r.request?.res?.responseUrl || '');
        if (p.id) { item.id = p.id; item.type = p.type; }
      } catch (_) { /* để Chrome xử lý */ }
      if (item.id && (file = existingFile(item))) return this._finish(item, file, 'exists');
    }

    // 0) Không cần Chrome (chỉ khi đã biết id; link rút gọn TikTok → mở trang trước):
    //    TikTok qua yt-dlp, Douyin qua trang share công khai
    if (item.id) {
      file = item.platform === 'douyin'
        ? await this._grabDouyinShare(item, onMessage)
        : await this._grabWithYtdlp(item, onMessage);
      if (file) return this._finish(item, file, 'done');
      if (item.type === 'photo') {
        item.status = 'skipped';
        item.error = 'Bài ảnh (không phải video)';
        return;
      }
    }

    const { page, ua } = await getPage(item.platform);

    // 1) Link file có sẵn từ lúc crawl
    if (item.media.length) {
      file = await this._tryMedia(page, ua, item, onMessage);
      if (file) return this._finish(item, file, 'done');
    }

    // 2) Mở trang video để lấy link mới
    onMessage('lấy link mới từ trang video');
    await this._refreshFromPage(page, item);
    if (item.type === 'photo') {
      item.status = 'skipped';
      item.error = 'Bài ảnh (không phải video)';
      return;
    }
    file = existingFile(item);
    if (file) return this._finish(item, file, 'exists');
    if (!item.media.length) throw new Error('Không tìm thấy link file video trên trang');
    file = await this._tryMedia(page, ua, item, onMessage);
    if (!file) throw new Error(item.error || 'Tải thất bại với mọi link file');
    return this._finish(item, file, 'done');
  }

  /**
   * Ghép file âm thanh vào cuối video vừa tải. Bản gốc giữ nguyên (<id>.mp4, dùng làm cache nếu
   * ghép lại với sound khác), bản đã ghép là <id>__<tên sound>.mp4 và trở thành item.file.
   */
  async _applyOutro(item, soundName, onMessage) {
    const outro = require('./video.outro.service');
    const original = path.join(ROOT, item.file);
    onMessage(`ghép âm thanh ${soundName}`);
    try {
      const r = await outro.apply(original, soundName);
      item.original = item.file;
      item.outro = soundName;
      this._finish(item, r.file, item.status);
    } catch (e) {
      item.status = 'failed';
      item.error = `Ghép âm thanh lỗi (đã giữ bản gốc ${item.file}): ${e.message}`;
      throw new Error(item.error);
    }
  }

  _finish(item, file, status) {
    item.status = status;
    item.error = null;
    item.file = path.relative(ROOT, file);
    item.size = fs.statSync(file).size;
    writeManifest(item, file);
  }

  async _cookieHeader(page, platform) {
    const cookies = await page.cookies(`https://www.${platform}.com`).catch(() => []);
    return cookies.map(c => `${c.name}=${c.value}`).join('; ');
  }

  /** Thử lần lượt các link file; trả đường dẫn file đã tải hoặc null. */
  async _tryMedia(page, ua, item, onMessage) {
    const dir = itemDir(item);
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, `${item.id}.mp4`);
    const cookie = await this._cookieHeader(page, item.platform);
    let lastErr = null;
    for (const url of item.media.slice(0, 6)) {
      try {
        await this._download(url, dest, { ua, cookie, platform: item.platform }, bytes => {
          item.size = bytes;
          onMessage(`${(bytes / 1048576).toFixed(1)} MB`);
        });
        return dest;
      } catch (e) {
        lastErr = e.message;
      }
    }
    item.error = lastErr;
    return null;
  }

  async _download(url, dest, { ua, cookie, platform }, onBytes) {
    const host = new URL(url).hostname;
    const headers = { 'User-Agent': ua, Referer: REFERER[platform], Accept: '*/*', Range: 'bytes=0-' };
    // Cookie chỉ gửi cho host của chính nền tảng (CDN TikTok là *.tiktok.com, Douyin CDN không cần)
    if (cookie && host.endsWith(`${platform}.com`)) headers.Cookie = cookie;
    const res = await axios.get(url, {
      headers, responseType: 'stream', timeout: 60000, maxRedirects: 5,
      validateStatus: s => s === 200 || s === 206,
    }).catch(e => { throw new Error(e.response ? `HTTP ${e.response.status}` : e.message); });
    const type = String(res.headers['content-type'] || '');
    if (/text\/html|json/.test(type)) {
      res.data.destroy();
      throw new Error(`Không phải file video (${type})`);
    }
    const tmp = dest + '.part';
    let bytes = 0;
    let lastTick = 0;
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(tmp);
      res.data.on('data', chunk => {
        bytes += chunk.length;
        if (bytes - lastTick > 512 * 1024) { lastTick = bytes; onBytes(bytes); }
      });
      res.data.on('error', reject);
      out.on('error', reject);
      out.on('finish', resolve);
      res.data.pipe(out);
    }).catch(e => { try { fs.unlinkSync(tmp); } catch (_) {} throw e; });
    if (bytes < MIN_BYTES) {
      try { fs.unlinkSync(tmp); } catch (_) {}
      throw new Error(`File quá nhỏ (${bytes} byte)`);
    }
    fs.renameSync(tmp, dest);
    onBytes(bytes);
  }

  /** Mở trang video trong Chrome, cập nhật id/author/desc/media của item. */
  async _refreshFromPage(page, item) {
    const crawler = require('./video.crawler.service');
    let detail = null;
    const onResponse = async (res) => {
      if (item.platform !== 'douyin' || !/\/aweme\/v1\/web\/aweme\/detail\//.test(res.url())) return;
      try {
        const json = JSON.parse(await res.text());
        if (json.aweme_detail) detail = crawler.mapDouyinItem(json.aweme_detail);
      } catch (_) { /* ignore */ }
    };
    page.on('response', onResponse);
    try {
      await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await pause(2500, 4000);
      if (page.url().startsWith('chrome-error://')) {
        await pause(3000, 5000);
        await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await pause(2500, 4000);
      }
      await crawler._waitCaptcha(page, () => {});

      // Link rút gọn đã redirect → biết id
      const final = parseVideoUrl(page.url());
      if (final.id && !item.id) item.id = final.id;
      if (final.type === 'photo') item.type = 'photo';

      if (item.platform === 'tiktok') {
        detail = await page.evaluate(() => {
          try {
            const raw = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__')?.textContent;
            const scope = JSON.parse(raw)['__DEFAULT_SCOPE__'];
            return scope['webapp.video-detail']?.itemInfo?.itemStruct || null;
          } catch (_) { return null; }
        }).catch(() => null);
        if (detail) detail = crawler.mapTiktokItem(detail);
      } else {
        for (let i = 0; i < 8 && !detail; i++) await pause(1000, 1300);
        if (!detail && !(await crawler._douyinLoggedIn(page))) {
          await crawler._waitDouyinLogin(page, () => {});
          await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
          for (let i = 0; i < 10 && !detail; i++) await pause(1000, 1300);
        }
      }

      if (detail) {
        item.id = detail.id || item.id;
        item.type = detail.type;
        item.desc = item.desc || detail.desc;
        item.createTime = item.createTime || detail.createTime;
        item.author = item.author?.id ? item.author : detail.author;
        item.url = detail.url || item.url;
        item.media = detail.media;
      }
      // Dự phòng: src của thẻ <video> (link https thật, không phải blob:)
      if (!item.media.length) {
        const srcs = await page.evaluate(() => Array.from(document.querySelectorAll('video, video source'))
          .map(v => v.currentSrc || v.src).filter(s => /^https?:/.test(s))).catch(() => []);
        item.media = [...new Set(srcs)];
      }
      if (!item.id) throw new Error('Không xác định được id video từ link');
      // Dừng video đang tự phát (đỡ tiếng, đỡ tốn mạng)
      await page.evaluate(() => document.querySelectorAll('video').forEach(v => { v.muted = true; v.pause(); })).catch(() => {});
    } finally {
      page.off('response', onResponse);
    }
  }
}

module.exports = new VideoGrabService();
