'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock, FileSpreadsheet, Loader2, RotateCcw, Trash2, Upload, Volume2, ExternalLink } from 'lucide-react';
import { crawlerAPI, ScheduleCheckRow, ScheduledVideo, SoundFile } from '@/lib/api';

interface FileRow { link: string; channelName: string; time: string }

/** CSV (RFC 4180: có dấu "…", xuống dòng trong ô, BOM) → mảng dòng */
function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  const endRow = () => { row.push(cur); cur = ''; if (row.some(x => x.trim() !== '')) rows.push(row); row = []; };
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else quoted = false; }
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',' || c === ';' || c === '\t') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; endRow(); }
    else cur += c;
  }
  if (cur !== '' || row.length) endRow();
  return rows;
}

/** File có header link_video, channel_name (chấp nhận cả chanel_name), time; không có header thì lấy 3 cột đầu theo thứ tự đó */
function readRows(text: string): FileRow[] {
  const lines = parseCsv(text);
  if (!lines.length) return [];
  const head = lines[0].map(h => h.trim().toLowerCase());
  const find = (...names: string[]) => head.findIndex(h => names.includes(h));
  const iLink = find('link_video', 'link', 'url');
  const hasHeader = iLink >= 0;
  const iCh = hasHeader ? find('channel_name', 'chanel_name', 'channel') : 1;
  const iTime = hasHeader ? find('time', 'gio', 'giờ') : 2;
  const body = hasHeader ? lines.slice(1) : lines;
  return body
    .map(r => ({
      link: (r[hasHeader ? iLink : 0] || '').trim(),
      channelName: iCh >= 0 ? (r[iCh] || '').trim() : '',
      time: iTime >= 0 ? (r[iTime] || '').trim() : '',
    }))
    .filter(r => r.link);
}

