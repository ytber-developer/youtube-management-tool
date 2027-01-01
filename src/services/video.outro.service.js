const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

/**
 * Ghép file âm thanh (.wav) vào cuối video đã tải:
 *   - khung hình cuối của video được giữ nguyên (đứng hình) trong đúng thời lượng của file âm thanh,
 *   - âm thanh bắt đầu phát ngay khi video gốc hết, và video kết thúc cùng lúc âm thanh kết thúc.
 * Tổng thời lượng = video gốc + file âm thanh. Hình được encode lại (libx264) vì phải thêm khung hình.
 *
 * File âm thanh để trong downloads/sound/ (gitignored, thả tay vào thư mục hoặc upload qua API).
 */

const ROOT = path.join(__dirname, '../..');
const SOUNDS_DIR = path.join(ROOT, 'downloads', 'sound');
const SOUND_EXT = '.wav';
const OUTRO_DIR = path.join(ROOT, 'downloads', 'outro'); // video đã ghép (tạm, xoá sau khi upload)
// Video sau khi ghép phải dài hơn 3 phút (181 s cho chắc, tránh làm tròn xuống 3:00)
const MIN_TOTAL_SECONDS = 184; // 181 + biên 3 s phòng khi cắt đuôi nhiễu (cleanEnd)

function run(bin, args, timeout = 10 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { maxBuffer: 64 * 1024 * 1024, timeout }, (err, stdout, stderr) => {
      if (err) {
        const msg = String(stderr || err.message).trim().split('\n').slice(-3).join(' | ');
        return reject(new Error(msg || err.message));
      }
      resolve(stdout);
    });
  });
}

class VideoOutroService {
  constructor() {
    this.SOUNDS_DIR = SOUNDS_DIR;
    this.MIN_TOTAL_SECONDS = MIN_TOTAL_SECONDS;
    this._bins = null;
  }

