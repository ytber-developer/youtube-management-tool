'use client';

import { useEffect, useMemo, useState } from 'react';
import { FileSpreadsheet, Youtube, Loader2, Volume2, CalendarClock } from 'lucide-react';
import { accountsAPI, crawlerAPI, Account, DownloadJob, SoundFile } from '@/lib/api';

const ACCOUNT_KEY = 'crawl-videos:publishAccount';

interface CsvRow { url: string; id: string; type: string; desc: string; createTime: number | null }

/** CSV (RFC 4180: có dấu "…", xuống dòng trong ô, BOM) → mảng dòng */
function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  const endRow = () => { row.push(cur); cur = ''; if (row.some(x => x !== '')) rows.push(row); row = []; };
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else quoted = false; }
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; endRow(); }
    else cur += c;
  }
  if (cur !== '' || row.length) endRow();
  return rows;
}

const idFromUrl = (u: string) => (u.match(/\/(?:video|photo|note)\/(\d{8,})/) || [])[1] || '';

/** File CSV xuất từ trang này (cột url,id,type,desc,createdAt,…) hoặc file .txt mỗi dòng 1 link */
function readList(name: string, text: string): CsvRow[] {
  const lines = /\.txt$/i.test(name)
    ? text.split(/\r?\n/).map(s => [s.trim()]).filter(r => r[0])
    : parseCsv(text);
  if (!lines.length) return [];
  const head = lines[0].map(h => h.trim().toLowerCase());
  const col = (n: string) => head.indexOf(n);
  const hasHeader = col('url') >= 0;
  const body = hasHeader ? lines.slice(1) : lines;
  const out: CsvRow[] = [];
  for (const r of body) {
    const url = (hasHeader ? r[col('url')] : r.find(x => /^https?:\/\//.test((x || '').trim())) || '').trim();
    if (!/^https?:\/\//.test(url)) continue;
    const created = hasHeader && col('createdat') >= 0 ? Date.parse(r[col('createdat')] || '') : NaN;
    out.push({
      url,
      id: (hasHeader && col('id') >= 0 && r[col('id')]) || idFromUrl(url),
      type: (hasHeader && col('type') >= 0 && r[col('type')]) || (/\/(photo|note)\//.test(url) ? 'photo' : 'video'),
      desc: hasHeader && col('desc') >= 0 ? r[col('desc')] || '' : '',
      createTime: Number.isNaN(created) ? null : Math.floor(created / 1000),
    });
  }
  return out;
}

const fmtWhen = (d: Date) => d.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });

export default function CrawlPublishPanel({ sounds, sound, onSound, onStarted }: {
  sounds: SoundFile[];
  sound: string;
  onSound: (name: string) => void;
  onStarted: (job: DownloadJob) => void;
}) {
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<CsvRow[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState('');
  const [start, setStart] = useState(''); // datetime-local, trống = đăng ngay
  const [every, setEvery] = useState(2);
  const [unit, setUnit] = useState<'m' | 'h'>('h');
  const [extra, setExtra] = useState('');
  const [includeSource, setIncludeSource] = useState(false);
  const [oldestFirst, setOldestFirst] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    accountsAPI.getAccounts({ page: 1, limit: 5000 }).then(r => setAccounts(r.data || [])).catch(() => {});
    try { setAccountId(localStorage.getItem(ACCOUNT_KEY) || ''); } catch { /* ignore */ }
  }, []);

  const loadFile = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      const list = readList(f.name, await f.text());
      if (!list.length) throw new Error('Không thấy link TikTok/Douyin nào trong file (cần cột "url" hoặc mỗi dòng 1 link)');
      setFileName(f.name);
      setRows(list);
      setPicked(new Set(list.map((r, i) => (r.type === 'photo' ? -1 : i)).filter(i => i >= 0)));
    } catch (e: any) {
      setError(e.message);
    }
  };

  const chooseAccount = (v: string) => {
    setAccountId(v);
    try { localStorage.setItem(ACCOUNT_KEY, v); } catch { /* ignore */ }
  };

  const toggle = (i: number) => setPicked(p => { const n = new Set(p); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  const videoIdx = useMemo(() => rows.map((r, i) => (r.type === 'photo' ? -1 : i)).filter(i => i >= 0), [rows]);
  const intervalMin = Math.max(0, Math.round(every * (unit === 'h' ? 60 : 1)));
  const count = picked.size;

  // Xem trước lịch: video thứ k công khai lúc start + k × khoảng cách (còn < 15 phút thì công khai ngay)
  const preview = useMemo(() => {
    if (!start || !count) return null;
    const t0 = new Date(start).getTime();
    if (Number.isNaN(t0)) return null;
    const last = t0 + (count - 1) * intervalMin * 60000;
    return { first: new Date(t0), last: new Date(last), now: t0 - Date.now() <= 15 * 60000 };
  }, [start, count, intervalMin]);

  const submit = async () => {
    setError(null);
    if (!accountId) { setError('Chọn email (kênh) để đăng'); return; }
    if (!count) { setError('Chọn ít nhất 1 video'); return; }
    if (start && count > 1 && !intervalMin) { setError('Đặt khoảng cách giữa các lần đăng'); return; }
    setBusy(true);
    try {
      const items = rows.filter((_, i) => picked.has(i)).map(r => ({ url: r.url, id: r.id, type: r.type, desc: r.desc, createTime: r.createTime }));
      const res = await crawlerAPI.publish({
        items, accountId: Number(accountId), outro: sound || null,
        scheduleStart: start ? new Date(start).toISOString() : null,
        intervalMinutes: intervalMin, descriptionExtra: extra, includeSource, oldestFirst,
      });
      onStarted(res.data);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border rounded-lg p-4 space-y-4">
      <div className="flex items-center gap-2">
        <Youtube className="w-5 h-5 text-red-600" />
        <h2 className="font-semibold text-gray-900">Đăng lên YouTube từ file CSV</h2>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-2 px-3 py-1.5 text-sm border rounded cursor-pointer hover:bg-gray-50">
          <FileSpreadsheet className="w-4 h-4" />Chọn file CSV / TXT
          <input type="file" accept=".csv,.txt,text/csv,text/plain" className="hidden"
            onChange={e => { loadFile(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        <span className="text-sm text-gray-500">
          {fileName ? `${fileName} — ${rows.length} link (${videoIdx.length} video)` : 'File CSV xuất từ nút CSV ở bảng danh sách phía trên, hoặc file .txt mỗi dòng 1 link.'}
        </span>
      </div>

      {rows.length > 0 && (
        <div className="border rounded max-h-64 overflow-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 sticky top-0">
              <tr className="text-left text-gray-500">
                <th className="px-3 py-1.5 w-8">
                  <input type="checkbox" checked={videoIdx.length > 0 && count === videoIdx.length}
                    onChange={e => setPicked(new Set(e.target.checked ? videoIdx : []))} title="Chọn / bỏ chọn tất cả" />
                </th>
                <th className="px-3 py-1.5 w-10">#</th>
                <th className="px-3 py-1.5">Mô tả (sẽ thành tiêu đề + tags)</th>
                <th className="px-3 py-1.5">Link</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r, i) => (
                <tr key={i} className={picked.has(i) ? 'bg-green-50' : ''}>
                  <td className="px-3 py-1.5"><input type="checkbox" disabled={r.type === 'photo'} checked={picked.has(i)} onChange={() => toggle(i)}
                    title={r.type === 'photo' ? 'Bài ảnh, không đăng được' : undefined} /></td>
                  <td className="px-3 py-1.5 text-gray-400">{i + 1}</td>
                  <td className="px-3 py-1.5 max-w-md truncate" title={r.desc}>
                    {r.type === 'photo' && <span className="mr-1 text-xs text-purple-600 font-medium">[Ảnh]</span>}
                    {r.desc || <span className="text-gray-400">(không có mô tả → tiêu đề &quot;Video &lt;id&gt;&quot;)</span>}
                  </td>
                  <td className="px-3 py-1.5 text-xs text-blue-600 truncate max-w-xs">{r.url}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1">
          <label className="block text-sm font-medium text-gray-700">Đăng lên email (kênh)</label>
          <select value={accountId} onChange={e => chooseAccount(e.target.value)} className="w-full border rounded px-2 py-1.5 text-sm">
            <option value="">— Chọn email —</option>
            {accounts.map(a => (
              <option key={a.id} value={a.id}>{a.email}{a.channelName ? ` — ${a.channelName}` : ' — (chưa có kênh)'}</option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="flex items-center gap-1 text-sm font-medium text-gray-700"><Volume2 className="w-4 h-4 text-purple-600" />Âm thanh ghép vào cuối video</label>
          <select value={sound} onChange={e => onSound(e.target.value)} className="w-full border rounded px-2 py-1.5 text-sm">
            <option value="">Không ghép</option>
            {sounds.map(s => <option key={s.name} value={s.name}>{s.name}{s.duration ? ` (${s.duration.toFixed(1)}s)` : ''}</option>)}
          </select>
        </div>

        <div className="space-y-1">
          <label className="flex items-center gap-1 text-sm font-medium text-gray-700"><CalendarClock className="w-4 h-4 text-blue-600" />Giờ đăng video đầu tiên</label>
          <div className="flex items-center gap-2">
            <input type="datetime-local" value={start} onChange={e => setStart(e.target.value)} className="border rounded px-2 py-1.5 text-sm" />
            {start && <button onClick={() => setStart('')} className="text-xs text-gray-500 hover:text-gray-800 underline">Đăng ngay</button>}
          </div>
          <p className="text-xs text-gray-500">Để trống = công khai ngay sau khi upload. Giờ theo múi giờ của máy bạn.</p>
        </div>

        <div className="space-y-1">
          <label className="block text-sm font-medium text-gray-700">Mỗi video cách nhau</label>
          <div className="flex items-center gap-2">
            <input type="number" min={0} value={every} onChange={e => setEvery(Number(e.target.value) || 0)} disabled={!start}
              className="w-20 border rounded px-2 py-1.5 text-sm disabled:bg-gray-50" />
            <select value={unit} onChange={e => setUnit(e.target.value as 'm' | 'h')} disabled={!start} className="border rounded px-2 py-1.5 text-sm disabled:bg-gray-50">
              <option value="m">phút</option>
              <option value="h">giờ</option>
            </select>
          </div>
        </div>
      </div>

      {preview && (
        <div className="text-sm text-blue-800 bg-blue-50 rounded px-3 py-2">
          {count} video: {preview.now ? 'video đầu công khai ngay' : `video đầu ${fmtWhen(preview.first)}`}
          {count > 1 && <> · video cuối {fmtWhen(preview.last)}</>}
        </div>
      )}

      <details className="text-sm">
        <summary className="cursor-pointer text-gray-600">Tuỳ chọn thêm</summary>
        <div className="mt-2 space-y-2">
          <textarea value={extra} onChange={e => setExtra(e.target.value)} rows={2} placeholder="Nội dung thêm vào cuối mô tả mỗi video (tuỳ chọn)"
            className="w-full border rounded px-3 py-2 text-sm" />
          <label className="flex items-center gap-2 text-gray-700">
            <input type="checkbox" checked={includeSource} onChange={e => setIncludeSource(e.target.checked)} />Ghi link TikTok/Douyin gốc vào mô tả
          </label>
          <label className="flex items-center gap-2 text-gray-700">
            <input type="checkbox" checked={oldestFirst} onChange={e => setOldestFirst(e.target.checked)} />Đăng từ video cũ nhất đến mới nhất (đảo ngược thứ tự trong file)
          </label>
        </div>
      </details>

      <div className="flex flex-wrap items-center gap-3">
        <button onClick={submit} disabled={busy || !count}
          className="inline-flex items-center gap-2 px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Youtube className="w-4 h-4" />}
          Tải, ghép âm thanh và xếp lịch đăng ({count} video)
        </button>
        <span className="text-xs text-gray-500">Tiêu đề lấy từ mô tả (bỏ hashtag, tối đa 100 ký tự), hashtag thành tags. Video đã xếp hàng/đăng lên kênh này rồi sẽ tự bỏ qua.</span>
      </div>
      {error && <div className="text-sm text-red-600">{error}</div>}
    </div>
  );
}
