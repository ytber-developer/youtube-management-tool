const fs = require('fs');
const path = require('path');
const { pause } = require('../helpers/human.helper');

/**
 * Crawl danh sách video của 1 user TikTok / Douyin.
 *
 * Không tự ký request (X-Bogus, a_bogus... đổi liên tục): mở trang profile trong Chrome thật,
 * cuộn như người dùng và đọc JSON từ chính API mà trang gọi:
 *   TikTok  → /api/post/item_list/
 *   Douyin  → /aweme/v1/web/aweme/post/
 * Link <a href="/video/..."> trên trang là đường dự phòng (không có tiêu đề/lượt xem).
 *
 * Dùng 1 profile Chrome riêng, cố định (browser-profiles/video-crawler_local) → cookie, captcha
 * đã giải, đăng nhập (nếu có) được giữ cho lần sau. Chrome được để mở sau khi crawl xong.
 */

const CRAWLER_PROFILE = 'video-crawler@local';
const RESULT_DIR = path.join(__dirname, '../../downloads/crawls');
// Cookie người dùng dán vào (đăng nhập TikTok/Douyin) — nằm trong browser-profiles/ (gitignored)
const COOKIE_FILE = path.join(__dirname, '../../browser-profiles/video-crawler_local/crawler-cookies.json');
const COOKIE_DOMAIN = { tiktok: '.tiktok.com', douyin: '.douyin.com' };
const SAME_SITE = { no_restriction: 'None', none: 'None', lax: 'Lax', strict: 'Strict' };

/**
 * Nhận cookie ở 2 dạng:
 *  - JSON export từ extension (Cookie-Editor, EditThisCookie): [{ name, value, domain, path, expirationDate, ... }]
 *  - Chuỗi header "a=1; b=2" (copy từ DevTools → Network → Request Headers → cookie)
 * → mảng cookie cho page.setCookie().
 */
function parseCookies(platform, raw) {
  const text = String(raw || '').trim();
  if (!text) throw new Error('Cookie trống');
  const domain = COOKIE_DOMAIN[platform];
  let list;
  if (text.startsWith('[') || text.startsWith('{')) {
    let json;
    try { json = JSON.parse(text); } catch (e) { throw new Error('Cookie JSON không hợp lệ: ' + e.message); }
    const arr = Array.isArray(json) ? json : (json.cookies || []);
    list = arr.filter(c => c && c.name && c.value != null).map(c => {
      const out = {
        name: String(c.name), value: String(c.value),
        domain: c.domain || domain, path: c.path || '/',
        secure: c.secure !== false, httpOnly: !!c.httpOnly,
      };
      const exp = c.expirationDate ?? c.expires;
      if (typeof exp === 'number' && exp > 0) out.expires = Math.floor(exp);
      const ss = SAME_SITE[String(c.sameSite || '').toLowerCase()];
      if (ss) out.sameSite = ss;
      if (ss === 'None') out.secure = true;
      return out;
    });
  } else {
    const header = text.replace(/^cookie:\s*/i, '');
    list = header.split(';').map(p => p.trim()).filter(Boolean).map(p => {
      const i = p.indexOf('=');
      if (i <= 0) return null;
      return { name: p.slice(0, i).trim(), value: p.slice(i + 1).trim(), domain, path: '/', secure: true };
    }).filter(Boolean);
  }
  // Chỉ giữ cookie của đúng nền tảng
  const base = domain.slice(1);
  list = list.filter(c => String(c.domain).replace(/^\./, '').endsWith(base));
  if (!list.length) throw new Error(`Không có cookie nào thuộc ${base}`);
  return list;
}

