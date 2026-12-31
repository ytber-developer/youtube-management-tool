// Cập nhật tool: kéo code mới → cài thư viện → chạy migration → cập nhật yt-dlp.
// Chạy: npm run update  (Windows: bấm đúp update.bat). Xong thì khởi động lại backend.
const { spawnSync } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
const win = process.platform === 'win32';
const npm = win ? 'npm.cmd' : 'npm';

function step(title, cmd, args, { optional = false, capture = false } = {}) {
  console.log(`\n▶ ${title}`);
  const r = spawnSync(cmd, args, { cwd: root, stdio: capture ? 'pipe' : 'inherit', encoding: 'utf8', shell: win && cmd.endsWith('.cmd') });
  if (r.status !== 0) {
    if (optional) { console.warn(`⚠️ Bỏ qua (lỗi không chặn): ${title}`); return r; }
    console.error(`\n❌ Dừng ở bước: ${title}`);
    process.exit(r.status || 1);
  }
  return r;
}

const git = (args, o) => step(`git ${args.join(' ')}`, 'git', args, o);
const out = args => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout.trim();

const branch = out(['branch', '--show-current']);
const before = out(['rev-parse', '--short', 'HEAD']);
console.log(`📍 Nhánh: ${branch || '(detached)'} — bản hiện tại ${before}`);

if (out(['status', '--porcelain', '--untracked-files=no'])) {
  console.warn('⚠️ Có file đã sửa trên máy này. Nếu trùng với file cập nhật thì git pull sẽ báo lỗi (khi đó hãy `git stash` trước).');
}

git(['pull', '--ff-only']);
const after = out(['rev-parse', '--short', 'HEAD']);
console.log(before === after ? '✅ Đã là bản mới nhất' : `✅ ${before} → ${after}`);

step('Cài thư viện (npm install)', npm, ['install']);
step('Chạy migration database', npm, ['run', 'migrate']);
step('Cập nhật yt-dlp (lấy link TikTok không cần Chrome)', npm, ['run', 'crawler:setup'], { optional: true });

console.log('\n🎉 Cập nhật xong. Hãy tắt backend đang chạy (Ctrl+C) rồi chạy lại: npm run dev:all');