const pad = (n: number) => String(n).padStart(2, '0');
/** ISO (UTC) → "dd/mm/yyyy HH:mm" giờ Việt Nam */
function fmtVn(iso: string | null | undefined) {
  if (!iso) return 'Chạy ngay';
  const d = new Date(new Date(iso).getTime() + 7 * 3600 * 1000);
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
/** Chuỗi giờ VN trần "2026-12-30T14:00:00" → "30/12/2026 14:00" */
function fmtNaive(s: string | null) {
  const m = s?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : 'Chạy ngay';
}

const STATUS: Record<ScheduledVideo['status'], [string, string]> = {
  pending: ['text-gray-600', 'Chờ tới giờ'],
  downloading: ['text-blue-700', 'Đang tải'],
  downloaded: ['text-blue-700', 'Đang chuẩn bị'],
  uploading: ['text-blue-700', 'Đang upload'],
  completed: ['text-green-700', 'Đã đăng'],
  failed: ['text-red-600', 'Lỗi'],
  skipped: ['text-gray-500', 'Bỏ qua'],
};

export default function CrawlSchedulePanel() {
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<FileRow[]>([]);
  const [checked, setChecked] = useState<ScheduleCheckRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [list, setList] = useState<ScheduledVideo[]>([]);
  const [sounds, setSounds] = useState<SoundFile[]>([]);
  const [uploadingSound, setUploadingSound] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadSounds = useCallback(() => { crawlerAPI.sounds().then(r => setSounds(r.data)).catch(() => {}); }, []);
  useEffect(loadSounds, [loadSounds]);

  const loadList = useCallback(async () => {
    try {
      const r = await crawlerAPI.scheduled();
      setList(r.data);
      const active = r.data.some(v => v.status === 'pending' || v.status === 'downloading' || v.status === 'downloaded' || v.status === 'uploading');
      timer.current = setTimeout(loadList, active ? 8000 : 30000);
    } catch {
      timer.current = setTimeout(loadList, 30000);
    }
  }, []);
  useEffect(() => {
    loadList();
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [loadList]);

  const refreshNow = () => { if (timer.current) clearTimeout(timer.current); loadList(); };

  const loadFile = async (f: File | undefined) => {
    if (!f) return;
    setMsg(null);
    setChecked(null);
    try {
      const parsed = readRows(await f.text());
      setFileName(f.name);
      setRows(parsed);
      if (!parsed.length) { setMsg({ ok: false, text: 'File không có dòng nào (cần cột link_video, channel_name, time)' }); return; }
      setBusy(true);
      setChecked((await crawlerAPI.schedulePreview(parsed)).data);
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const okCount = checked?.filter(r => r.ok).length ?? 0;
  const noSound = sounds.length === 0;

  const create = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await crawlerAPI.schedule(rows);
      setMsg({ ok: r.data.created > 0, text: r.message });
      if (r.data.created > 0) { setRows([]); setChecked(null); setFileName(''); }
      else setChecked(r.data.rows);
      refreshNow();
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const uploadSound = async (f: File | undefined) => {
    if (!f) return;
    setUploadingSound(true);
    try { await crawlerAPI.uploadSound(f); loadSounds(); }
    catch (e: any) { setMsg({ ok: false, text: e.message }); }
    finally { setUploadingSound(false); }
  };

  const remove = async (id: number) => {
    try { await crawlerAPI.removeScheduled(id); refreshNow(); } catch (e: any) { setMsg({ ok: false, text: e.message }); }
  };
  const retry = async (id: number) => {
    try { await crawlerAPI.retryScheduled(id); refreshNow(); } catch (e: any) { setMsg({ ok: false, text: e.message }); }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border rounded-lg p-4 space-y-3">
        <div className="flex items-center gap-2">
          <CalendarClock className="w-5 h-5 text-red-600" />
          <h2 className="font-semibold text-gray-900">Hẹn giờ đăng YouTube từ file CSV</h2>
        </div>
        <p className="text-xs text-gray-500">
          File có 3 cột <code>link_video, channel_name, time</code>. Nạp file chỉ tạo lịch. Đến giờ, tool tự tải video, ghép một âm thanh <b>ngẫu nhiên</b> ở cuối, upload lên kênh <code>channel_name</code> và công khai ngay.
          Giờ là <b>giờ Việt Nam</b> (<code>2026-12-30 14:00</code> hoặc <code>30/12/2026 14:00</code>); để trống hoặc đã qua = chạy ngay. Backend phải đang chạy đúng giờ đó, mỗi lần xử lý một video nên video cùng giờ sẽ nối đuôi nhau.
        </p>

        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Volume2 className="w-4 h-4 text-purple-600" />
          {noSound
            ? <span className="text-red-600">Chưa có file âm thanh nào — thêm ít nhất 1 file .wav trước khi nạp.</span>
            : <span className="text-gray-700">Âm thanh ngẫu nhiên từ {sounds.length} file: <span className="text-gray-500">{sounds.map(s => s.name).join(', ')}</span></span>}
          <label className={`inline-flex items-center gap-1 px-2.5 py-1 border rounded cursor-pointer hover:bg-gray-50 ${uploadingSound ? 'opacity-50 pointer-events-none' : ''}`}>
            {uploadingSound ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}Thêm .wav
            <input type="file" accept=".wav,audio/wav,audio/x-wav" className="hidden"
              onChange={e => { uploadSound(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <span className="text-xs text-gray-400">(hoặc bỏ file vào thư mục <code>sounds/</code>)</span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 px-3 py-1.5 border rounded cursor-pointer hover:bg-gray-50 text-sm">
            <FileSpreadsheet className="w-4 h-4" />Chọn file CSV
            <input type="file" accept=".csv,text/csv" className="hidden"
              onChange={e => { loadFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          {fileName && <span className="text-sm text-gray-600">{fileName} · {rows.length} dòng</span>}
          {busy && <Loader2 className="w-4 h-4 animate-spin text-blue-600" />}
        </div>

        {checked && (
          <>
            <div className="max-h-[320px] overflow-auto border rounded">
              <table className="min-w-full text-sm">
                <thead className="bg-gray-50 sticky top-0 text-left text-gray-500">
                  <tr><th className="px-3 py-2 w-8">#</th><th className="px-3 py-2">Link</th><th className="px-3 py-2">Kênh</th><th className="px-3 py-2 whitespace-nowrap">Giờ chạy (VN)</th><th className="px-3 py-2">Kiểm tra</th></tr>
                </thead>
                <tbody className="divide-y">
                  {checked.map(r => (
                    <tr key={r.index} className={r.ok ? '' : 'bg-red-50'}>
                      <td className="px-3 py-1.5 text-gray-400">{r.index + 1}</td>
                      <td className="px-3 py-1.5 max-w-[360px] truncate" title={r.link}>{r.link}</td>
                      <td className="px-3 py-1.5">{r.channelName}</td>
                      <td className="px-3 py-1.5 whitespace-nowrap">{r.ok || r.at ? fmtVn(r.at) : '—'}</td>
                      <td className={`px-3 py-1.5 ${r.ok ? 'text-green-700' : 'text-red-600'}`}>{r.ok ? 'Hợp lệ' : r.error}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center gap-3">
              <button onClick={create} disabled={busy || okCount === 0 || noSound}
                className="inline-flex items-center gap-2 px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed">
                <CalendarClock className="w-4 h-4" />Hẹn giờ {okCount} video
              </button>
              {checked.length - okCount > 0 && <span className="text-sm text-red-600">{checked.length - okCount} dòng lỗi sẽ bị bỏ qua</span>}
            </div>
          </>
        )}
        {msg && <div className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</div>}
      </div>

      <div className="bg-white border rounded-lg">
        <div className="flex items-center gap-2 px-4 py-3 border-b">
          <h2 className="font-semibold text-gray-900">Lịch đã hẹn</h2>
          <span className="text-sm text-gray-500">{list.length} video</span>
        </div>
        {list.length === 0 ? (
          <div className="px-4 py-6 text-sm text-gray-400">Chưa có video nào được hẹn giờ.</div>
        ) : (
          <div className="max-h-[420px] overflow-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50 sticky top-0 text-left text-gray-500">
                <tr><th className="px-3 py-2 whitespace-nowrap">Giờ chạy (VN)</th><th className="px-3 py-2">Kênh</th><th className="px-3 py-2">Video</th><th className="px-3 py-2">Trạng thái</th><th className="px-3 py-2 w-20" /></tr>
              </thead>
              <tbody className="divide-y">
                {list.map(v => {
                  const [cls, label] = STATUS[v.status];
                  const running = v.status === 'downloading' || v.status === 'uploading';
                  return (
                    <tr key={v.id}>
                      <td className="px-3 py-1.5 whitespace-nowrap">{fmtNaive(v.scheduledAt)}</td>
                      <td className="px-3 py-1.5">{v.channelName}</td>
                      <td className="px-3 py-1.5 max-w-[360px]">
                        <div className="truncate text-gray-800" title={v.title || ''}>{v.title}</div>
                        <a href={v.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline max-w-full truncate">
                          {v.link}<ExternalLink className="w-3 h-3 flex-shrink-0" />
                        </a>
                      </td>
                      <td className="px-3 py-1.5">
                        <span className={cls}>{running && <Loader2 className="inline w-3.5 h-3.5 mr-1 animate-spin" />}{label}</span>
                        {v.status === 'completed' && v.videoUrl && <a href={v.videoUrl} target="_blank" rel="noreferrer" className="ml-2 text-blue-600 hover:underline">xem</a>}
                        {v.status === 'failed' && v.error && <div className="text-xs text-red-600 max-w-[320px] truncate" title={v.error}>{v.error}</div>}
                      </td>
                      <td className="px-3 py-1.5 whitespace-nowrap text-right">
                        {v.status === 'failed' && (
                          <button onClick={() => retry(v.id)} title="Chạy lại" className="p-1 text-gray-400 hover:text-blue-600"><RotateCcw className="w-4 h-4" /></button>
                        )}
                        {!running && (
                          <button onClick={() => remove(v.id)} title="Xoá khỏi lịch" className="p-1 text-gray-400 hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
