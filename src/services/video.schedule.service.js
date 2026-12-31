const { Op } = require('sequelize');
const { UploadedVideo, UploadCampaign, AccountYoutube } = require('../models');

/**
 * Hẹn giờ đăng video TikTok/Douyin từ file CSV (link_video, channel_name, time).
 *
 * Nạp file chỉ tạo các bản ghi UploadedVideo (status pending, scheduled_start_at = giờ hẹn, chưa tải gì).
 * Đến giờ, hàng đợi upload (upload.queue.service) tự tải video theo link, ghép 1 âm thanh .wav NGẪU NHIÊN
 * trong downloads/sound/ vào cuối, upload lên kênh và công khai ngay, rồi xoá file tạm.
 *
 * Giờ trong file là GIỜ VIỆT NAM (hàng đợi cũng tính theo giờ VN +7 cố định, không phụ thuộc múi giờ máy).
 * Giờ trống = chạy ngay. Giờ đã qua = chạy ngay khi tới lượt.
 */

const CAMPAIGN_PREFIX = '[Hẹn giờ] ';
const MAX_ROWS = 500;

const norm = s => String(s || '').normalize('NFC').replace(/^@/, '').replace(/\s+/g, ' ').trim().toLowerCase();
const pad = n => String(n).padStart(2, '0');
// scheduled_start_at được lưu từ chuỗi giờ VN "trần" mà Sequelize hiểu theo múi giờ máy → đọc lại bằng các thành phần giờ máy
// sẽ ra đúng chuỗi giờ VN ban đầu (hàng đợi so sánh cũng qua cùng phép chuyển nên luôn nhất quán)
const naive = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

/** Chuỗi giờ → ISO có +07:00 (giờ trần coi là giờ VN), hoặc null nếu trống, hoặc undefined nếu sai định dạng */
function parseTime(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  let y, mo, d, h, mi, se;
  if (m) { [, y, mo, d, h, mi, se] = m; }
  else if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/))) { [, d, mo, y, h, mi, se] = m; }
  else if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) {
    const t = new Date(s);
    return Number.isNaN(t.getTime()) ? undefined : t.toISOString();
  } else return undefined;
  const iso = `${y}-${pad(mo)}-${pad(d)}T${pad(h || 0)}:${pad(mi || 0)}:${pad(se || 0)}+07:00`;
  const t = new Date(iso);
  if (Number.isNaN(t.getTime()) || new Date(Date.UTC(+y, +mo - 1, +d)).getUTCDate() !== +d || +mo < 1 || +mo > 12 || +d < 1 || +d > 31 || +(h || 0) > 23 || +(mi || 0) > 59) return undefined;
  return t.toISOString();
}

class VideoScheduleService {
  constructor() {
    this.parseTime = parseTime;
  }

  /** Kiểm tra từng dòng, KHÔNG ghi DB. rows: [{ link, channelName, time }] */
  async validate(rows) {
    if (!Array.isArray(rows) || !rows.length) throw new Error('File không có dòng nào');
    if (rows.length > MAX_ROWS) throw new Error(`Tối đa ${MAX_ROWS} dòng mỗi lần nạp`);
    const { parseVideoUrl } = require('./video.grab.service');

    const accounts = await AccountYoutube.findAll();
    const byName = new Map();
    for (const a of accounts) {
      for (const key of [a.channel_name, a.email]) {
        const k = norm(key);
        if (!k) continue;
        byName.set(k, [...(byName.get(k) || []), a]);
      }
    }

    const seen = new Set();
    const out = [];
    for (const [i, r] of rows.entries()) {
      const row = { index: i, link: String(r.link || '').trim(), channelName: String(r.channelName || '').trim(), time: String(r.time || '').trim(), ok: false, error: null };
      out.push(row);

      const p = parseVideoUrl(row.link);
      if (p.error) { row.error = p.error; continue; }
      if (p.type === 'photo') { row.error = 'Bài ảnh, không phải video'; continue; }
      if (!p.id) { row.error = 'Link thiếu id video (dùng link đầy đủ .../video/<id>)'; continue; }
      row.videoId = p.id;
      row.platform = p.platform;
      row.link = p.url;

      if (!row.channelName) { row.error = 'Thiếu channel_name'; continue; }
      const found = byName.get(norm(row.channelName)) || [];
      if (!found.length) { row.error = `Không có kênh tên "${row.channelName}" trong danh sách tài khoản`; continue; }
      if (found.length > 1) { row.error = `Có ${found.length} tài khoản trùng tên kênh "${row.channelName}"`; continue; }
      row.accountId = found[0].id;
      row.email = found[0].email;

      const at = parseTime(row.time);
      if (at === undefined) { row.error = `Giờ không hiểu được: "${row.time}" (dùng 2026-12-30 14:00 hoặc 30/12/2026 14:00, giờ VN)`; continue; }
      row.at = at;

      const key = `${row.accountId}:${p.id}`;
      if (seen.has(key)) { row.error = 'Trùng với dòng phía trên trong file'; continue; }
      seen.add(key);
      const dup = await UploadedVideo.findOne({
        where: {
          account_youtube_id: row.accountId,
          source_url: { [Op.like]: `%${p.id}%` },
          status: { [Op.notIn]: ['failed', 'skipped'] },
        },
      });
      if (dup) { row.error = `Đã có trong hàng đợi/đã đăng lên kênh này (#${dup.id}, ${dup.status})`; continue; }
      row.ok = true;
    }
    return out;
  }

