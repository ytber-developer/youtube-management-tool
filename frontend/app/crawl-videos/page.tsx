'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link2, Loader2, Play, Trash2 } from 'lucide-react';
import CrawlSchedulePanel from '@/components/CrawlSchedulePanel';
import { accountsAPI, crawlerAPI, Account, CrawlJob, CrawlPlatform, CrawlCookieStatus } from '@/lib/api';

const LAST_JOB_KEY = 'crawl-videos:lastJob';
const FILL_KEY = 'crawl-videos:csvFill';

interface Fill { channel: string; start: string; every: number; unit: 'm' | 'h' }
const DEFAULT_FILL: Fill = { channel: '', start: '', every: 2, unit: 'h' };
const pad2 = (n: number) => String(n).padStart(2, '0');
/** "2026-12-30T14:00" + k × khoảng cách → "2026-12-30 14:00" (cộng thuần số học, giờ VN) */
function slotTime(f: Fill, k: number) {
  const m = f.start.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) + k * f.every * (f.unit === 'h' ? 60 : 1) * 60000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

function saveFile(name: string, text: string, type: string) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** CSV để nạp vào mục 2: link_video, channel_name, time (điền sẵn nếu đã nhập, không thì để trống) */
function toCsv(urls: string[], f: Fill) {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  return '\ufeff' + ['link_video,channel_name,time', ...urls.map((u, k) => [esc(u), esc(f.channel), esc(slotTime(f, k))].join(','))].join('\n');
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
    <div className="space-y-3 pt-3">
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

export default function CrawlVideosPage() {
  const [text, setText] = useState('');
  const [max, setMax] = useState(200);
  const [job, setJob] = useState<CrawlJob | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [starting, setStarting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishing = useRef<string | null>(null);
  const [fill, setFill] = useState<Fill>(DEFAULT_FILL);
  const fillRef = useRef<Fill>(DEFAULT_FILL);
  const [channels, setChannels] = useState<string[]>([]);
  useEffect(() => {
    try { const v = localStorage.getItem(FILL_KEY); if (v) { const f = { ...DEFAULT_FILL, ...JSON.parse(v) }; setFill(f); fillRef.current = f; } } catch { /* ignore */ }
    accountsAPI.getAccounts({ page: 1, limit: 5000 })
      .then(r => setChannels(Array.from(new Set((r.data || []).map((a: Account) => a.channelName).filter(Boolean))) as string[]))
      .catch(() => {});
  }, []);
  const changeFill = (patch: Partial<Fill>) => {
    const f = { ...fill, ...patch };
    setFill(f);
    fillRef.current = f;
    try { localStorage.setItem(FILL_KEY, JSON.stringify(f)); } catch { /* ignore */ }
  };

  /** Job xong → tải CSV về luôn → xoá dữ liệu crawl trên máy chủ */
  const finish = useCallback(async (j: CrawlJob) => {
    if (finishing.current === j.id) return;
    finishing.current = j.id;
    const urls: string[] = [];
    for (const t of j.targets) for (const v of t.videos) if (v.type === 'video' && !urls.includes(v.url)) urls.push(v.url);
    const errors = j.targets.filter(t => t.error).map(t => `${t.input}: ${t.error}`);
    if (urls.length) {
      saveFile(`links_${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.csv`, toCsv(urls, fillRef.current), 'text/csv');
    }
    await crawlerAPI.removeJob(j.id).catch(() => {});
    try { localStorage.removeItem(LAST_JOB_KEY); } catch { /* ignore */ }
    setJob(null);
    setStatus(urls.length
      ? { ok: true, text: `Đã tải file CSV ${urls.length} link và xoá dữ liệu crawl.${errors.length ? ` Lỗi: ${errors.join('; ')}` : ''}` }
      : { ok: false, text: errors.length ? errors.join('; ') : 'Không lấy được link nào' });
  }, []);

  const poll = useCallback(async (id: string) => {
    try {
      const res = await crawlerAPI.get(id);
      setJob(res.data);
      if (res.data.status === 'running' || res.data.status === 'queued') {
        timer.current = setTimeout(() => poll(id), 2000);
      } else {
        finish(res.data);
      }
    } catch (e: any) {
      setStatus({ ok: false, text: e.message });
      try { localStorage.removeItem(LAST_JOB_KEY); } catch { /* ignore */ }
    }
  }, [finish]);

  // Mở lại trang giữa chừng → theo dõi tiếp job gần nhất (job chỉ nằm trong bộ nhớ backend)
  useEffect(() => {
    let id: string | null = null;
    try { id = localStorage.getItem(LAST_JOB_KEY); } catch { /* ignore */ }
    if (id) poll(id);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [poll]);

  const start = async () => {
    const urls = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (!urls.length) { setStatus({ ok: false, text: 'Nhập ít nhất 1 link user' }); return; }
    setStatus(null);
    setStarting(true);
    try {
      const res = await crawlerAPI.start(urls, max);
      try { localStorage.setItem(LAST_JOB_KEY, res.data.id); } catch { /* ignore */ }
      setJob(res.data);
      if (timer.current) clearTimeout(timer.current);
      poll(res.data.id);
    } catch (e: any) {
      setStatus({ ok: false, text: e.message });
    } finally {
      setStarting(false);
    }
  };

  const busy = starting || job?.status === 'running' || job?.status === 'queued';
  const found = job?.targets.reduce((s, t) => s + t.videos.length, 0) ?? 0;

  return (
    <div className="p-6 space-y-6 max-w-4xl">
      <div className="flex items-center gap-2">
        <Link2 className="w-6 h-6 text-blue-600" />
        <h1 className="text-2xl font-bold text-gray-900">TikTok / Douyin → YouTube</h1>
      </div>

      <div className="bg-white border rounded-lg p-4 space-y-3">
        <h2 className="font-semibold text-gray-900">1. Lấy link video của user → tải file CSV</h2>
        <textarea value={text} onChange={e => setText(e.target.value)} rows={3}
          placeholder={'https://www.tiktok.com/@tenuser\nhttps://www.douyin.com/user/MS4wLjABAAAA...'}
          className="w-full border rounded px-3 py-2 font-mono text-sm" />
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm text-gray-700">Tối đa mỗi user
            <input type="number" min={1} max={5000} value={max} onChange={e => setMax(Number(e.target.value) || 1)} className="w-24 border rounded px-2 py-1" />
          </label>
          <button onClick={start} disabled={busy}
            className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}Lấy link và tải CSV
          </button>
          {busy && <span className="text-sm text-blue-700">{job?.message || 'Đang lấy link…'}{found ? ` · ${found} link` : ''}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm border-t pt-3">
          <span className="text-gray-600">Điền sẵn vào file:</span>
          <label className="flex items-center gap-2 text-gray-700">Tên kênh
            <input list="crawl-channels" value={fill.channel} onChange={e => changeFill({ channel: e.target.value })}
              placeholder="channel_name" className="border rounded px-2 py-1 w-52" />
            <datalist id="crawl-channels">{channels.map(n => <option key={n} value={n} />)}</datalist>
          </label>
          <label className="flex items-center gap-2 text-gray-700">Giờ đầu (giờ VN)
            <input type="datetime-local" value={fill.start} onChange={e => changeFill({ start: e.target.value })} className="border rounded px-2 py-1" />
          </label>
          <label className="flex items-center gap-2 text-gray-700">Cách nhau
            <input type="number" min={1} value={fill.every} onChange={e => changeFill({ every: Math.max(1, Number(e.target.value) || 1) })} className="w-16 border rounded px-2 py-1" />
            <select value={fill.unit} onChange={e => changeFill({ unit: e.target.value as 'm' | 'h' })} className="border rounded px-2 py-1">
              <option value="m">phút</option><option value="h">giờ</option>
            </select>
          </label>
        </div>
        {status && <div className={`text-sm ${status.ok ? 'text-green-700' : 'text-red-600'}`}>{status.text}</div>}
        <p className="text-xs text-gray-500">Xong sẽ tự tải file <code>link_video,channel_name,time</code> về máy và xoá dữ liệu crawl. Để trống ô nào thì cột đó trong file để trống, tự điền sau (giờ VN) rồi nạp ở mục 2. Giờ video thứ k = giờ đầu + k × khoảng cách.</p>
      </div>

      <CrawlSchedulePanel />

      <details className="bg-white border rounded-lg p-4">
        <summary className="cursor-pointer text-sm font-medium text-gray-700">Cookie đăng nhập TikTok/Douyin (khi bị captcha / Douyin cần đăng nhập)</summary>
        <CookiePanel />
      </details>
    </div>
  );
}
