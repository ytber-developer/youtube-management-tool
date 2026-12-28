const path = require('path');
const { Op } = require('sequelize');
const { UploadedVideo, UploadCampaign, AccountYoutube } = require('../models');

/**
 * Đăng video TikTok/Douyin đã tải (kèm âm thanh ghép cuối) lên YouTube qua hàng đợi upload sẵn có
 * (upload.queue.service) — không viết lại phần upload.
 *
 * Quy trình (chạy trong job tải của video.grab.service, từng video một):
 *   tải → ghép âm thanh → enqueue(): tạo 1 bản ghi UploadedVideo (local_file_path = file đã ghép)
 *   → hàng đợi mở Chrome của kênh đã chọn, upload và hẹn giờ công khai.
 *
 * Hẹn giờ: video thứ k (đếm theo video xếp hàng thành công, không tính video lỗi) công khai lúc
 *   scheduleStart + k × intervalMinutes. Không có scheduleStart → công khai ngay. Studio chỉ cho hẹn
 *   giờ trong tương lai: còn < 15 phút thì công khai ngay (giống content.upload.service).
 *
 * Tất cả video của 1 lần đăng nằm trong 1 UploadCampaign (tạo khi có video đầu tiên xếp hàng) với
 * options.deleteAfterUpload = false: hàng đợi mặc định xoá file sau khi upload, ở đây giữ lại file đã ghép.
 */

const ROOT = path.join(__dirname, '../..');
const MIN_LEAD_MS = 15 * 60 * 1000;
const MAX_TITLE = 100;
const MAX_DESC = 5000;
const MAX_TAGS = 15;

const cut = (s, n) => Array.from(s).slice(0, n).join('');
// YouTube không cho < > trong tiêu đề/mô tả
const clean = s => String(s || '').replace(/[<>]/g, '');

/** Caption TikTok → { title, description, tags } (hashtag đi vào tags, tiêu đề là phần chữ còn lại) */
function splitCaption(desc, fallbackTitle) {
  const text = clean(desc).replace(/\s+/g, ' ').trim();
  const tagRe = /#([\p{L}\p{N}_]+)/gu;
  const tags = [];
  for (const m of text.matchAll(tagRe)) {
    const t = m[1];
    if (t.length <= 30 && !tags.some(x => x.toLowerCase() === t.toLowerCase())) tags.push(t);
  }
  let title = text.replace(tagRe, '').replace(/\s+/g, ' ').trim();
  if (Array.from(title).length > MAX_TITLE) {
    title = cut(title, MAX_TITLE);
    const sp = title.lastIndexOf(' ');
    if (sp > 50) title = title.slice(0, sp); // không cắt giữa từ nếu cắt được ở chỗ hợp lý
  }
  return { title: title || fallbackTitle, text, tags: tags.slice(0, MAX_TAGS) };
}

class VideoPublishService {
  constructor() {
    this.splitCaption = splitCaption;
  }

  /**
   * Kiểm tra đầu vào và dựng "kế hoạch đăng" gắn vào job (JSON-safe, hiển thị được ở giao diện).
   * Chưa ghi gì vào DB — campaign tạo lúc có video đầu tiên, nên job lỗi sớm không để lại campaign rỗng.
   */
  async createPlan({ accountId, scheduleStart = null, intervalMinutes = 0, descriptionExtra = '', includeSource = false, total = 0 }) {
    const account = await AccountYoutube.findByPk(Number(accountId));
    if (!account) throw new Error('Không tìm thấy tài khoản (email) để đăng');
    let startMs = null;
    if (scheduleStart) {
      startMs = new Date(scheduleStart).getTime();
      if (Number.isNaN(startMs)) throw new Error('Giờ đăng không hợp lệ');
    }
    const interval = Math.max(0, Math.round(Number(intervalMinutes) || 0));
    if (startMs && total > 1 && !interval) throw new Error('Nhiều video: cần đặt khoảng cách giữa các lần đăng (phút)');
    return {
      accountId: account.id, email: account.email, channelName: account.channel_name || null,
      scheduleStart: startMs ? new Date(startMs).toISOString() : null,
      intervalMinutes: interval,
      descriptionExtra: clean(descriptionExtra).trim().slice(0, 1000),
      includeSource: !!includeSource,
      total, created: 0, campaignId: null,
    };
  }

