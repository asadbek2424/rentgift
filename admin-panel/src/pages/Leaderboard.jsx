import { useEffect, useState } from 'react';
import { Trophy, Plus, X, CheckCircle2, Wallet, CalendarClock, PowerOff } from 'lucide-react';
import { Card, CardHeader, PageHeader, Badge, Modal, Loading, ErrorBox, Empty, Toggle, fmt, som } from '../components/ui.jsx';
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

const PRESETS = [['50 / 30 / 20', ['50', '30', '20']], ["Faqat 1-o'rin", ['100']], ['60 / 40', ['60', '40']], ['40 / 25 / 15 / 10 / 10', ['40', '25', '15', '10', '10']]];
const toForm = (c) => ({ fund: String(c.fund), split: c.split.map(String), enabled: c.enabled !== false, min: String(c.min_points ?? 100000) });

// Prize pool + percent per place (+ on/off). `saved` is what the server has, `onSave(body)` stores the form.
function PrizeEditor({ saved, onSave, saveLabel = 'Saqlash', extra }) {
  const [c, setC] = useState(() => toForm(saved));
  useEffect(() => { setC(toForm(saved)); }, [JSON.stringify(saved)]);  // eslint-disable-line react-hooks/exhaustive-deps
  const fund = Number(c.fund) || 0;
  const split = c.split.map((p) => Number(p) || 0);
  const used = split.reduce((a, b) => a + b, 0);
  const amounts = split.map((p) => Math.floor((fund * p) / 100));
  const body = { fund, split: split.filter((p) => p > 0), enabled: c.enabled, min_points: Number(c.min) || 0 };
  const changed = JSON.stringify(body) !== JSON.stringify({ fund: saved.fund, split: saved.split, enabled: saved.enabled !== false, min_points: saved.min_points ?? 100000 });
  const setSplit = (i, v) => setC({ ...c, split: c.split.map((x, j) => (j === i ? v.replace(/\D/g, '').slice(0, 3) : x)) });
  return (
    <>
      <Toggle checked={c.enabled} onChange={(v) => setC({ ...c, enabled: v })} label={c.enabled ? 'Reyting yoqilgan' : "Reyting o'chirilgan"}
        hint={c.enabled ? "Mini App'da «Reyting» bo'limi ko'rinadi" : "Mini App'da «Reyting» bo'limi yashiriladi, g'olib aniqlanmaydi"} />
      <div className={c.enabled ? '' : 'pointer-events-none opacity-40'}>
        <label className="mt-3 block text-sm font-medium">Haftalik umumiy fond
          <div className="mt-1 flex items-center gap-2"><input className="input max-w-[200px] font-semibold" inputMode="numeric" value={c.fund}
            onChange={(e) => setC({ ...c, fund: e.target.value.replace(/\D/g, '').slice(0, 10) })} /><span className="text-sm text-slate-500">so'm</span></div>
        </label>
        <label className="mt-3 block text-sm font-medium">Sovrin olish uchun minimal ball
          <div className="mt-1 flex items-center gap-2"><input className="input max-w-[200px] font-semibold" inputMode="numeric" value={c.min}
            onChange={(e) => setC({ ...c, min: e.target.value.replace(/\D/g, '').slice(0, 10) })} /><span className="text-sm text-slate-500">ball (= so'm xarid)</span></div>
          <span className="mt-1 block text-xs font-normal text-slate-500">Haftada shundan kam xarid qilgan o'rin egasi sovrin olmaydi — pul sizda qoladi. 0 — chegara yo'q.
            {fund > 0 && Number(c.min) > 0 && Number(c.min) < fund ? <b className="text-amber-600"> Diqqat: chegara fonddan kichik — zarar ko'rishingiz mumkin.</b> : null}</span>
        </label>
        <div className="mt-3 flex flex-wrap gap-2">{PRESETS.map(([label, sp]) => (
          <button key={label} className={JSON.stringify(c.split) === JSON.stringify(sp) ? 'btn-dark' : 'btn-light'} onClick={() => setC({ ...c, split: sp })}>{label}</button>))}</div>
        <div className="mt-3 space-y-2">
          {c.split.map((p, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white/70 px-3 py-2">
              <span className="w-20 text-sm font-semibold">{MEDAL[i] || ''} {i + 1}-o'rin</span>
              <input className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-right text-sm font-semibold outline-none" inputMode="numeric" value={p} onChange={(e) => setSplit(i, e.target.value)} />
              <span className="text-sm text-slate-500">%</span>
              <span className="ml-auto text-sm">= <b>{som(amounts[i])}</b></span>
              <button className="rounded p-1 text-slate-400 hover:text-rose-500" onClick={() => setC({ ...c, split: c.split.filter((_, j) => j !== i) })}><X size={15} /></button>
            </div>
          ))}
          {c.split.length < 20 && <button className="btn-light" onClick={() => setC({ ...c, split: [...c.split, ''] })}><Plus size={15} /> O'rin qo'shish</button>}
        </div>
        <p className={`mt-3 text-sm ${used > 100 ? 'font-semibold text-rose-600' : 'text-slate-500'}`}>Taqsimlangan: <b>{used}%</b>{used > 100 ? ' — 100% dan oshmasin' : used < 100 ? ` (${100 - used}% sizda qoladi)` : ''} · jami <b>{som(amounts.reduce((a, b) => a + b, 0))}</b></p>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button className="btn-dark" disabled={!changed || (c.enabled && (used > 100 || !fund || !body.split.length))} onClick={() => onSave(body)}>{saveLabel}</button>
        {extra}
      </div>
    </>
  );
}

export default function Leaderboard() {
  const act = useAction();
  const { data, error, loading, reload } = useApi('/leaderboard', { refreshMs: 30000 });
  const [pay, setPay] = useState(null);       // { week, winner }
  const [planOpen, setPlanOpen] = useState(false);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} onRetry={reload} />;
  const cur = data.current;
  const plan = cur.next;
  const nextStart = new Date(new Date(cur.ends_at).getTime()).toISOString();
  const nextEnd = new Date(new Date(cur.ends_at).getTime() + 7 * 86400000).toISOString();
  const saveNow = (body) => act(() => api('/leaderboard/config', { method: 'POST', body }), '✅ Joriy hafta sozlamasi saqlandi').then((r) => r && reload());
  const savePlan = (body) => act(() => api('/leaderboard/next', { method: 'POST', body: { plan: body } }), '📅 Keyingi hafta rejalashtirildi').then((r) => { if (r) { setPlanOpen(false); reload(); } });
  const dropPlan = () => act(() => api('/leaderboard/next', { method: 'POST', body: { plan: null } }), "Reja bekor qilindi — keyingi hafta joriy sozlama bilan davom etadi").then((r) => r && reload());
  const describe = (c) => (c.enabled === false ? "o'chirilgan" : `${som(c.fund)} · ${c.split.map((p) => `${p}%`).join(' / ')} · min ${fmt(c.min_points ?? 0)} ball`);

  return (
    <>
      <PageHeader title="Haftalik reyting" subtitle="Mijozlar to'lagan har 1 so'm = 1 ball. Hafta dushanba 00:00 (Toshkent) da boshlanadi. Hafta tugaganda g'oliblar shu yerda paydo bo'ladi va botga xabar keladi — sovrinni «Balansga tushirish» tugmasi bilan to'laysiz." />

      <div className="mb-5 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card className="p-5">
          <div className="mb-3 flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-amber-300 to-amber-500 text-white"><Trophy size={22} /></span>
            <div><p className="font-semibold">Joriy hafta · {range(cur.week_start, cur.ends_at)}</p>
              <p className="text-sm text-slate-500">Tugashiga: {left(cur.ends_at)} · ishtirokchilar: {fmt(cur.items.length)}{cur.items.length >= 50 ? '+' : ''}</p></div>
          </div>
          <p className="mb-3 text-xs text-slate-500">Bu yerdagi o'zgarish darhol kuchga kiradi va shu haftaning sovrinlarini o'zgartiradi.</p>
          <PrizeEditor saved={cur.config} onSave={saveNow} />
        </Card>

        <Card className="p-5">
          <div className="mb-3 flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-sky-400 to-indigo-500 text-white"><CalendarClock size={22} /></span>
            <div><p className="font-semibold">Keyingi hafta · {range(nextStart, nextEnd)}</p>
              <p className="text-sm text-slate-500">Dushanba 00:00 da avtomatik kuchga kiradi</p></div>
          </div>
          {plan ? (
            <div className="mb-3 rounded-xl border border-sky-200 bg-sky-50/80 p-3 text-sm">
              <p>📅 Rejalashtirilgan: <b>{describe(plan)}</b></p>
              {plan.enabled !== false && <p className="mt-1 text-slate-600">{plan.prizes.map((p, i) => `${MEDAL[i] || `${i + 1}.`} ${som(p)}`).join('   ')}</p>}
            </div>
          ) : (
            <p className="mb-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-600">Reja yo'q — keyingi hafta ham joriy sozlama bilan davom etadi: <b>{describe(cur.config)}</b></p>
          )}
          {planOpen || plan ? (
            <PrizeEditor saved={plan || cur.config} onSave={savePlan} saveLabel={plan ? 'Rejani yangilash' : 'Rejalashtirish'}
              extra={<>
                {plan && <button className="btn-light text-rose-600" onClick={dropPlan}>Rejani bekor qilish</button>}
                {!plan && <button className="btn-light" onClick={() => setPlanOpen(false)}>Yopish</button>}
              </>} />
          ) : (
            <div className="flex flex-wrap gap-2">
              <button className="btn-dark" onClick={() => setPlanOpen(true)}><CalendarClock size={15} /> Keyingi haftani rejalashtirish</button>
              <button className="btn-light" onClick={() => savePlan({ ...cur.config, enabled: false })}><PowerOff size={15} /> Keyingi haftadan o'chirish</button>
            </div>
          )}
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
