'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock, FileSpreadsheet, Loader2, RotateCcw, Trash2, ExternalLink } from 'lucide-react';
import { crawlerAPI, ScheduledVideo } from '@/lib/api';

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
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; errors?: string[] } | null>(null);
  const [list, setList] = useState<ScheduledVideo[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  /** Chọn file là nạp luôn: backend kiểm tra từng dòng, dòng hợp lệ được hẹn giờ, dòng lỗi báo lại bên dưới */
  const upload = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setMsg(null);
    try {
      const rows = readRows(await f.text());
      if (!rows.length) throw new Error('File không có dòng nào (cần cột link_video, channel_name, time)');
      const r = await crawlerAPI.schedule(rows);
      const errors = r.data.rows.filter(x => !x.ok).map(x => `Dòng ${x.index + 2}: ${x.error}`);
      setMsg({ ok: r.data.created > 0, text: r.message, errors });
      refreshNow();
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: number) => {
    try { await crawlerAPI.removeScheduled(id); refreshNow(); } catch (e: any) { setMsg({ ok: false, text: e.message }); }
  };
  const retry = async (id: number) => {
    try { await crawlerAPI.retryScheduled(id); refreshNow(); } catch (e: any) { setMsg({ ok: false, text: e.message }); }
  };

  return (
    <div className="bg-white border rounded-lg p-4 space-y-3">
      <h2 className="font-semibold text-gray-900">2. Hẹn giờ đăng YouTube: upload file CSV</h2>
      <div className="flex flex-wrap items-center gap-3">
        <label className={`inline-flex items-center gap-2 px-4 py-2 bg-red-600 text-white rounded cursor-pointer hover:bg-red-700 ${busy ? 'opacity-50 pointer-events-none' : ''}`}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />}Upload file CSV
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={e => { upload(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        <span className="text-xs text-gray-500">Cột <code>link_video, channel_name, time</code> (giờ VN, vd <code>2026-12-30 14:00</code>). Đến giờ tool tự tải video, ghép âm thanh ngẫu nhiên trong <code>downloads/sound</code>, upload và công khai ngay.</span>
      </div>
      {msg && (
        <div className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>
          {msg.text}
          {msg.errors && msg.errors.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-red-600">
              {msg.errors.slice(0, 8).map((e, i) => <li key={i}>{e}</li>)}
              {msg.errors.length > 8 && <li>… và {msg.errors.length - 8} dòng lỗi khác</li>}
            </ul>
          )}
        </div>
      )}

      {list.length > 0 && (
        <div className="border rounded max-h-[420px] overflow-auto">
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
                    <td className="px-3 py-1.5 max-w-[320px]">
                      <div className="truncate text-gray-800" title={v.title || ''}>{v.title}</div>
                      <a href={v.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline max-w-full truncate">
                        {v.link}<ExternalLink className="w-3 h-3 flex-shrink-0" />
                      </a>
                    </td>
                    <td className="px-3 py-1.5">
                      <span className={cls}>{running && <Loader2 className="inline w-3.5 h-3.5 mr-1 animate-spin" />}{label}</span>
                      {v.status === 'completed' && v.videoUrl && <a href={v.videoUrl} target="_blank" rel="noreferrer" className="ml-2 text-blue-600 hover:underline">xem</a>}
                      {v.status === 'failed' && v.error && <div className="text-xs text-red-600 max-w-[300px] truncate" title={v.error}>{v.error}</div>}
                    </td>
                    <td className="px-3 py-1.5 whitespace-nowrap text-right">
                      {v.status === 'failed' && <button onClick={() => retry(v.id)} title="Chạy lại" className="p-1 text-gray-400 hover:text-blue-600"><RotateCcw className="w-4 h-4" /></button>}
                      {!running && <button onClick={() => remove(v.id)} title="Xoá khỏi lịch" className="p-1 text-gray-400 hover:text-red-600"><Trash2 className="w-4 h-4" /></button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