  /** Tạo bản ghi hẹn giờ cho các dòng hợp lệ (dòng lỗi bị bỏ qua và trả lại kèm lý do) */
  async create(rows) {
    const outro = require('./video.outro.service');
    if (!outro.soundNames().length) throw new Error('Thư mục downloads/sound/ chưa có file .wav nào — thêm âm thanh trước khi nạp');

    const checked = await this.validate(rows);
    const good = checked.filter(r => r.ok);
    if (!good.length) return { created: 0, skipped: checked.length, rows: checked };

    const { toVNString, triggerTick } = require('./upload.queue.service');
    const stamp = new Date().toLocaleString('vi-VN');
    const byAccount = new Map();
    for (const r of good) byAccount.set(r.accountId, [...(byAccount.get(r.accountId) || []), r]);

    for (const [accountId, list] of byAccount) {
      list.sort((a, b) => (a.at || '').localeCompare(b.at || ''));
      const c = await UploadCampaign.create({
        name: `${CAMPAIGN_PREFIX}${list[0].channelName} (${stamp})`,
        account_youtube_id: accountId, email: list[0].email, status: 'new',
        scheduled_start_at: null,
        options: { visibility: 'public', deleteAfterUpload: true, randomOutro: true },
        total_videos: list.length,
      });
      await UploadedVideo.bulkCreate(list.map((r, k) => ({
        campaign_id: c.id,
        order_index: k,
        account_youtube_id: accountId,
        email: r.email,
        source_url: r.link,
        title: `Video ${r.videoId}`,
        video_visibility: 'public',
        schedule_date: null, // công khai ngay sau khi upload
        scheduled_start_at: r.at ? toVNString(r.at) : null,
        status: 'pending',
        download_attempts: 0,
        upload_attempts: 0,
      })));
    }
    console.log(`🗓️ [SCHEDULE] Tạo ${good.length} bản ghi hẹn giờ cho ${byAccount.size} kênh`);
    triggerTick();
    return { created: good.length, skipped: checked.length - good.length, rows: checked };
  }

  /** Các bản ghi hẹn giờ (mới nhất trước) cho bảng "Lịch đã hẹn" */
  async list(limit = 300) {
    const campaigns = await UploadCampaign.findAll({
      where: { name: { [Op.like]: `${CAMPAIGN_PREFIX}%` } },
      attributes: ['id'],
    });
    if (!campaigns.length) return [];
    const videos = await UploadedVideo.findAll({
      where: { campaign_id: { [Op.in]: campaigns.map(c => c.id) } },
      order: [['scheduled_start_at', 'DESC'], ['id', 'DESC']],
      limit,
    });
    const accs = await AccountYoutube.findAll({ where: { id: { [Op.in]: [...new Set(videos.map(v => v.account_youtube_id))] } } });
    const nameOf = new Map(accs.map(a => [a.id, a.channel_name || a.email]));
    return videos.map(v => ({
      id: v.id,
      link: v.source_url,
      channelName: nameOf.get(v.account_youtube_id) || v.email,
      email: v.email,
      scheduledAt: v.scheduled_start_at ? naive(new Date(v.scheduled_start_at)) : null, // giờ VN dạng trần
      status: v.status,
      title: v.title,
      videoUrl: v.video_url || null,
      error: v.error_message || null,
    }));
  }

  _own(id) {
    return UploadedVideo.findByPk(Number(id)).then(async v => {
      const c = v && v.campaign_id ? await UploadCampaign.findByPk(v.campaign_id) : null;
      if (!v || !c || !String(c.name).startsWith(CAMPAIGN_PREFIX)) throw new Error('Không tìm thấy bản ghi hẹn giờ');
      return v;
    });
  }

  /** Xoá bản ghi chưa chạy / đã xong / đã lỗi (không xoá khi đang tải hoặc đang upload) */
  async remove(id) {
    const v = await this._own(id);
    if (['downloading', 'uploading'].includes(v.status)) throw new Error('Đang chạy, chưa xoá được');
    await v.destroy();
  }

  /** Chạy lại bản ghi lỗi (ví dụ TikTok chặn IP lúc tải) */
  async retry(id) {
    const v = await this._own(id);
    if (v.status !== 'failed') throw new Error('Chỉ chạy lại được bản ghi đã lỗi');
    await v.update({ status: 'pending', error_message: null, local_file_path: null, scheduled_start_at: null });
    require('./upload.queue.service').triggerTick();
  }
}

module.exports = new VideoScheduleService();