function readCookieStore() {
  try { return JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8')); } catch (_) { return {}; }
}
function writeCookieStore(store) {
  fs.mkdirSync(path.dirname(COOKIE_FILE), { recursive: true });
  fs.writeFileSync(COOKIE_FILE, JSON.stringify(store, null, 2), { mode: 0o600 });
}

const API_MATCH = {
  tiktok: /\/api\/post\/item_list\//,
  douyin: /\/aweme\/v1\/web\/aweme\/post\//,
};

const CAPTCHA_SELECTORS = [
  '#captcha-verify-container', '.captcha_verify_container', '#captcha_container',
  'div[class*="captcha"]', 'iframe[src*="verify"]', '#verify-bar-box',
];

function detectPlatform(url) {
  const s = String(url || '').trim().toLowerCase();
  if (/(^|\.)tiktok\.com/.test(s.replace(/^https?:\/\//, '').split('/')[0]) || s.startsWith('@')) return 'tiktok';
  if (/douyin\.com/.test(s)) return 'douyin';
  return null;
}

/** "@abc", "abc", link đầy đủ, link rút gọn → URL mở được trên trình duyệt */
function normalizeUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) throw new Error('Link trống');
  if (s.startsWith('@')) return { platform: 'tiktok', url: `https://www.tiktok.com/${s.split(/[/?#\s]/)[0]}` };
  // Text share của Douyin kiểu "7.43 abc:/ ... https://v.douyin.com/xxxx/ copy..." → lấy phần URL
  const m = s.match(/https?:\/\/[^\s]+/);
  if (m) s = m[0];
  if (!/^https?:\/\//.test(s)) s = 'https://' + s;
  const platform = detectPlatform(s);
  if (!platform) throw new Error(`Không nhận ra link TikTok/Douyin: ${raw}`);
  // iesdouyin.com/share/user/<sec_uid> → trang web
  const share = s.match(/iesdouyin\.com\/share\/user\/([^/?#]+)/);
  if (share) s = `https://www.douyin.com/user/${share[1]}`;
  return { platform, url: s };
}

function pickUrl(obj) {
  if (!obj) return null;
  if (typeof obj === 'string') return obj;
  if (Array.isArray(obj.url_list) && obj.url_list.length) return obj.url_list[0];
  return null;
}

/**
 * Link file video (không watermark) theo thứ tự ưu tiên. Link có hạn vài giờ, tải muộn thì
 * video.grab.service mở lại trang video để lấy link mới.
 * TikTok: bản H.264 bitrate cao nhất trong bitrateInfo (H.265 đôi khi không mở được), rồi playAddr.
 */
function tiktokMedia(it) {
  const v = it.video || {};
  const out = [];
  const rates = Array.isArray(v.bitrateInfo) ? [...v.bitrateInfo] : [];
  rates.sort((a, b) => (b.Bitrate || 0) - (a.Bitrate || 0));
  for (const r of rates.filter(r => !/265|bytevc1/i.test(r.CodecType || ''))) out.push(...(r.PlayAddr?.UrlList || []));
  if (v.playAddr) out.push(v.playAddr);
  for (const r of rates.filter(r => /265|bytevc1/i.test(r.CodecType || ''))) out.push(...(r.PlayAddr?.UrlList || []));
  if (v.downloadAddr) out.push(v.downloadAddr); // có watermark → để cuối
  return [...new Set(out.filter(Boolean))];
}

/** Douyin: play_addr (không watermark) bitrate cao nhất, ưu tiên H.264; download_addr có watermark → cuối. */
function douyinMedia(it) {
  const v = it.video || {};
  const out = [];
  const rates = Array.isArray(v.bit_rate) ? [...v.bit_rate] : [];
  rates.sort((a, b) => (a.is_h265 || 0) - (b.is_h265 || 0) || (b.bit_rate || 0) - (a.bit_rate || 0));
  for (const r of rates) out.push(...(r.play_addr?.url_list || []));
  out.push(...(v.play_addr?.url_list || []));
  out.push(...(v.download_addr?.url_list || []));
  return [...new Set(out.filter(u => u && /^https?:/.test(u)))];
}

function mapTiktokItem(it) {
  const uniqueId = it.author?.uniqueId || it.author?.unique_id || '';
  const isPhoto = !!it.imagePost;
  return {
    id: String(it.id),
    url: `https://www.tiktok.com/@${uniqueId}/${isPhoto ? 'photo' : 'video'}/${it.id}`,
    type: isPhoto ? 'photo' : 'video',
    desc: it.desc || '',
    createTime: it.createTime ? Number(it.createTime) : null,
    duration: it.video?.duration ?? null,
    cover: it.video?.cover || it.video?.originCover || null,
    playCount: Number(it.stats?.playCount ?? it.statsV2?.playCount ?? 0) || null,
    likeCount: Number(it.stats?.diggCount ?? it.statsV2?.diggCount ?? 0) || null,
    pinned: !!it.isPinnedItem,
    author: { id: uniqueId, nickname: it.author?.nickname || '', secUid: it.author?.secUid || '' },
    media: isPhoto ? [] : tiktokMedia(it),
  };
}

function mapDouyinItem(it) {
  const isPhoto = Array.isArray(it.images) && it.images.length > 0;
  const durMs = it.video?.duration;
  return {
    id: String(it.aweme_id),
    url: `https://www.douyin.com/${isPhoto ? 'note' : 'video'}/${it.aweme_id}`,
    type: isPhoto ? 'photo' : 'video',
    desc: it.desc || '',
    createTime: it.create_time ? Number(it.create_time) : null,
    duration: durMs ? Math.round(durMs / 1000) : null,
    cover: pickUrl(it.video?.cover) || pickUrl(it.video?.origin_cover),
    playCount: Number(it.statistics?.play_count || 0) || null,
    likeCount: Number(it.statistics?.digg_count || 0) || null,
    pinned: !!it.is_top,
    author: {
      id: it.author?.unique_id || it.author?.short_id || '',
      nickname: it.author?.nickname || '',
      secUid: it.author?.sec_uid || '',
    },
    media: isPhoto ? [] : douyinMedia(it),
  };
}

class VideoCrawlerService {
  constructor() {
    this.jobs = new Map(); // jobId → job
    this.running = false;  // 1 profile Chrome → crawl lần lượt
    this.queue = [];
  }

  /**
   * Tạo job crawl cho nhiều link; chạy nền, xem tiến độ bằng getJob().
   * @param {string[]} urls
   * @param {{ max?: number }} opts
   */
  createJob(urls, { max = 200 } = {}) {
    const items = urls.map(u => String(u || '').trim()).filter(Boolean);
    if (!items.length) throw new Error('Chưa nhập link user nào');
    const targets = items.map(raw => {
      try {
        const { platform, url } = normalizeUrl(raw);
        return { input: raw, platform, url, status: 'pending', videos: [], user: null, error: null, savedTo: null, totalOnProfile: null };
      } catch (e) {
        return { input: raw, platform: null, url: null, status: 'failed', videos: [], user: null, error: e.message, savedTo: null };
      }
    });
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const job = {
      id, status: 'queued', max: Math.max(1, Math.min(Number(max) || 200, 5000)),
      targets, message: null, createdAt: new Date().toISOString(), finishedAt: null,
    };
    this.jobs.set(id, job);
    this._prune();
    this.queue.push(job);
    this._drain();
    return job;
  }

  /**
   * Job tải video. items: video đã crawl (có media/desc/author) hoặc chỉ { url } dán tay.
   * Chạy chung hàng đợi với crawl vì cùng dùng 1 Chrome.
   */
  createDownloadJob(items, { outro = null, publish = null } = {}) {
    const grab = require('./video.grab.service');
    if (outro) require('./video.outro.service').resolveSound(outro); // sai tên / không có file → lỗi ngay, không xếp hàng
    const list = (items || []).map(x => (typeof x === 'string' ? { url: x } : x)).filter(x => x && x.url);
    if (!list.length) throw new Error('Chưa có link video nào');
    // Link file (media) không gửi qua API cho nhẹ → lấy lại từ kết quả crawl còn trong bộ nhớ
    const known = new Map();
    for (const j of this.jobs.values()) {
      for (const t of j.targets || []) for (const v of t.videos) if (v.media?.length) known.set(`${t.platform}:${v.id}`, v);
    }
    const seen = new Set();
    const prepared = [];
    for (const x of list) {
      const p = grab.parseVideoUrl(String(x.url).trim());
      const key = p.id ? `${p.platform}:${p.id}` : x.url;
      if (seen.has(key)) continue;
      seen.add(key);
      prepared.push({
        url: p.url || String(x.url).trim(), platform: p.platform, id: p.id || (x.id ? String(x.id) : null),
        type: x.type || p.type || 'video', desc: x.desc || '', createTime: x.createTime || null,
        author: x.author || null,
        media: Array.isArray(x.media) && x.media.length ? x.media : (known.get(`${p.platform}:${p.id || x.id}`)?.media || []),
        status: p.error ? 'failed' : 'pending', error: p.error || null, file: null, size: null,
      });
    }
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const job = {
      id, type: 'download', status: 'queued', items: prepared, outro: outro || null, publish: publish || null, message: null, error: null,
      createdAt: new Date().toISOString(), finishedAt: null,
    };
    this.jobs.set(id, job);
    this._prune();
    this.queue.push(job);
    this._drain();
    return job;
  }

  getJob(id) {
    return this.jobs.get(id) || null;
  }

  /** Xoá job crawl (bộ nhớ) + file kết quả downloads/crawls/*.json của nó. Không xoá job đang chạy. */
  deleteJob(id) {
    const job = this.jobs.get(id);
    if (!job) return false;
    if (job.status === 'running' || job.status === 'queued') throw new Error('Job đang chạy, chưa xoá được');
    for (const t of job.targets || []) {
      if (!t.savedTo) continue;
      const f = path.isAbsolute(t.savedTo) ? t.savedTo : path.join(__dirname, '../..', t.savedTo);
      // chỉ xoá file nằm trong thư mục kết quả
      if (path.dirname(path.resolve(f)) === path.resolve(RESULT_DIR)) { try { fs.unlinkSync(f); } catch (_) { /* không còn */ } }
    }
    this.jobs.delete(id);
    return true;
  }

  listJobs() {
    return [...this.jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  _prune() {
    const all = this.listJobs();
    for (const j of all.slice(20)) if (j.status !== 'running' && j.status !== 'queued') this.jobs.delete(j.id);
  }

  async _drain() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        const job = this.queue.shift();
        job.status = 'running';
        if (job.type === 'download') {
          try {
            await require('./video.grab.service').run(job);
          } catch (e) {
            console.error('❌ [GRAB] Job lỗi:', e.message);
            job.error = e.message;
          }
          job.status = job.items.some(i => i.status === 'done' || i.status === 'exists') ? 'done' : 'failed';
          job.message = null;
          job.finishedAt = new Date().toISOString();
          continue;
        }
        for (const t of job.targets) {
          if (t.status === 'failed') continue;
          if (job.cancelled) { t.status = 'failed'; t.error = 'Đã huỷ'; continue; }
          t.status = 'running';
          try {
            await this.crawlUser(t, job.max, msg => { job.message = msg; });
            t.status = 'done';
          } catch (e) {
            console.error(`❌ [CRAWL] ${t.input}:`, e.message);
            t.status = 'failed';
            t.error = e.message;
          }
        }
        job.status = job.targets.every(t => t.status === 'failed') ? 'failed' : 'done';
        job.message = null;
        job.finishedAt = new Date().toISOString();
      }
    } finally {
      this.running = false;
    }
  }

  /** Crawl 1 user, ghi kết quả dần vào target (để UI thấy số video tăng lên). */
  async crawlUser(target, max, onMessage = () => {}) {
    const browserService = require('./browser.service');
    const { platform } = target;
    console.log(`🔎 [CRAWL] ${platform} ${target.url} (tối đa ${max})`);

    // TikTok: yt-dlp lấy danh sách không cần mở Chrome (nhanh, không captcha). Lỗi → dùng Chrome.
    if (platform === 'tiktok') {
      const ytdlp = require('./ytdlp.service');
      if (await ytdlp.available()) {
        try {
          onMessage(`${target.input}: đang lấy danh sách (yt-dlp, không mở trình duyệt)`);
          const videos = await ytdlp.listTiktokUser(target.url, max);
          if (!videos.length) throw new Error('yt-dlp không trả video nào');
          target.videos = videos;
          target.user = videos[0].author;
          target.source = 'yt-dlp';
          target.savedTo = this._save(platform, target);
          console.log(`✅ [CRAWL] ${target.input}: ${videos.length} video (yt-dlp) → ${target.savedTo}`);
          return videos;
        } catch (e) {
          console.warn(`⚠️ [CRAWL] yt-dlp lỗi (${e.message}) → chuyển sang Chrome`);
        }
      }
    }
    target.source = 'chrome';

    const { page } = await browserService.launchBrowser(false, CRAWLER_PROFILE);
    const found = new Map();
    let hasMore = true;
    let apiHits = 0;

    const onResponse = async (res) => {
      try {
        if (!API_MATCH[platform].test(res.url())) return;
        const text = await res.text();
        if (!text) return;
        const json = JSON.parse(text);
        apiHits++;
        const list = platform === 'tiktok' ? (json.itemList || []) : (json.aweme_list || []);
        console.log(`   📥 [CRAWL] API lần ${apiHits}: +${list.length} mục, hasMore=${platform === 'tiktok' ? json.hasMore : json.has_more}, cursor=${platform === 'tiktok' ? json.cursor : json.max_cursor}${json.statusCode || json.status_code ? `, status=${json.statusCode || json.status_code}` : ''}`);
        for (const it of list) {
          const v = platform === 'tiktok' ? mapTiktokItem(it) : mapDouyinItem(it);
          if (v.id && !found.has(v.id)) found.set(v.id, v);
        }
        if (platform === 'tiktok' && json.hasMore === false) hasMore = false;
        if (platform === 'douyin' && (json.has_more === 0 || json.has_more === false)) hasMore = false;
        target.videos = [...found.values()];
      } catch (_) { /* body không phải JSON / response đã bị huỷ */ }
    };
    page.on('response', onResponse);

    try {
      await this._applySavedCookies(page, platform);
      onMessage(`Đang mở ${target.url}`);
      await page.goto(target.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await pause(2500, 4000);

      // Lỗi mạng tạm thời (trang chrome-error) → thử tải lại 1 lần
      if (page.url().startsWith('chrome-error://')) {
        console.log('   ↻ [CRAWL] Trang lỗi mạng, tải lại...');
        await pause(3000, 5000);
        await page.goto(target.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await pause(2500, 4000);
      }

      // Link rút gọn (vm.tiktok.com, v.douyin.com) đã redirect → kiểm tra có đúng trang user không
      const finalUrl = page.url();
      if (platform === 'tiktok' && !/tiktok\.com\/@/.test(finalUrl)) {
        throw new Error(`Link không dẫn tới trang user TikTok (đang ở ${finalUrl})`);
      }
      if (platform === 'douyin' && !/douyin\.com\/user\//.test(finalUrl)) {
        throw new Error(`Link không dẫn tới trang user Douyin (đang ở ${finalUrl})`);
      }

      await this._waitCaptcha(page, onMessage);

      // Tổng số video theo profile (để biết đã lấy đủ chưa)
      if (platform === 'tiktok') {
        target.totalOnProfile = await page.evaluate(() => {
          try {
            const raw = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__')?.textContent;
            const d = JSON.parse(raw)['__DEFAULT_SCOPE__']['webapp.user-detail'];
            return d.userInfo.stats.videoCount ?? null;
          } catch (_) { return null; }
        }).catch(() => null);
        console.log(`   ℹ️ [CRAWL] Profile báo ${target.totalOnProfile ?? '?'} video`);
      }

      // Douyin chưa đăng nhập → API danh sách video trả body rỗng. Chờ quét QR 1 lần (profile giữ phiên).
      if (platform === 'douyin' && !(await this._douyinLoggedIn(page))) {
        await this._waitDouyinLogin(page, onMessage);
        found.clear();
        apiHits = 0;
        hasMore = true;
        await page.goto(target.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await pause(3000, 4500);
        await this._waitCaptcha(page, onMessage);
      }
      await this._dismissPopups(page, platform);

      // TikTok đôi khi hiện "Something went wrong" + nút Refresh thay cho danh sách video
      if (platform === 'tiktok' && found.size === 0) await this._clickRefresh(page);

      const vp = page.viewport() || { width: 1200, height: 800 };
      await page.mouse.move(vp.width / 2, vp.height * 0.6);

      let idleRounds = 0;
      let lastCount = -1;
      for (let round = 0; round < 400; round++) {
        if (found.size >= max) break;
        if (!hasMore && apiHits > 0) break;

        for (let k = 0; k < 4; k++) {
          await page.mouse.wheel({ deltaY: 500 + Math.floor(Math.random() * 400) });
          await pause(250, 600);
        }
        // Douyin có thể cuộn trong container riêng → kéo container cuộn lớn nhất xuống đáy
        await page.evaluate(() => {
          window.scrollTo(0, document.body.scrollHeight);
          let best = null;
          for (const el of document.querySelectorAll('div')) {
            if (el.scrollHeight > el.clientHeight + 200 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) {
              if (!best || el.scrollHeight > best.scrollHeight) best = el;
            }
          }
          if (best) best.scrollTop = best.scrollHeight;
        }).catch(() => {});
        await pause(1500, 2800);
        await this._waitCaptcha(page, onMessage);

        // Dự phòng: link trên DOM (nếu API bị chặn thì vẫn có link)
        await this._collectDom(page, platform, found, this._userFromUrl(finalUrl));
        target.videos = [...found.values()];
        onMessage(`${target.input}: ${found.size} video`);

        if (found.size === lastCount) idleRounds++;
        else idleRounds = 0;
        lastCount = found.size;
        if (idleRounds >= 5) {
          console.log(`   ⏹ [CRAWL] Dừng: ${idleRounds} vòng cuộn không có video mới (API ${apiHits} lần, hasMore=${hasMore})`);
          break;
        }
      }

      if (found.size === 0) {
        throw new Error('Không lấy được video nào (tài khoản riêng tư/không có video, hoặc bị chặn — mở cửa sổ Chrome xem có captcha/yêu cầu đăng nhập không)');
      }

      const videos = [...found.values()]
        .sort((a, b) => (b.createTime || 0) - (a.createTime || 0) || b.id.localeCompare(a.id))
        .slice(0, max);
      const withAuthor = videos.find(v => v.author && (v.author.id || v.author.nickname));
      target.user = withAuthor ? withAuthor.author : { id: this._userFromUrl(finalUrl), nickname: '', secUid: '' };
      target.videos = videos;
      target.savedTo = this._save(platform, target);
      console.log(`✅ [CRAWL] ${target.input}: ${videos.length} video → ${target.savedTo}`);
      return videos;
    } finally {
      page.off('response', onResponse);
    }
  }

  /**
   * Link video trong lưới bài đăng của chính user (trang còn có video gợi ý/hot search của người khác,
   * nên chỉ đọc trong container danh sách bài; TikTok thì còn lọc theo @user trong link).
   */
  async _collectDom(page, platform, found, profileUser) {
    const containers = platform === 'tiktok'
      ? ['[data-e2e="user-post-item-list"]']
      : ['[data-e2e="user-post-list"]', '[data-e2e="scroll-list"]'];
    const links = await page.evaluate((sels) => {
      const root = sels.map(s => document.querySelector(s)).find(Boolean);
      if (!root) return [];
      return Array.from(root.querySelectorAll('a[href*="/video/"], a[href*="/photo/"], a[href*="/note/"]')).map(a => a.href);
    }, containers).catch(() => []);
    const wantUser = platform === 'tiktok' && profileUser ? '@' + decodeURIComponent(profileUser).toLowerCase() : null;
    for (const href of links) {
      const m = href.match(/\/(video|photo|note)\/(\d{8,})/);
      if (!m || found.has(m[2])) continue;
      const isPhoto = m[1] !== 'video';
      let url;
      if (platform === 'tiktok') {
        const u = href.match(/tiktok\.com\/(@[^/]+)/);
        if (!u) continue;
        if (wantUser && decodeURIComponent(u[1]).toLowerCase() !== wantUser) continue;
        url = `https://www.tiktok.com/${u[1]}/${m[1]}/${m[2]}`;
      } else {
        if (!/douyin\.com/.test(href)) continue;
        url = `https://www.douyin.com/${isPhoto ? 'note' : 'video'}/${m[2]}`;
      }
      found.set(m[2], {
        id: m[2], url, type: isPhoto ? 'photo' : 'video', desc: '', createTime: null, duration: null,
        cover: null, playCount: null, likeCount: null, pinned: false, author: null,
      });
    }
  }

  async _hasCaptcha(page) {
    return page.evaluate((sels) => sels.some(s => {
      const el = document.querySelector(s);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 50 && r.height > 50;
    }), CAPTCHA_SELECTORS).catch(() => false);
  }

  /** Có captcha → chờ người dùng giải tay trên cửa sổ Chrome (tối đa 3 phút). */
  async _waitCaptcha(page, onMessage) {
    if (!(await this._hasCaptcha(page))) return;
    console.log('🧩 [CRAWL] Có captcha — giải tay trên cửa sổ Chrome...');
    onMessage('Có captcha — hãy giải trên cửa sổ Chrome đang mở');
    const until = Date.now() + 3 * 60 * 1000;
    while (Date.now() < until) {
      await pause(2000, 2500);
      if (!(await this._hasCaptcha(page))) {
        await pause(1500, 2500);
        return;
      }
    }
    throw new Error('Captcha chưa được giải sau 3 phút');
  }

  /** Lưu cookie người dùng dán vào; lần crawl tới sẽ nạp vào Chrome. */
  saveCookies(platform, raw) {
    if (!COOKIE_DOMAIN[platform]) throw new Error('platform phải là tiktok hoặc douyin');
    const cookies = parseCookies(platform, raw);
    const store = readCookieStore();
    store[platform] = { cookies, updatedAt: new Date().toISOString(), appliedAt: null };
    writeCookieStore(store);
    return this.cookieStatus()[platform];
  }

  clearCookies(platform) {
    const store = readCookieStore();
    delete store[platform];
    writeCookieStore(store);
    return this.cookieStatus();
  }

  /** Chỉ trả số lượng + thời gian, không trả giá trị cookie */
  cookieStatus() {
    const store = readCookieStore();
    const out = {};
    for (const p of Object.keys(COOKIE_DOMAIN)) {
      const e = store[p];
      out[p] = e ? {
        count: e.cookies.length,
        loggedIn: e.cookies.some(c => /^(sessionid|sessionid_ss|sid_tt)$/.test(c.name)),
        updatedAt: e.updatedAt, appliedAt: e.appliedAt,
      } : null;
    }
    return out;
  }

  /**
   * Nạp cookie đã lưu vào Chrome khi: vừa lưu cookie mới, hoặc Chrome không còn phiên đăng nhập
   * (Chrome bị tắt trước khi ghi cookie xuống đĩa, hoặc site đã đăng xuất). Đang đăng nhập sẵn thì
   * không nạp lại, vì TikTok/Douyin tự làm mới cookie trong profile, nạp bản cũ sẽ đè mất phiên mới.
   */
  async _applySavedCookies(page, platform) {
    const store = readCookieStore();
    const e = store[platform];
    if (!e) return;
    const isNew = !e.appliedAt || e.appliedAt < e.updatedAt;
    if (!isNew) {
      const current = await page.cookies(`https://www${COOKIE_DOMAIN[platform]}`).catch(() => []);
      if (current.some(c => /^(sessionid|sessionid_ss)$/.test(c.name) && c.value)) return;
      console.log(`🍪 [CRAWL] Chrome mất phiên ${platform}, nạp lại cookie đã lưu`);
    }
    try {
      await page.setCookie(...e.cookies);
      e.appliedAt = new Date().toISOString();
      writeCookieStore(store);
      console.log(`🍪 [CRAWL] Đã nạp ${e.cookies.length} cookie ${platform} vào Chrome`);
    } catch (err) {
      console.warn(`⚠️ [CRAWL] Nạp cookie ${platform} lỗi:`, err.message);
    }
  }

  async _douyinLoggedIn(page) {
    try {
      const cookies = await page.cookies('https://www.douyin.com');
      return cookies.some(c => (c.name === 'sessionid' || c.name === 'sessionid_ss') && c.value);
    } catch (_) {
      return false;
    }
  }

  /** Chờ người dùng đăng nhập Douyin (quét QR bằng app) trên cửa sổ Chrome, tối đa 3 phút. */
  async _waitDouyinLogin(page, onMessage) {
    console.log('🔐 [CRAWL] Douyin cần đăng nhập — quét QR trên cửa sổ Chrome (chỉ cần 1 lần)...');
    onMessage('Douyin cần đăng nhập: quét mã QR bằng app Douyin trên cửa sổ Chrome đang mở (chỉ cần 1 lần)');
    // Mở bảng đăng nhập nếu chưa hiện
    await page.evaluate(() => {
      if (document.querySelector('[id*="login"] canvas, [class*="login"] img[src*="qrcode"], #web-login-container')) return;
      const btn = Array.from(document.querySelectorAll('button, div, p'))
        .find(b => /^(登录|log ?in)$/i.test((b.innerText || '').trim()));
      if (btn) btn.click();
    }).catch(() => {});
    const until = Date.now() + 3 * 60 * 1000;
    while (Date.now() < until) {
      await pause(2000, 2500);
      if (await this._douyinLoggedIn(page)) {
        console.log('✅ [CRAWL] Đã đăng nhập Douyin');
        await pause(2000, 3000);
        return;
      }
    }
    throw new Error('Douyin yêu cầu đăng nhập mà chưa đăng nhập sau 3 phút (quét QR trên cửa sổ Chrome rồi chạy lại)');
  }

  async _dismissPopups(page, platform) {
    try {
      if (platform === 'douyin') {
        // Popup đăng nhập của Douyin không chặn danh sách video, đóng nó cho đỡ che
        await page.keyboard.press('Escape');
        await page.evaluate(() => {
          const btn = document.querySelector('[class*="login-guide"] [class*="close"], .dy-account-close, [data-e2e="login-close"]');
          if (btn) btn.click();
        });
      } else {
        await page.evaluate(() => {
          const btn = document.querySelector('[data-e2e="modal-close-inner-button"]');
          if (btn) btn.click();
        });
      }
    } catch (_) { /* ignore */ }
  }

  async _clickRefresh(page) {
    try {
      const clicked = await page.evaluate(() => {
        const btn = Array.from(document.querySelectorAll('button'))
          .find(b => /^(refresh|làm mới|thử lại)$/i.test((b.innerText || '').trim()));
        if (btn) { btn.click(); return true; }
        return false;
      });
      if (clicked) await pause(2500, 4000);
    } catch (_) { /* ignore */ }
  }

  _userFromUrl(url) {
    const t = url.match(/tiktok\.com\/@([^/?#]+)/);
    if (t) return t[1];
    const d = url.match(/douyin\.com\/user\/([^/?#]+)/);
    return d ? d[1] : '';
  }

  _save(platform, target) {
    try {
      fs.mkdirSync(RESULT_DIR, { recursive: true });
      const who = (target.user?.id || this._userFromUrl(target.url) || 'unknown').replace(/[^\w.-]/g, '_').slice(0, 80);
      const file = path.join(RESULT_DIR, `${platform}__${who}.json`);
      fs.writeFileSync(file, JSON.stringify({
        platform, input: target.input, url: target.url, user: target.user,
        crawledAt: new Date().toISOString(), total: target.videos.length, videos: target.videos,
      }, null, 2));
      return path.relative(path.join(__dirname, '../..'), file);
    } catch (e) {
      console.warn('⚠️ [CRAWL] Không ghi được file kết quả:', e.message);
      return null;
    }
  }
}

const service = new VideoCrawlerService();
service.normalizeUrl = normalizeUrl;
service.parseCookies = parseCookies;
service.tiktokMedia = tiktokMedia;
service.douyinMedia = douyinMedia;
service.mapTiktokItem = mapTiktokItem;
service.mapDouyinItem = mapDouyinItem;
service.CRAWLER_PROFILE = CRAWLER_PROFILE;
module.exports = service;
