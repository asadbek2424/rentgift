import { useEffect, useState } from 'react';
import { Trophy, Plus, X, CheckCircle2, Wallet } from 'lucide-react';
import { Card, CardHeader, PageHeader, Badge, Modal, Loading, ErrorBox, Empty, fmt, som } from '../components/ui.jsx';
import { useAction } from '../components/Layout.jsx';
import { api, useApi } from '../data/api.js';

const MEDAL = ['🥇', '🥈', '🥉'];
const day = (iso) => new Date(iso).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', timeZone: 'Asia/Tashkent' });
// the week ends Monday 00:00 — show the Sunday it ends on
const range = (start, end) => `${day(start)} — ${day(new Date(new Date(end).getTime() - 1000).toISOString())}`;

function left(iso) {
  let s = Math.max(0, Math.floor((new Date(iso) - Date.now()) / 1000));
  const d = Math.floor(s / 86400); s %= 86400;
  const h = Math.floor(s / 3600); s %= 3600;
  return `${d} kun ${h} soat ${Math.floor(s / 60)} daqiqa`;
}

export default function Leaderboard() {
  const act = useAction();
  const { data, error, loading, reload } = useApi('/leaderboard', { refreshMs: 30000 });
  const [cfg, setCfg] = useState(null);       // { fund: '50000', split: ['50','30','20'] } while editing
  const [pay, setPay] = useState(null);       // { week, winner }

  useEffect(() => { if (data && cfg === null) setCfg({ fund: String(data.current.config.fund), split: data.current.config.split.map(String) }); }, [data, cfg]);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} onRetry={reload} />;
  const cur = data.current;
  const c = cfg || { fund: '0', split: [] };
  const fund = Number(c.fund) || 0;
  const split = c.split.map((p) => Number(p) || 0);
  const used = split.reduce((a, b) => a + b, 0);
  const amounts = split.map((p) => Math.floor((fund * p) / 100));
  const changed = fund !== cur.config.fund || JSON.stringify(split.filter((p) => p > 0)) !== JSON.stringify(cur.config.split);
  const setSplit = (i, v) => setCfg({ ...c, split: c.split.map((x, j) => (j === i ? v.replace(/\D/g, '').slice(0, 3) : x)) });
  const PRESETS = [['50 / 30 / 20', ['50', '30', '20']], ['Faqat 1-o\'rin', ['100']], ['60 / 40', ['60', '40']], ['40 / 25 / 15 / 10 / 10', ['40', '25', '15', '10', '10']]];
  const save = () => act(() => api('/leaderboard/config', { method: 'POST', body: { fund, split: split.filter((p) => p > 0) } }), '✅ Sovrinlar saqlandi')
    .then((r) => { if (r) { setCfg({ fund: String(r.fund), split: r.split.map(String) }); reload(); } });

  return (
    <>
      <PageHeader title="Haftalik reyting" subtitle="Mijozlar to'lagan har 1 so'm = 1 ball. Hafta dushanba 00:00 (Toshkent) da boshlanadi. Hafta tugaganda g'oliblar shu yerda paydo bo'ladi va botga xabar keladi — sovrinni «Balansga tushirish» tugmasi bilan to'laysiz." />

      <div className="mb-5 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-1">
          <div className="flex items-center gap-3">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-amber-300 to-amber-500 text-white"><Trophy size={24} /></span>
            <div><p className="text-sm text-slate-500">Joriy hafta · {range(cur.week_start, cur.ends_at)}</p>
              <p className="font-semibold">Tugashiga: {left(cur.ends_at)}</p></div>
          </div>
          <p className="mt-3 text-sm text-slate-600">Ishtirokchilar: <b>{fmt(cur.items.length)}</b>{cur.items.length >= 50 ? '+' : ''}</p>
        </Card>
        <Card className="p-5 lg:col-span-2">
          <p className="font-semibold">Sovrin jamg'armasi va taqsimot</p>
          <p className="mb-3 text-xs text-slate-500">Umumiy summani kiriting va har bir o'ringa necha foiz berilishini belgilang — so'mdagi miqdor o'zi hisoblanadi. Masalan 50 000 → 50% / 30% / 20% = 25 000 / 15 000 / 10 000.</p>
          <label className="text-sm font-medium">Haftalik umumiy fond
            <div className="mt-1 flex items-center gap-2"><input className="input max-w-[200px] font-semibold" inputMode="numeric" value={c.fund}
              onChange={(e) => setCfg({ ...c, fund: e.target.value.replace(/\D/g, '').slice(0, 10) })} /><span className="text-sm text-slate-500">so'm</span></div>
          </label>
          <div className="mt-3 flex flex-wrap gap-2">{PRESETS.map(([label, sp]) => (
            <button key={label} className={JSON.stringify(c.split) === JSON.stringify(sp) ? 'btn-dark' : 'btn-light'} onClick={() => setCfg({ ...c, split: sp })}>{label}</button>))}</div>
          <div className="mt-3 space-y-2">
            {c.split.map((p, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white/70 px-3 py-2">
                <span className="w-16 text-sm font-semibold">{MEDAL[i] || ''} {i + 1}-o'rin</span>
                <input className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-right text-sm font-semibold outline-none" inputMode="numeric" value={p} onChange={(e) => setSplit(i, e.target.value)} />
                <span className="text-sm text-slate-500">%</span>
                <span className="ml-auto text-sm">= <b>{som(amounts[i])}</b></span>
                <button className="rounded p-1 text-slate-400 hover:text-rose-500" onClick={() => setCfg({ ...c, split: c.split.filter((_, j) => j !== i) })}><X size={15} /></button>
              </div>
            ))}
            {c.split.length < 20 && <button className="btn-light" onClick={() => setCfg({ ...c, split: [...c.split, ''] })}><Plus size={15} /> O'rin qo'shish</button>}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button className="btn-dark" disabled={!changed || used > 100 || !fund} onClick={save}>Saqlash</button>
            <span className={`text-sm ${used > 100 ? 'font-semibold text-rose-600' : 'text-slate-500'}`}>Taqsimlangan: <b>{used}%</b>{used > 100 ? ' — 100% dan oshmasin' : used < 100 ? ` (${100 - used}% sizda qoladi)` : ''} · jami <b>{som(amounts.reduce((a, b) => a + b, 0))}</b></span>
          </div>
        </Card>
      </div>

      <Card className="mb-5">
        <CardHeader title="Joriy hafta — jonli reyting" subtitle="Har 30 soniyada yangilanadi" />
        {cur.items.length ? (
          <div className="overflow-x-auto px-5 pb-4">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500"><th className="py-2">#</th><th>Mijoz</th><th className="text-right">Ball</th><th className="text-right">Sovrin</th></tr></thead>
              <tbody>{cur.items.map((r) => (
                <tr key={r.user_id} className="border-t border-white/60">
                  <td className="py-2 font-semibold">{MEDAL[r.rank - 1] || r.rank}</td>
                  <td><b>{r.name || '—'}</b>{r.username ? <span className="text-slate-500"> @{r.username}</span> : null}<span className="text-xs text-slate-400"> · id {r.user_id}</span></td>
                  <td className="text-right font-semibold">{fmt(r.points)}</td>
                  <td className="text-right">{r.prize ? som(r.prize) : '—'}</td>
                </tr>))}</tbody>
            </table>
          </div>
        ) : <Empty icon="🏁" text="Bu hafta hali hech kim to'lov qilmagan" />}
      </Card>

      <Card>
        <CardHeader title="Tugagan haftalar va g'oliblar" subtitle="Sovrinni to'lash tugmasi pulni g'olibning balansiga tushiradi va unga bot orqali xabar yuboradi" />
        {data.weeks.filter((w) => w.winners.length).length ? (
          <div className="space-y-4 px-5 pb-5">
            {data.weeks.filter((w) => w.winners.length).map((w) => (
              <div key={w.id} className="rounded-2xl border border-slate-200 bg-white/60 p-4">
                <p className="mb-2 font-semibold">{range(w.week_start, w.ends_at)}</p>
                <div className="space-y-2">{w.winners.map((x) => (
                  <div key={x.rank} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2">
                    <div className="min-w-0 text-sm"><span className="mr-1">{MEDAL[x.rank - 1] || `${x.rank}.`}</span>
                      <b>{x.full_name || x.name}</b>{x.username ? <span className="text-slate-500"> @{x.username}</span> : null}
                      <span className="text-xs text-slate-400"> · id {x.user_id} · {fmt(x.points)} ball</span></div>
                    <div className="flex items-center gap-2">
                      <b className="text-sm">{som(x.prize)}</b>
                      {x.paid_at ? <Badge tone="green"><CheckCircle2 size={13} className="mr-1 inline" />To'langan</Badge>
                        : <button className="btn-dark" onClick={() => setPay({ week: w, winner: x })}><Wallet size={15} /> Balansga tushirish</button>}
                    </div>
                  </div>))}</div>
              </div>))}
          </div>
        ) : <Empty icon="🏆" text="Hali tugagan hafta yo'q — birinchi g'oliblar dushanba kuni chiqadi" />}
      </Card>

      <Modal open={!!pay} onClose={() => setPay(null)} title="Sovrinni to'lash"
        footer={<><button className="btn-light" onClick={() => setPay(null)}>Bekor</button>
          <button className="btn-dark" onClick={() => act(() => api(`/leaderboard/${pay.week.id}/pay`, { method: 'POST', body: { rank: pay.winner.rank } }), "✅ Sovrin balansga tushdi").then((r) => { if (r) { setPay(null); reload(); } })}>Ha, to'lash</button></>}>
        {pay && <p className="text-sm"><b>{pay.winner.full_name || pay.winner.name}</b> (id {pay.winner.user_id}) balansiga <b>{som(pay.winner.prize)}</b> tushirilsinmi? Bu {pay.winner.rank}-o'rin sovrini, faqat bir marta to'lanadi.</p>}
      </Modal>
    </>
  );
}
