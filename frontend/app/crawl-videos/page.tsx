'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link2, Loader2, Play, Copy, Download, CheckCircle, XCircle, Clock, ExternalLink, Cookie, Trash2, HardDriveDownload, Square, Volume2, Upload } from 'lucide-react';
import CrawlPublishPanel from '@/components/CrawlPublishPanel';
import { crawlerAPI, CrawlJob, CrawlTarget, CrawledVideo, CrawlPlatform, CrawlCookieStatus, DownloadJob, DownloadItem, SoundFile, UploadState } from '@/lib/api';

const LAST_JOB_KEY = 'crawl-videos:lastJob';
const LAST_DL_KEY = 'crawl-videos:lastDownload';
const SOUND_KEY = 'crawl-videos:sound';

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

function toCsv(rows: CrawledVideo[]) {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
  const head = ['url', 'id', 'type', 'desc', 'createdAt', 'duration', 'playCount', 'likeCount'];
  const lines = rows.map(v => [v.url, v.id, v.type, v.desc, v.createTime ? new Date(v.createTime * 1000).toISOString() : '', v.duration ?? '', v.playCount ?? '', v.likeCount ?? ''].map(esc).join(','));
  return '﻿' + [head.join(','), ...lines].join('\n');
}

function TargetCard({ t, onDownload }: { t: CrawlTarget; onDownload: (rows: CrawledVideo[]) => void }) {
  const [copied, setCopied] = useState(false);
  const [onlyVideo, setOnlyVideo] = useState(true);
  const rows = onlyVideo ? t.videos.filter(v => v.type === 'video') : t.videos;
  // Chọn video để tải (id). Bài ảnh không tải được nên không chọn được.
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
            <button onClick={() => onDownload(picked)} disabled={picked.length === 0}
              title={picked.length === 0 ? 'Tích chọn video trong bảng trước' : undefined}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-sm bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-40 disabled:cursor-not-allowed">
              <HardDriveDownload className="w-4 h-4" />Tải {picked.length} video đã chọn
            </button>
            <button onClick={copy} className="inline-flex items-center gap-1 px-3 py-1.5 text-sm border rounded hover:bg-gray-50">
              <Copy className="w-4 h-4" />{copied ? 'Đã copy' : `Copy ${out.length} link`}
            </button>
            <button onClick={() => download(`${fileBase}.txt`, out.map(v => v.url).join('\n'), 'text/plain')}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-sm border rounded hover:bg-gray-50">
              <Download className="w-4 h-4" />TXT
            </button>
            <button onClick={() => download(`${fileBase}.csv`, toCsv(out), 'text/csv')}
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
                      title={v.type !== 'video' ? 'Bài ảnh, không tải được' : 'Giữ Shift để chọn một dải'}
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

const UP_STATUS: Record<UploadState['status'], [string, string]> = {
  pending: ['text-gray-500', 'Chờ upload'],
  downloading: ['text-blue-700', 'Đang chuẩn bị'],
  downloaded: ['text-blue-700', 'Đang chuẩn bị'],
  uploading: ['text-blue-700', 'Đang upload'],
  completed: ['text-green-700', 'Đã upload'],
  failed: ['text-red-600', 'Upload lỗi'],
  skipped: ['text-gray-500', 'Bỏ qua'],
};
const fmtAt = (iso: string) => new Date(iso).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });

