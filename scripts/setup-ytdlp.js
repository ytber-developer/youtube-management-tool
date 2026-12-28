// Cài yt-dlp (+curl_cffi) vào .venv-ytdlp — chạy được trên macOS/Linux/Windows: npm run crawler:setup
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const venv = path.join(root, '.venv-ytdlp');
const win = process.platform === 'win32';
const bin = n => path.join(venv, win ? 'Scripts' : 'bin', win ? `${n}.exe` : n);
const run = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit', cwd: root }).status === 0;

if (!fs.existsSync(bin('python'))) {
  const pythons = win ? [['py', ['-3']], ['python', []], ['python3', []]] : [['python3.12', []], ['python3', []]];
  const ok = pythons.some(([cmd, pre]) => run(cmd, [...pre, '-m', 'venv', venv]));
  if (!ok) {
    console.error('❌ Không tạo được venv: cần cài Python 3 (Windows: https://www.python.org/downloads/ — tick "Add python.exe to PATH")');
    process.exit(1);
  }
}
if (!run(bin('python'), ['-m', 'pip', 'install', '-q', '-U', 'yt-dlp[default,curl-cffi]'])) process.exit(1);
if (!run(bin('yt-dlp'), ['--version'])) process.exit(1);
console.log('✅ yt-dlp đã sẵn sàng — khởi động lại backend');
