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
   * Ghép sound vào cuối video.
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

    const { ffmpeg } = await this.bins();
    const [vi, si] = await Promise.all([this.probe(videoFile), this.probe(soundFile)]);
    if (!vi.hasVideo) throw new Error('File tải về không có hình');
    if (!si.hasAudio || !(si.duration > 0)) throw new Error(`File âm thanh không đọc được: ${soundName}`);
    const V = vi.duration;
    const S = si.duration;
    const total = V + S;

    // Phần tiếng gốc: đệm im lặng / cắt cho dài đúng bằng video, để âm thanh ghép bắt đầu ngay lúc video hết
    const fmt = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
    const args = ['-y', '-loglevel', 'error', '-i', videoFile, '-i', soundFile];
    let origAudio;
    if (vi.hasAudio) {
      origAudio = `[0:a]${fmt},apad=whole_dur=${V.toFixed(6)},atrim=end=${V.toFixed(6)},asetpts=PTS-STARTPTS[a0]`;
    } else {
      args.push('-f', 'lavfi', '-t', V.toFixed(6), '-i', 'anullsrc=r=48000:cl=stereo');
      origAudio = `[2:a]${fmt},asetpts=PTS-STARTPTS[a0]`;
    }
    const filter = [
      `[0:v]tpad=stop_mode=clone:stop_duration=${S.toFixed(6)}[v]`,
      origAudio,
      `[1:a]${fmt},asetpts=PTS-STARTPTS[a1]`,
      '[a0][a1]concat=n=2:v=0:a=1[a]',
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
    return { file: out, skipped: false, duration: total };
  }
}

module.exports = new VideoOutroService();