function DownloadPanel({ job, uploads, onCancel }: { job: DownloadJob; uploads: Record<string, UploadState>; onCancel: () => void }) {
  const busy = job.status === 'running' || job.status === 'queued';
  const finished = job.items.filter(i => i.status !== 'pending' && i.status !== 'running').length;
  const ok = job.items.filter(i => i.status === 'done' || i.status === 'exists').length;
  const failed = job.items.filter(i => i.status === 'failed').length;
  const pct = job.items.length ? Math.round((finished / job.items.length) * 100) : 0;
  const folders = Array.from(new Set(job.items.filter(i => i.file).map(i => i.file!.replace(/\/[^/]+$/, ''))));
  return (
    <div className="bg-white border rounded-lg">
      <div className="px-4 py-3 border-b space-y-2">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <HardDriveDownload className="w-5 h-5 text-green-600" />
          <span className="font-semibold text-gray-900">{job.publish ? 'Tải và đăng YouTube' : 'Tải video'}</span>
          {job.publish && <span className="text-xs px-1.5 py-0.5 rounded bg-red-100 text-red-700" title="Kênh sẽ đăng">→ {job.publish.email}{job.publish.channelName ? ` (${job.publish.channelName})` : ''}</span>}
          {job.outro && <span className="inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded bg-purple-100 text-purple-700"><Volume2 className="w-3.5 h-3.5" />+ {job.outro}</span>}
          <span className="text-gray-600">{finished}/{job.items.length} · {ok} xong{failed ? ` · ${failed} lỗi` : ''}</span>
          {busy && job.message && <span className="text-blue-700">— {job.message}</span>}
          {busy && (
            <button onClick={onCancel} className="ml-auto inline-flex items-center gap-1 px-3 py-1 text-sm border rounded hover:bg-gray-50">
              <Square className="w-3.5 h-3.5" />Dừng
            </button>
          )}
        </div>
        <div className="h-2 bg-gray-100 rounded">
          <div className="h-2 bg-green-500 rounded transition-all" style={{ width: `${pct}%` }} />
        </div>
        {folders.length > 0 && <div className="text-xs text-gray-500">Lưu tại: {folders.join(', ')}</div>}
      </div>
      <div className="max-h-[360px] overflow-auto divide-y text-sm">
        {job.items.map((i, k) => {
          const [cls, label] = DL_STATUS[i.status];
          return (
            <div key={k} className="flex items-center gap-3 px-4 py-1.5">
              <span className={`w-20 flex-shrink-0 ${cls}`}>
                {i.status === 'running' && <Loader2 className="inline w-3.5 h-3.5 mr-1 animate-spin" />}{label}
              </span>
              <span className="flex-1 min-w-0 truncate text-gray-700" title={i.url}>{i.desc || i.url}</span>
              <span className="w-20 text-right text-gray-500 flex-shrink-0">{i.size ? (i.size / 1048576).toFixed(1) + ' MB' : ''}</span>
              {i.uploadId != null && (() => {
                const u = uploads[String(i.uploadId)];
                const [ucls, ulabel] = UP_STATUS[u?.status || 'pending'];
                return (
                  <span className="w-64 flex-shrink-0 truncate text-xs" title={u?.error || undefined}>
                    <span className="text-gray-500">{i.publishAt ? `Hẹn ${fmtAt(i.publishAt)}` : 'Công khai ngay'} · </span>
                    <span className={ucls}>{ulabel}</span>
                    {u?.status === 'completed' && u.videoUrl && <a href={u.videoUrl} target="_blank" rel="noreferrer" className="ml-1 text-blue-600 hover:underline">xem</a>}
                    {u?.status === 'failed' && u.error && <span className="ml-1 text-red-600">{u.error}</span>}
                  </span>
                );
              })()}
              {i.error && <span className="w-64 truncate text-xs text-red-600 flex-shrink-0" title={i.error}>{i.error}</span>}
            </div>
          );
        })}
      </div>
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
  const [dlJob, setDlJob] = useState<DownloadJob | null>(null);
  const [dlText, setDlText] = useState('');
  const [dlError, setDlError] = useState<string | null>(null);
  const dlTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [dlUploads, setDlUploads] = useState<Record<string, UploadState>>({});
  const [sounds, setSounds] = useState<SoundFile[]>([]);
  const [sound, setSound] = useState(''); // '' = không ghép
  const [uploading, setUploading] = useState(false);

  const loadSounds = useCallback(async () => {
    try { setSounds((await crawlerAPI.sounds()).data); } catch { /* backend cũ chưa có route */ }
  }, []);
  useEffect(() => {
    loadSounds();
    try { setSound(localStorage.getItem(SOUND_KEY) || ''); } catch { /* ignore */ }
  }, [loadSounds]);
  const chooseSound = (name: string) => {
    setSound(name);
    try { localStorage.setItem(SOUND_KEY, name); } catch { /* ignore */ }
  };
  const uploadSound = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setDlError(null);
    try {
      const r = await crawlerAPI.uploadSound(file);
      await loadSounds();
      chooseSound(r.data.name);
    } catch (e: any) {
      setDlError(e.message);
    } finally {
      setUploading(false);
    }
  };

  const pollDl = useCallback(async (id: string) => {
    try {
      const res = await crawlerAPI.getDownload(id);
      setDlJob(res.data);
      const running = res.data.status === 'running' || res.data.status === 'queued';
      // Đăng YouTube: tải xong rồi vẫn theo dõi tiến độ upload (hàng đợi upload chạy từng video một)
      let uploading = false;
      if (res.data.publish && res.data.items.some(i => i.uploadId != null)) {
        const st = (await crawlerAPI.uploadStates(id)).data;
        setDlUploads(st);
        uploading = Object.values(st).some(u => u.status === 'pending' || u.status === 'downloading' || u.status === 'downloaded' || u.status === 'uploading');
      }
      if (running) dlTimer.current = setTimeout(() => pollDl(id), 1500);
      else if (uploading) dlTimer.current = setTimeout(() => pollDl(id), 6000);
    } catch {
      try { localStorage.removeItem(LAST_DL_KEY); } catch { /* ignore */ }
    }
  }, []);

  const startDownload = async (body: { items: CrawledVideo[] } | { urls: string[] }) => {
    setDlError(null);
    try {
      const outro = sound && sounds.some(s => s.name === sound) ? sound : null;
      const res = await crawlerAPI.download({ ...body, outro });
      try { localStorage.setItem(LAST_DL_KEY, res.data.id); } catch { /* ignore */ }
      setDlJob(res.data);
      if (dlTimer.current) clearTimeout(dlTimer.current);
      pollDl(res.data.id);
    } catch (e: any) {
      setDlError(e.message);
    }
  };

  const onPublishStarted = (job: DownloadJob) => {
    try { localStorage.setItem(LAST_DL_KEY, job.id); } catch { /* ignore */ }
    setDlJob(job);
    setDlUploads({});
    if (dlTimer.current) clearTimeout(dlTimer.current);
    pollDl(job.id);
  };

  const downloadPasted = () => {
    const urls = dlText.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (!urls.length) { setDlError('Dán ít nhất 1 link video'); return; }
    startDownload({ urls });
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
    let dl: string | null = null;
    try { dl = localStorage.getItem(LAST_DL_KEY); } catch { /* ignore */ }
    if (dl) pollDl(dl);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      if (dlTimer.current) clearTimeout(dlTimer.current);
    };
  }, [poll, pollDl]);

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

      <div className="bg-white border rounded-lg p-4 space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <Volume2 className="w-5 h-5 text-purple-600" />
          <label className="text-sm font-medium text-gray-700">Ghép âm thanh vào cuối video khi tải</label>
          <select value={sound} onChange={e => chooseSound(e.target.value)} className="border rounded px-2 py-1 text-sm min-w-[220px]">
            <option value="">Không ghép</option>
            {sounds.map(s => (
              <option key={s.name} value={s.name}>{s.name}{s.duration ? ` (${s.duration.toFixed(1)}s)` : ''}</option>
            ))}
          </select>
          <label className={`inline-flex items-center gap-1 px-3 py-1 text-sm border rounded cursor-pointer hover:bg-gray-50 ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
            {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}Thêm file .wav
            <input type="file" accept=".wav,audio/wav,audio/x-wav" className="hidden"
              onChange={e => { uploadSound(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
        </div>
        <p className="text-xs text-gray-500">
          Khung hình cuối được giữ đứng yên suốt thời lượng file âm thanh, âm thanh phát ngay khi video hết và video dừng khi âm thanh dứt (độ dài = video + âm thanh).
          Bản gốc vẫn giữ, bản ghép lưu thêm dạng <code>&lt;id&gt;__&lt;tên file&gt;.mp4</code>. File .wav lưu ở thư mục <code>sounds/</code>.
        </p>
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

      <div className="bg-white border rounded-lg p-4 space-y-3">
        <label className="block text-sm font-medium text-gray-700">Tải video từ link (mỗi dòng 1 link video TikTok/Douyin)</label>
        <textarea value={dlText} onChange={e => setDlText(e.target.value)} rows={3}
          placeholder={'https://www.tiktok.com/@tenuser/video/72...\nhttps://www.douyin.com/video/75...\nhttps://v.douyin.com/xxxxxx/'}
          className="w-full border rounded px-3 py-2 font-mono text-sm" />
        <div className="flex items-center gap-3">
          <button onClick={downloadPasted}
            className="inline-flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700">
            <HardDriveDownload className="w-4 h-4" />Tải video
          </button>
          <span className="text-xs text-gray-500">Lưu vào downloads/&lt;tiktok|douyin&gt;/&lt;user&gt;/&lt;id&gt;.mp4 (bản không watermark). Video đã tải rồi sẽ bỏ qua.</span>
        </div>
        {dlError && <div className="text-sm text-red-600">{dlError}</div>}
      </div>

      <CrawlPublishPanel sounds={sounds} sound={sound} onSound={chooseSound} onStarted={onPublishStarted} />

      {dlJob && <DownloadPanel job={dlJob} uploads={dlUploads} onCancel={() => { crawlerAPI.cancel(dlJob.id).catch(() => {}); }} />}

      <CookiePanel />

      {job && (
        <div className="space-y-4">
          <div className="flex items-center gap-3 text-sm text-gray-600">
            {busy && <Loader2 className="w-4 h-4 animate-spin text-blue-600" />}
            <span>Job {job.id} · {job.status === 'queued' ? 'đang chờ' : job.status === 'running' ? 'đang chạy' : job.status === 'done' ? 'xong' : 'lỗi'} · {total} mục</span>
            {job.message && <span className="text-blue-700">— {job.message}</span>}
          </div>
          {job.targets.map((t, i) => <TargetCard key={i} t={t} onDownload={rows => startDownload({ items: rows.map(({ media, ...v }) => v) })} />)}
        </div>
      )}
    </div>
  );
}