  /** Giờ công khai cho video thứ k (Date) hoặc null = công khai ngay */
  slotFor(plan, k) {
    if (!plan.scheduleStart) return null;
    const at = new Date(plan.scheduleStart).getTime() + k * plan.intervalMinutes * 60000;
    return at - Date.now() > MIN_LEAD_MS ? new Date(at) : null;
  }

  /** Video này đã được xếp hàng/đăng lên kênh này chưa? (tránh đăng trùng khi chạy lại cùng file CSV) */
  async findDuplicate(plan, item) {
    if (!item.id) return null;
    return UploadedVideo.findOne({
      where: {
        account_youtube_id: plan.accountId,
        source_url: { [Op.like]: `%${item.id}%` },
        status: { [Op.notIn]: ['failed', 'skipped'] },
      },
    });
  }

  /** Xếp 1 video đã tải (item.file) vào hàng đợi upload. Trả bản ghi UploadedVideo. */
  async enqueue(plan, item) {
    if (!item.file) throw new Error('Video chưa có file để đăng');
    if (!plan.campaignId) {
      const c = await UploadCampaign.create({
        name: `${item.platform === 'douyin' ? 'Douyin' : 'TikTok'} → ${plan.email} (${new Date().toLocaleString('vi-VN')})`,
        account_youtube_id: plan.accountId, email: plan.email, status: 'new',
        scheduled_start_at: null,
        options: { visibility: 'public', deleteAfterUpload: false },
        total_videos: plan.total || 1,
      });
      plan.campaignId = c.id;
    }

    const { title, text, tags } = splitCaption(item.desc, `Video ${item.id || ''}`.trim());
    const parts = [text];
    if (plan.descriptionExtra) parts.push(plan.descriptionExtra);
    if (plan.includeSource) parts.push(`Nguồn: ${item.url}`);
    const description = cut(parts.filter(Boolean).join('\n\n'), MAX_DESC);

    const k = plan.created;
    const at = this.slotFor(plan, k);
    const row = await UploadedVideo.create({
      campaign_id: plan.campaignId,
      order_index: k,
      account_youtube_id: plan.accountId,
      email: plan.email,
      source_url: item.url,
      local_file_path: path.join(ROOT, item.file),
      title,
      video_description: description,
      tags,
      video_visibility: 'public',
      schedule_date: at,
      scheduled_start_at: null, // upload ngay; "hẹn giờ" ở đây là giờ công khai trên YouTube
      status: 'pending',
      download_attempts: 0,
      upload_attempts: 0,
    });
    plan.created++;
    item.uploadId = row.id;
    item.publishAt = at ? at.toISOString() : null;
    item.title = title;
    console.log(`📥 [PUBLISH] ${item.id} → ${plan.email}: "${title}" ${at ? `(công khai ${at.toISOString()})` : '(công khai ngay)'}`);

    const queue = require('./upload.queue.service'); // lazy: tránh vòng require
    queue.triggerTick();
    return row;
  }

  /** Cuối job: campaign không có video nào (tất cả lỗi) thì khỏi để "new" mãi; chốt số video thực tế */
  async finish(plan) {
    if (!plan.campaignId) return;
    try {
      await UploadCampaign.update({ total_videos: plan.created }, { where: { id: plan.campaignId } });
    } catch (e) {
      console.warn(`⚠️ [PUBLISH] Không cập nhật campaign #${plan.campaignId}: ${e.message}`);
    }
  }

  /** Trạng thái upload hiện tại của các bản ghi (để giao diện hiện "đang upload / đã đăng / lỗi") */
  async uploadStates(ids) {
    const list = (ids || []).filter(Boolean);
    if (!list.length) return {};
    const rows = await UploadedVideo.findAll({ where: { id: { [Op.in]: list } } });
    const out = {};
    for (const r of rows) {
      out[r.id] = { status: r.status, videoUrl: r.video_url || null, error: r.error_message || null };
    }
    return out;
  }
}

module.exports = new VideoPublishService();