  /** { ffmpeg, ffprobe } — env FFMPEG_BIN/FFPROBE_BIN, Homebrew, rồi PATH. */
  async bins() {
    if (this._bins) return this._bins;
    const pick = async (name, envVal) => {
      const win = process.platform === 'win32';
      const home = process.env.USERPROFILE || '';
      const cands = [envVal, `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, name,
        ...(win ? [`C:\\ffmpeg\\bin\\${name}.exe`, `C:\\ProgramData\\chocolatey\\bin\\${name}.exe`,
          home && `${home}\\scoop\\shims\\${name}.exe`] : [])].filter(Boolean);
      // Bản đi kèm theo npm install (ffmpeg-static, @ffprobe-installer/ffprobe) — dùng khi máy chưa cài ffmpeg
      try { cands.push(name === 'ffmpeg' ? require('ffmpeg-static') : require('@ffprobe-installer/ffprobe').path); } catch (_) { /* chưa cài gói */ }
      for (const c of cands.filter(Boolean)) {
        if (path.isAbsolute(c) && !fs.existsSync(c)) continue;
        try { await run(c, ['-version'], 10000); return c; } catch (_) { /* thử cái tiếp */ }
      }
      throw new Error(`Không tìm thấy ${name} (${process.platform === 'win32' ? 'Windows: winget install Gyan.FFmpeg, rồi mở lại terminal và chạy lại backend' : 'cài: brew install ffmpeg'}; hoặc đặt ${name === 'ffmpeg' ? 'FFMPEG_BIN' : 'FFPROBE_BIN'}=<đường dẫn đầy đủ> trong .env)`);
    };
    this._bins = {
      ffmpeg: await pick('ffmpeg', process.env.FFMPEG_BIN),
      ffprobe: await pick('ffprobe', process.env.FFPROBE_BIN),
    };
    return this._bins;
  }

  /** Thông tin file media: thời lượng (giây) + có luồng tiếng/hình không. */
  async probe(file) {
    const { ffprobe } = await this.bins();
    const out = await run(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type,duration:format=duration', '-of', 'json', file], 60000);
    const j = JSON.parse(out);
    const streams = j.streams || [];
    const v = streams.find(s => s.codec_type === 'video');
    const a = streams.find(s => s.codec_type === 'audio');
    const fmt = Number(j.format?.duration) || 0;
    return {
      duration: fmt || Number(v?.duration) || Number(a?.duration) || 0,
      videoDuration: Number(v?.duration) || fmt,
      hasVideo: !!v,
      hasAudio: !!a,
    };
  }

  /** Danh sách file âm thanh trong downloads/sound/ (kèm thời lượng). */
  async listSounds() {
    fs.mkdirSync(SOUNDS_DIR, { recursive: true });
    const names = fs.readdirSync(SOUNDS_DIR).filter(f => f.toLowerCase().endsWith(SOUND_EXT) && !f.startsWith('.')).sort();
    const out = [];
    for (const name of names) {
      const file = path.join(SOUNDS_DIR, name);
      let duration = null;
      try { duration = (await this.probe(file)).duration || null; } catch (_) { /* file hỏng → vẫn liệt kê */ }
      out.push({ name, size: fs.statSync(file).size, duration });
    }
    return out;
  }

  /** Tên các file .wav trong downloads/sound/ (không đọc nội dung, nhanh) */
  soundNames() {
    fs.mkdirSync(SOUNDS_DIR, { recursive: true });
    return fs.readdirSync(SOUNDS_DIR).filter(f => f.toLowerCase().endsWith(SOUND_EXT) && !f.startsWith('.')).sort();
  }

  /** Chọn ngẫu nhiên 1 file .wav trong downloads/sound/ */
  pickRandom() {
    const names = this.soundNames();
    if (!names.length) throw new Error('Thư mục downloads/sound/ chưa có file .wav nào');
    return names[Math.floor(Math.random() * names.length)];
  }

  /** Tên file → đường dẫn tuyệt đối trong downloads/sound/; chặn tên có đường dẫn (../). */
  resolveSound(name) {
    const n = String(name || '');
    if (!n || n !== path.basename(n) || !n.toLowerCase().endsWith(SOUND_EXT)) throw new Error(`Tên file âm thanh không hợp lệ: ${n}`);
    const file = path.join(SOUNDS_DIR, n);
    if (!fs.existsSync(file)) throw new Error(`Không thấy file âm thanh: ${n}`);
    return file;
  }

  /** Đường dẫn file sau khi ghép: <thư mục>/<tên video>__<tên sound>.mp4 */
  outputPath(videoFile, soundName) {
    const slug = path.basename(soundName, path.extname(soundName)).replace(/[^\w.-]/g, '_').slice(0, 60);
    const dir = path.dirname(videoFile);
    return path.join(dir, `${path.basename(videoFile, path.extname(videoFile))}__${slug}.mp4`);
  }

  /**
   * Ghép 1 sound vào cuối video.
   * @returns {Promise<{ file: string, skipped: boolean, duration: number }>}
   *   skipped = file đã ghép sẵn và còn mới hơn video + sound → không làm lại.
   */
  async apply(videoFile, soundName) {
    const soundFile = this.resolveSound(soundName);
    const out = this.outputPath(videoFile, soundName);
    if (fs.existsSync(out)) {
      const t = fs.statSync(out).mtimeMs;
      if (t >= fs.statSync(videoFile).mtimeMs && t >= fs.statSync(soundFile).mtimeMs) {
        return { file: out, skipped: true, duration: (await this.probe(out)).duration };
      }
    }
    const r = await this._render(videoFile, [soundFile], out);
    return { file: out, skipped: false, duration: r.duration };
  }

  /**
   * Ghép âm thanh NGẪU NHIÊN vào cuối video, đảm bảo tổng thời lượng > 3 phút:
   * luôn nối ít nhất 1 sound; nếu video + sound vẫn ngắn hơn MIN_TOTAL thì nối thêm sound ngẫu nhiên khác
   * (tránh lặp liền nhau, chỉ lặp lại khi đã dùng hết các file) cho tới khi đủ. Video đã dài thì chỉ nối 1 sound.
   * Khung hình cuối đứng yên suốt phần âm thanh nối thêm. File ra: <outDir>/<tên video>__outro.mp4
   * @param {string} videoFile
   * @param {{ outDir?: string, minTotal?: number }} [opts]
   * @returns {Promise<{ file: string, duration: number, sounds: string[] }>}
   */
  async applyRandom(videoFile, { outDir = OUTRO_DIR, minTotal = MIN_TOTAL_SECONDS } = {}) {
    const names = this.soundNames();
    if (!names.length) throw new Error('Thư mục downloads/sound/ chưa có file .wav nào');
    const vi = await this.probe(videoFile);
    if (!vi.hasVideo) throw new Error('File video không có hình');
    const durations = new Map();
    for (const n of names) {
      try { const d = (await this.probe(this.resolveSound(n))).duration; if (d > 0) durations.set(n, d); } catch (_) { /* file hỏng → bỏ qua */ }
    }
    const usable = [...durations.keys()];
    if (!usable.length) throw new Error('Không file .wav nào trong downloads/sound/ đọc được');

    const chosen = [];
    let total = vi.duration;
    let bag = [];
    while (chosen.length === 0 || (total < minTotal && chosen.length < 40)) {
      if (!bag.length) {
        bag = [...usable].sort(() => Math.random() - 0.5);
        if (bag.length > 1 && bag[0] === chosen[chosen.length - 1]) bag.push(bag.shift()); // không lặp liền nhau
      }
      const n = bag.shift();
      chosen.push(n);
      total += durations.get(n);
    }

    fs.mkdirSync(outDir, { recursive: true });
    const out = path.join(outDir, `${path.basename(videoFile, path.extname(videoFile))}__outro.mp4`);
    const r = await this._render(videoFile, chosen.map(n => this.resolveSound(n)), out);
    return { file: out, duration: r.duration, sounds: chosen };
  }

  /**
   * Thời điểm kết thúc "sạch" của video: nếu trong TAIL_WINDOW giây cuối có một lần đổi cảnh đột ngột
   * (thường là đoạn nhiễu/glitch ở đuôi), cắt tại đó; không có thì giữ nguyên độ dài.
   */
  async cleanEnd(ffmpeg, videoFile, duration) {
    const TAIL_WINDOW = 2.5;
    const start = Math.max(0, duration - TAIL_WINDOW);
    try {
      const stderr = await new Promise((resolve) => {
        execFile(ffmpeg, ['-hide_banner', '-ss', start.toFixed(3), '-i', videoFile,
          '-vf', "select='gt(scene,0.3)',showinfo", '-an', '-f', 'null', '-'],
        { maxBuffer: 64 * 1024 * 1024, timeout: 120000 }, (err, so, se) => resolve(String(se || '')));
      });
      const cuts = [...stderr.matchAll(/pts_time:([0-9.]+)/g)].map(m => start + Number(m[1]))
        .filter(t => t > start + 0.05 && t < duration - 0.02);
      if (!cuts.length) return duration;
      const cut = Math.min(...cuts) - 0.04; // lùi 1 khung để không dính khung đầu của đoạn nhiễu
      return cut >= 1 ? cut : duration;
    } catch (_) {
      return duration;
    }
  }

  /** Ghép lần lượt các file âm thanh vào cuối video; hình giữ khung cuối trong đúng tổng thời lượng âm thanh. */
  async _render(videoFile, soundFiles, out) {
    const { ffmpeg } = await this.bins();
    const vi = await this.probe(videoFile);
    const sis = await Promise.all(soundFiles.map(f => this.probe(f)));
    if (!vi.hasVideo) throw new Error('File tải về không có hình');
    sis.forEach((si, i) => {
      if (!si.hasAudio || !(si.duration > 0)) throw new Error(`File âm thanh không đọc được: ${path.basename(soundFiles[i])}`);
    });
    // Bỏ đuôi nhiễu/glitch của video (khung cuối thật thường là màn nhiễu) → đứng hình ở khung đẹp cuối cùng
    const V = await this.cleanEnd(ffmpeg, videoFile, vi.duration);
    const S = sis.reduce((a, si) => a + si.duration, 0);
    const total = V + S;

    // Phần tiếng gốc: đệm im lặng / cắt cho dài đúng bằng video, để âm thanh ghép bắt đầu ngay lúc video hết
    const fmt = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
    const args = ['-y', '-loglevel', 'error', '-i', videoFile];
    soundFiles.forEach(f => args.push('-i', f));
    let origAudio;
    if (vi.hasAudio) {
      origAudio = `[0:a]${fmt},apad=whole_dur=${V.toFixed(6)},atrim=end=${V.toFixed(6)},asetpts=PTS-STARTPTS[a0]`;
    } else {
      args.push('-f', 'lavfi', '-t', V.toFixed(6), '-i', 'anullsrc=r=48000:cl=stereo');
      origAudio = `[${soundFiles.length + 1}:a]${fmt},asetpts=PTS-STARTPTS[a0]`;
    }
    const filter = [
      `[0:v]trim=end=${V.toFixed(6)},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${S.toFixed(6)}[v]`,
      origAudio,
      ...soundFiles.map((_, i) => `[${i + 1}:a]${fmt},asetpts=PTS-STARTPTS[s${i}]`),
      `[a0]${soundFiles.map((_, i) => `[s${i}]`).join('')}concat=n=${soundFiles.length + 1}:v=0:a=1[a]`,
    ].join(';');

    const tmp = out.replace(/\.mp4$/, '') + '.part.mp4';
    try {
      await run(ffmpeg, [
        ...args, '-filter_complex', filter, '-map', '[v]', '-map', '[a]',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart',
        '-t', total.toFixed(6), tmp,
      ]);
      fs.renameSync(tmp, out);
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
      throw e;
    }
    return { duration: total };
  }
}

module.exports = new VideoOutroService();
