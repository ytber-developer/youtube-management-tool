'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link2, Loader2, Play, Copy, Download, CheckCircle, XCircle, Clock, ExternalLink, Cookie, Trash2, HardDriveDownload, Square } from 'lucide-react';
import CrawlSchedulePanel from '@/components/CrawlSchedulePanel';
import { accountsAPI, crawlerAPI, Account, CrawlJob, CrawlTarget, CrawledVideo, CrawlPlatform, CrawlCookieStatus, DownloadJob, DownloadItem } from '@/lib/api';

const LAST_JOB_KEY = 'crawl-videos:lastJob';
const LAST_DL_KEY = 'crawl-videos:lastDownload';
const EXPORT_KEY = 'crawl-videos:exportOptions';

function fmtNum(n: number | null) {
  if (n == null) return '—';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}
function fmtDate(t: number | null) {
  if (!t) return '—';
  return new Date(t * 1000).toLocaleDateString('vi-VN');
}
function fmtDur(s: number | null) {
  if (!s) return '—';
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function StatusBadge({ s }: { s: CrawlTarget['status'] }) {
  const map = {
    pending: ['bg-gray-100 text-gray-600', 'Chờ', Clock],
    running: ['bg-blue-100 text-blue-700', 'Đang lấy', Loader2],
    done: ['bg-green-100 text-green-700', 'Xong', CheckCircle],
    failed: ['bg-red-100 text-red-700', 'Lỗi', XCircle],
  } as const;
  const [cls, label, Icon] = map[s];
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium ${cls}`}>
      <Icon className={`w-3.5 h-3.5 ${s === 'running' ? 'animate-spin' : ''}`} />{label}
    </span>
  );
}

function download(name: string, text: string, type: string) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

interface ExportOptions {
  channel: string;     // channel_name điền sẵn ('' = để trống)
  start: string;       // datetime-local "2026-12-30T14:00" (giờ VN), '' = để trống cột time
  every: number;
  unit: 'm' | 'h';
  oldestFirst: boolean;
}
const DEFAULT_EXPORT: ExportOptions = { channel: '', start: '', every: 2, unit: 'h', oldestFirst: false };

const pad2 = (n: number) => String(n).padStart(2, '0');
/** "2026-12-30T14:00" + k × khoảng cách → "2026-12-30 14:00" (cộng thuần số học, không đổi múi giờ) */
function slotTime(start: string, k: number, every: number, unit: 'm' | 'h') {
  const m = start.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return '';
  const base = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const d = new Date(base + k * every * (unit === 'h' ? 60 : 1) * 60000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

/** CSV để nạp vào "Hẹn giờ đăng YouTube": link_video, channel_name, time */
function toCsv(rows: CrawledVideo[], o: ExportOptions) {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
  const list = o.oldestFirst ? [...rows].reverse() : rows;
  const lines = list.map((v, k) => [v.url, o.channel, o.start ? slotTime(o.start, k, o.every, o.unit) : ''].map(esc).join(','));
  return '\ufeff' + [['link_video', 'channel_name', 'time'].join(','), ...lines].join('\n');
}

function ExportBar({ value, onChange }: { value: ExportOptions; onChange: (v: ExportOptions) => void }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  useEffect(() => {
    accountsAPI.getAccounts({ page: 1, limit: 5000 }).then(r => setAccounts(r.data || [])).catch(() => {});
  }, []);
  const set = (patch: Partial<ExportOptions>) => onChange({ ...value, ...patch });
  const names = Array.from(new Set(accounts.map(a => a.channelName).filter(Boolean))) as string[];
  return (
    <div className="bg-white border rounded-lg p-4 space-y-2">
      <div className="font-medium text-gray-900 text-sm">File CSV xuất ra (link_video, channel_name, time) — điền sẵn nếu muốn</div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2 text-gray-700">Kênh
          <select value={value.channel} onChange={e => set({ channel: e.target.value })} className="border rounded px-2 py-1 min-w-[200px]">
            <option value="">(để trống, tự điền vào file)</option>
            {names.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-gray-700">Giờ đầu (giờ VN)
          <input type="datetime-local" value={value.start} onChange={e => set({ start: e.target.value })} className="border rounded px-2 py-1" />
        </label>
        <label className="flex items-center gap-2 text-gray-700">Cách nhau
          <input type="number" min={1} value={value.every} onChange={e => set({ every: Math.max(1, Number(e.target.value) || 1) })} className="w-20 border rounded px-2 py-1" />
          <select value={value.unit} onChange={e => set({ unit: e.target.value as 'm' | 'h' })} className="border rounded px-2 py-1">
            <option value="m">phút</option><option value="h">giờ</option>
          </select>
        </label>
        <label className="flex items-center gap-1 text-gray-700">
          <input type="checkbox" checked={value.oldestFirst} onChange={e => set({ oldestFirst: e.target.checked })} />Video cũ nhất đăng trước
        </label>
      </div>
      <p className="text-xs text-gray-500">Bỏ trống giờ đầu thì cột time để trống (tự điền sau). Giờ sau được cộng theo khoảng cách, theo thứ tự các dòng.</p>
    </div>
  );
}


function TargetCard({ t, exportOpts }: { t: CrawlTarget; exportOpts: ExportOptions }) {
  const [copied, setCopied] = useState(false);
  const [onlyVideo, setOnlyVideo] = useState(true);
  const rows = onlyVideo ? t.videos.filter(v => v.type === 'video') : t.videos;
  // Chọn video để xuất (id). Bài ảnh không đăng được nên không chọn được.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [firstN, setFirstN] = useState(10);
  const lastClicked = useRef<number | null>(null);
  const selectable = rows.filter(v => v.type === 'video');
  const picked = selectable.filter(v => selected.has(v.id));
  const allPicked = selectable.length > 0 && picked.length === selectable.length;
  // Copy / TXT / CSV: có chọn thì theo phần đã chọn, không thì cả danh sách
  const out = selected.size ? rows.filter(v => selected.has(v.id)) : rows;

  const toggle = (i: number, checked: boolean, shift: boolean) => {
    const next = new Set(selected);
    const from = shift && lastClicked.current != null ? Math.min(lastClicked.current, i) : i;
    const to = shift && lastClicked.current != null ? Math.max(lastClicked.current, i) : i;
    for (let k = from; k <= to; k++) {
      if (rows[k].type !== 'video') continue;
      if (checked) next.add(rows[k].id); else next.delete(rows[k].id);
    }
    lastClicked.current = i;
    setSelected(next);
  };
  const selectAll = (on: boolean) => setSelected(on ? new Set(selectable.map(v => v.id)) : new Set());
  const selectFirst = () => setSelected(new Set(selectable.slice(0, Math.max(1, firstN)).map(v => v.id)));
  const who = t.user?.id || t.input;
  const fileBase = `${t.platform || 'crawl'}_${who}`.replace(/[^\w.-]/g, '_');

  const copy = async () => {
    await navigator.clipboard.writeText(out.map(v => v.url).join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="bg-white border rounded-lg">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-b">
        <StatusBadge s={t.status} />
        <span className="text-xs uppercase font-semibold text-gray-500">{t.platform || '?'}</span>
        <span className="font-medium text-gray-900 break-all">
          {t.user?.nickname ? `${t.user.nickname} (@${t.user.id})` : t.input}
        </span>
        <span className="text-sm text-gray-500">{t.videos.length}{t.totalOnProfile ? ` / ${t.totalOnProfile}` : ''} mục</span>
        {t.source && <span className="text-xs px-1.5 py-0.5 rounded bg-gray-100 text-gray-500">{t.source === 'yt-dlp' ? 'yt-dlp' : 'Chrome'}</span>}
        {t.videos.length > 0 && (
          <div className="ml-auto flex items-center gap-2">
            <label className="flex items-center gap-1 text-sm text-gray-600">
              <input type="checkbox" checked={onlyVideo} onChange={e => setOnlyVideo(e.target.checked)} />
              Chỉ video (bỏ bài ảnh)
            </label>
            <span className="inline-flex items-center gap-1 text-sm text-gray-600">
              Chọn
              <input type="number" min={1} value={firstN} onChange={e => setFirstN(Number(e.target.value) || 1)}
                className="w-16 border rounded px-1.5 py-1" />
              video mới nhất
              <button onClick={selectFirst} className="px-2 py-1 border rounded hover:bg-gray-50">Chọn</button>
            </span>
            <button onClick={copy} className="inline-flex items-center gap-1 px-3 py-1.5 text-sm border rounded hover:bg-gray-50">
              <Copy className="w-4 h-4" />{copied ? 'Đã copy' : `Copy ${out.length} link`}
            </button>
            <button onClick={() => download(`${fileBase}.txt`, out.map(v => v.url).join('\n'), 'text/plain')}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-sm border rounded hover:bg-gray-50">
              <Download className="w-4 h-4" />TXT
            </button>
            <button onClick={() => download(`${fileBase}.csv`, toCsv(out.filter(v => v.type === 'video'), exportOpts), 'text/csv')}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-sm border rounded hover:bg-gray-50">
              <Download className="w-4 h-4" />CSV
            </button>
          </div>
        )}
      </div>
      {t.error && <div className="px-4 py-2 text-sm text-red-600 bg-red-50">{t.error}</div>}
      {t.savedTo && <div className="px-4 py-1 text-xs text-gray-500">Đã lưu: {t.savedTo}</div>}
      {rows.length > 0 && (
        <div className="max-h-[480px] overflow-auto">
          {selected.size > 0 && <div className="px-4 py-1 text-xs text-green-700 bg-green-50 border-b">Đã chọn {picked.length}/{selectable.length} video (giữ Shift để chọn một dải)</div>}
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 sticky top-0">
              <tr className="text-left text-gray-500">
                <th className="px-3 py-2 w-8">
                  <input type="checkbox" checked={allPicked} onChange={e => selectAll(e.target.checked)}
                    title="Chọn / bỏ chọn tất cả video" />
                </th>
                <th className="px-3 py-2 w-10">#</th>
                <th className="px-3 py-2">Video</th>
                <th className="px-3 py-2 whitespace-nowrap">Ngày đăng</th>
                <th className="px-3 py-2">Dài</th>
                <th className="px-3 py-2">Xem</th>
                <th className="px-3 py-2">Thích</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((v, i) => (
                <tr key={v.id} className={selected.has(v.id) ? 'bg-green-50 hover:bg-green-50' : 'hover:bg-gray-50'}>
                  <td className="px-3 py-2">
                    <input type="checkbox" disabled={v.type !== 'video'} checked={selected.has(v.id)}
                      title={v.type !== 'video' ? 'Bài ảnh, không đăng được' : 'Giữ Shift để chọn một dải'}
                      onClick={e => { if (v.type === 'video') toggle(i, !selected.has(v.id), (e as React.MouseEvent).shiftKey); }}
                      onChange={() => { /* xử lý ở onClick để đọc được phím Shift */ }} />
                  </td>
                  <td className="px-3 py-2 text-gray-400">{i + 1}</td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-3">
                      {v.cover
                        ? <img src={v.cover} referrerPolicy="no-referrer" alt="" className="w-10 h-14 object-cover rounded bg-gray-100 flex-shrink-0" />
                        : <div className="w-10 h-14 rounded bg-gray-100 flex-shrink-0" />}
                      <div className="min-w-0">
                        <div className="line-clamp-2 text-gray-800">
                          {v.pinned && <span className="mr-1 text-xs text-orange-600 font-medium">[Ghim]</span>}
                          {v.type === 'photo' && <span className="mr-1 text-xs text-purple-600 font-medium">[Ảnh]</span>}
                          {v.desc || <span className="text-gray-400">(không có mô tả)</span>}
                        </div>
                        <a href={v.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline break-all">
                          {v.url}<ExternalLink className="w-3 h-3 flex-shrink-0" />
                        </a>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDate(v.createTime)}</td>
                  <td className="px-3 py-2">{fmtDur(v.duration)}</td>
                  <td className="px-3 py-2">{fmtNum(v.playCount)}</td>
                  <td className="px-3 py-2">{fmtNum(v.likeCount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CookiePanel() {
  const [status, setStatus] = useState<Record<CrawlPlatform, CrawlCookieStatus | null> | null>(null);
  const [platform, setPlatform] = useState<CrawlPlatform>('tiktok');
  const [raw, setRaw] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    crawlerAPI.cookieStatus().then(r => setStatus(r.data)).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const save = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const r = await crawlerAPI.saveCookies(platform, raw);
      setMsg({ ok: true, text: r.message + (r.data.loggedIn ? '' : ' (không thấy cookie đăng nhập sessionid — có thể chưa đăng nhập)') });
      setRaw('');
      load();
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setSaving(false);
    }
  };

  const clear = async (p: CrawlPlatform) => {
    await crawlerAPI.clearCookies(p).catch(() => {});
    load();
  };

  return (
    <div className="bg-white border rounded-lg p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Cookie className="w-5 h-5 text-amber-600" />
        <h2 className="font-semibold text-gray-900">Cookie đăng nhập (giảm captcha)</h2>
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        {(['tiktok', 'douyin'] as CrawlPlatform[]).map(p => {
          const st = status?.[p];
          return (
            <div key={p} className="flex items-center gap-2">
              <span className="uppercase font-semibold text-gray-500 text-xs">{p}</span>
              {st ? (
                <>
                  <span className={st.loggedIn ? 'text-green-700' : 'text-amber-700'}>
                    {st.count} cookie{st.loggedIn ? ' · đã đăng nhập' : ' · chưa có sessionid'}
                    {st.appliedAt ? ' · đã nạp vào Chrome' : ' · nạp ở lần lấy link tới'}
                  </span>
                  <button onClick={() => clear(p)} title="Xoá cookie đã lưu" className="text-gray-400 hover:text-red-600">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </>
              ) : <span className="text-gray-400">chưa có</span>}
            </div>
          );
        })}
      </div>
      <div className="flex items-center gap-2">
        <select value={platform} onChange={e => setPlatform(e.target.value as CrawlPlatform)} className="border rounded px-2 py-1 text-sm">
          <option value="tiktok">TikTok</option>
          <option value="douyin">Douyin</option>
        </select>
        <span className="text-xs text-gray-500">
          Dán JSON export từ extension Cookie-Editor, hoặc chuỗi <code>cookie:</code> copy từ DevTools → Network.
        </span>
      </div>
      <textarea value={raw} onChange={e => setRaw(e.target.value)} rows={3}
        placeholder='[{"name":"sessionid","value":"...","domain":".tiktok.com",...}]  hoặc  sessionid=...; tt_csrf_token=...'
        className="w-full border rounded px-3 py-2 font-mono text-xs" />
      <div className="flex items-center gap-3">
        <button onClick={save} disabled={saving || !raw.trim()}
          className="inline-flex items-center gap-2 px-3 py-1.5 bg-amber-600 text-white text-sm rounded hover:bg-amber-700 disabled:opacity-50">
          {saving && <Loader2 className="w-4 h-4 animate-spin" />}Lưu cookie
        </button>
        {msg && <span className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</span>}
      </div>
      <p className="text-xs text-gray-500">Cookie chỉ lưu trên máy này (browser-profiles/, không commit). Nên dùng tài khoản phụ, không dùng tài khoản chính.</p>
    </div>
  );
}

const DL_STATUS: Record<DownloadItem['status'], [string, string]> = {
  pending: ['text-gray-500', 'Chờ'],
  running: ['text-blue-700', 'Đang tải'],
  done: ['text-green-700', 'Đã tải'],
  exists: ['text-green-700', 'Đã có sẵn'],
  skipped: ['text-gray-500', 'Bỏ qua'],
  failed: ['text-red-600', 'Lỗi'],
};

/** Tải thử video từ link dán tay (không đăng, chỉ để kiểm tra việc tải) */
function TestDownloadPanel() {
  const [text, setText] = useState('');
  const [job, setJob] = useState<DownloadJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const poll = useCallback(async (id: string) => {
    try {
      const res = await crawlerAPI.getDownload(id);
      setJob(res.data);
      if (res.data.status === 'running' || res.data.status === 'queued') timer.current = setTimeout(() => poll(id), 1500);
    } catch {
      try { localStorage.removeItem(LAST_DL_KEY); } catch { /* ignore */ }
    }
  }, []);
  useEffect(() => {
    let id: string | null = null;
    try { id = localStorage.getItem(LAST_DL_KEY); } catch { /* ignore */ }
    if (id) poll(id);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [poll]);

  const start = async () => {
    const urls = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (!urls.length) { setError('Dán ít nhất 1 link video'); return; }
    setError(null);
    try {
      const res = await crawlerAPI.download(urls);
      try { localStorage.setItem(LAST_DL_KEY, res.data.id); } catch { /* ignore */ }
      setJob(res.data);
      if (timer.current) clearTimeout(timer.current);
      poll(res.data.id);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const busy = job?.status === 'running' || job?.status === 'queued';
  return (
    <div className="bg-white border rounded-lg p-4 space-y-3">
      <label className="block text-sm font-medium text-gray-700">Tải thử video từ link (mỗi dòng 1 link video TikTok/Douyin)</label>
      <textarea value={text} onChange={e => setText(e.target.value)} rows={3}
        placeholder={'https://www.tiktok.com/@tenuser/video/72...\nhttps://www.douyin.com/video/75...\nhttps://v.douyin.com/xxxxxx/'}
        className="w-full border rounded px-3 py-2 font-mono text-sm" />
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={start} className="inline-flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700">
          <HardDriveDownload className="w-4 h-4" />Tải video
        </button>
        {busy && job && (
          <button onClick={() => { crawlerAPI.cancel(job.id).catch(() => {}); }} className="inline-flex items-center gap-1 px-3 py-2 text-sm border rounded hover:bg-gray-50">
            <Square className="w-3.5 h-3.5" />Dừng
          </button>
        )}
        <span className="text-xs text-gray-500">Chỉ để thử: lưu vào downloads/&lt;tiktok|douyin&gt;/&lt;user&gt;/&lt;id&gt;.mp4 (bản không watermark), không đăng và không ghép âm thanh. Video đã tải rồi sẽ bỏ qua.</span>
      </div>
      {error && <div className="text-sm text-red-600">{error}</div>}
      {job && (
        <div className="border rounded divide-y text-sm max-h-[300px] overflow-auto">
          {busy && job.message && <div className="px-3 py-1.5 text-blue-700">{job.message}</div>}
          {job.items.map((i, k) => {
            const [cls, label] = DL_STATUS[i.status];
            return (
              <div key={k} className="flex items-center gap-3 px-3 py-1.5">
                <span className={`w-20 flex-shrink-0 ${cls}`}>{i.status === 'running' && <Loader2 className="inline w-3.5 h-3.5 mr-1 animate-spin" />}{label}</span>
                <span className="flex-1 min-w-0 truncate text-gray-700" title={i.url}>{i.desc || i.url}</span>
                <span className="w-20 text-right text-gray-500 flex-shrink-0">{i.size ? (i.size / 1048576).toFixed(1) + ' MB' : ''}</span>
                {i.file && <span className="max-w-[260px] truncate text-xs text-gray-500" title={i.file}>{i.file}</span>}
                {i.error && <span className="max-w-[260px] truncate text-xs text-red-600" title={i.error}>{i.error}</span>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function CrawlVideosPage() {
  const [text, setText] = useState('');
  const [max, setMax] = useState(200);
  const [job, setJob] = useState<CrawlJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [exportOpts, setExportOpts] = useState<ExportOptions>(DEFAULT_EXPORT);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(EXPORT_KEY);
      if (saved) setExportOpts({ ...DEFAULT_EXPORT, ...JSON.parse(saved) });
    } catch { /* ignore */ }
  }, []);
  const changeExport = (v: ExportOptions) => {
    setExportOpts(v);
    try { localStorage.setItem(EXPORT_KEY, JSON.stringify(v)); } catch { /* ignore */ }
  };

  const poll = useCallback(async (id: string) => {
    try {
      const res = await crawlerAPI.get(id);
      setJob(res.data);
      if (res.data.status === 'running' || res.data.status === 'queued') {
        timer.current = setTimeout(() => poll(id), 2000);
      }
    } catch (e: any) {
      setError(e.message);
      try { localStorage.removeItem(LAST_JOB_KEY); } catch { /* ignore */ }
    }
  }, []);

  // Mở lại trang → xem tiếp job gần nhất (job chỉ còn trong bộ nhớ backend, restart là mất)
  useEffect(() => {
    let id: string | null = null;
    try { id = localStorage.getItem(LAST_JOB_KEY); } catch { /* ignore */ }
    if (id) poll(id);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [poll]);

  const start = async () => {
    const urls = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (!urls.length) { setError('Nhập ít nhất 1 link user'); return; }
    setError(null);
    setStarting(true);
    try {
      const res = await crawlerAPI.start(urls, max);
      try { localStorage.setItem(LAST_JOB_KEY, res.data.id); } catch { /* ignore */ }
      setJob(res.data);
      if (timer.current) clearTimeout(timer.current);
      poll(res.data.id);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setStarting(false);
    }
  };

  const busy = job?.status === 'running' || job?.status === 'queued';
  const total = job?.targets.reduce((s, t) => s + t.videos.length, 0) ?? 0;

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-2">
        <Link2 className="w-6 h-6 text-blue-600" />
        <h1 className="text-2xl font-bold text-gray-900">Lấy link video TikTok / Douyin</h1>
      </div>

      <div className="bg-white border rounded-lg p-4 space-y-3">
        <label className="block text-sm font-medium text-gray-700">Link user (mỗi dòng 1 link)</label>
        <textarea
          value={text}
          onChange={e => setText(e.target.value)}
          rows={5}
          placeholder={'https://www.tiktok.com/@tenuser\n@tenuser\nhttps://www.douyin.com/user/MS4wLjABAAAA...\nhttps://v.douyin.com/xxxxxx/'}
          className="w-full border rounded px-3 py-2 font-mono text-sm"
        />
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm text-gray-700">
            Tối đa mỗi user
            <input type="number" min={1} max={5000} value={max}
              onChange={e => setMax(Number(e.target.value) || 1)}
              className="w-24 border rounded px-2 py-1" />
          </label>
          <button onClick={start} disabled={starting}
            className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50">
            {starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            Lấy link
          </button>
          {busy && <span className="text-sm text-gray-500">Job khác đang chạy thì job mới sẽ xếp hàng chờ.</span>}
        </div>
        <p className="text-xs text-gray-500">
          TikTok lấy bằng yt-dlp, không mở trình duyệt (cài một lần: <code>npm run crawler:setup</code>). Douyin, hoặc khi yt-dlp lỗi, tool mở cửa sổ Chrome riêng: nếu hiện captcha hoặc bảng đăng nhập, giải tay trên cửa sổ đó — tool chờ tối đa 3 phút rồi chạy tiếp.
        </p>
        {error && <div className="text-sm text-red-600">{error}</div>}
      </div>

      <TestDownloadPanel />

      <ExportBar value={exportOpts} onChange={changeExport} />

      {job && (
        <div className="space-y-4">
          <div className="flex items-center gap-3 text-sm text-gray-600">
            {busy && <Loader2 className="w-4 h-4 animate-spin text-blue-600" />}
            <span>Job {job.id} · {job.status === 'queued' ? 'đang chờ' : job.status === 'running' ? 'đang chạy' : job.status === 'done' ? 'xong' : 'lỗi'} · {total} mục</span>
            {job.message && <span className="text-blue-700">— {job.message}</span>}
          </div>
          {job.targets.map((t, i) => <TargetCard key={i} t={t} exportOpts={exportOpts} />)}
        </div>
      )}

      <CrawlSchedulePanel />

      <CookiePanel />
    </div>
  );
}
