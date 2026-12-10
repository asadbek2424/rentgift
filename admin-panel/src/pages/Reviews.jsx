import { useState } from 'react';
import { Eye, EyeOff, Trash2, Star, Reply } from 'lucide-react';
import { Card, PageHeader, Badge, Modal, Loading, ErrorBox, Empty, fmt } from '../components/ui.jsx';
import { useAction } from '../components/Layout.jsx';
import { api, useApi } from '../data/api.js';

const Stars = ({ n }) => (
  <span className="inline-flex gap-0.5">{[1, 2, 3, 4, 5].map((i) => (
    <Star key={i} size={15} className={i <= n ? 'fill-amber-400 text-amber-400' : 'text-slate-300'} />))}</span>
);
const STICKERS = ['🎉', '💎', '⭐', '👍', '❤️', '🎁', '🔥', '🙏', '😊'];   // one tap adds it to the reply
const when = (iso) => (iso ? new Date(iso).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : '');

export default function Reviews() {
  const act = useAction();
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useApi(`/reviews?page=${page}`);
  const [confirm, setConfirm] = useState(null);
  const [answer, setAnswer] = useState(null);     // { review, text }

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} onRetry={reload} />;
  const s = data.summary;

  const hide = (r, hidden) => act(() => api(`/reviews/${r.id}/hide`, { method: 'POST', body: { hidden } }),
    hidden ? "🙈 Yashirildi — Mini App'da ko'rinmaydi" : "👁 Yana ko'rsatilmoqda").then((x) => x && reload());

  return (
    <>
      <PageHeader title="Sharhlar" subtitle="Mijozlar faqat o'zlari olgan ijara yoki xarid uchun sharh qoldira oladi. Yashirilgan sharh o'rtacha bahoga ham kirmaydi." />
      <Card className="mb-5 flex items-center gap-4 p-5">
        <span className="grid h-16 w-16 place-items-center rounded-2xl bg-gradient-to-br from-amber-300 to-amber-500 text-2xl font-extrabold text-white">{s.count ? s.avg.toFixed(1) : '—'}</span>
        <div><Stars n={Math.round(s.avg)} /><p className="mt-1 text-sm text-slate-600"><b>{fmt(s.count)}</b> ta ko'rinadigan sharh</p></div>
      </Card>
      {data.items.length ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.items.map((r) => (
            <Card key={r.id} className={`p-5 ${r.hidden ? 'opacity-60' : ''}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0"><p className="truncate font-semibold">{r.name}</p>
                  <p className="text-xs text-slate-500">id {r.user_id} · {r.ref.replace('_', ' #')}</p></div>
                <Stars n={r.rating} />
              </div>
              {r.text ? <p className="mt-3 whitespace-pre-wrap break-words text-sm">{r.text}</p> : <p className="mt-3 text-sm italic text-slate-400">izohsiz</p>}
              <p className="mt-3 text-xs text-slate-500">{r.item} · {when(r.created_at)}</p>
              {r.reply && (
                <div className="mt-3 rounded-xl border-l-4 border-sky-400 bg-sky-50/80 px-3 py-2">
                  <p className="text-xs font-semibold text-sky-700">RentaGift javobi · {when(r.reply_at)}</p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm">{r.reply}</p>
                </div>
              )}
              <div className="mt-3 flex items-center justify-between border-t border-white/60 pt-2">
                {r.hidden ? <Badge>Yashirin</Badge> : <Badge tone="green">Ko'rinadi</Badge>}
                <div className="flex gap-1">
                  <button title={r.reply ? 'Javobni tahrirlash' : 'Javob berish'} onClick={() => setAnswer({ review: r, text: r.reply || '' })} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-sky-600 hover:bg-white/80"><Reply size={15} />{r.reply ? 'Tahrirlash' : 'Javob'}</button>
                  <button title={r.hidden ? "Ko'rsatish" : 'Yashirish'} onClick={() => hide(r, !r.hidden)} className="rounded-lg p-1.5 text-slate-500 hover:bg-white/80">{r.hidden ? <Eye size={16} /> : <EyeOff size={16} />}</button>
                  <button title="O'chirish" onClick={() => setConfirm(r)} className="rounded-lg p-1.5 text-slate-500 hover:bg-white/80 hover:text-rose-500"><Trash2 size={16} /></button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : <Card><Empty icon="⭐" text="Hali sharh yo'q" /></Card>}
      {(page > 1 || data.items.length === 50) && (
        <div className="mt-5 flex justify-center gap-2">
          <button className="btn-light" disabled={page === 1} onClick={() => setPage(page - 1)}>← Oldingi</button>
          <button className="btn-light" disabled={data.items.length < 50} onClick={() => setPage(page + 1)}>Keyingi →</button>
        </div>
      )}
      <Modal open={!!answer} onClose={() => setAnswer(null)} title="Sharhga javob"
        footer={<>
          {answer?.review?.reply && <button className="btn-light text-rose-600 mr-auto" onClick={() => act(() => api(`/reviews/${answer.review.id}/reply`, { method: 'POST', body: { text: '' } }), "Javob o'chirildi").then((x) => { if (x) { setAnswer(null); reload(); } })}>Javobni o'chirish</button>}
          <button className="btn-light" onClick={() => setAnswer(null)}>Bekor</button>
          <button className="btn-dark" disabled={!answer?.text?.trim()} onClick={() => act(() => api(`/reviews/${answer.review.id}/reply`, { method: 'POST', body: { text: answer.text } }), '✅ Javob saqlandi — Mini App\'da sharh ostida ko\'rinadi').then((x) => { if (x) { setAnswer(null); reload(); } })}>Saqlash</button>
        </>}>
        {answer && (
          <div className="space-y-3">
            <div className="rounded-xl bg-slate-50 p-3 text-sm"><div className="flex items-center justify-between gap-2"><b>{answer.review.name}</b><Stars n={answer.review.rating} /></div>
              {answer.review.text ? <p className="mt-1 whitespace-pre-wrap break-words">{answer.review.text}</p> : <p className="mt-1 italic text-slate-400">izohsiz</p>}</div>
            <textarea className="input min-h-[110px]" maxLength={600} autoFocus placeholder="Masalan: Rahmat! Muammoni hal qildik, keyingi safar tezroq ulanadi."
              value={answer.text} onChange={(e) => setAnswer({ ...answer, text: e.target.value })} />
            <div className="flex flex-wrap gap-2">
              {STICKERS.map((s) => (
                <button key={s} type="button" title="Qo'shish" className="grid h-11 w-11 place-items-center rounded-xl border border-slate-200 bg-white text-2xl transition hover:scale-110 hover:bg-amber-50 active:scale-95"
                  onClick={() => setAnswer((a) => ({ ...a, text: `${a.text.replace(/\s+$/, '')}${a.text.trim() ? ' ' : ''}${s}`.slice(0, 600) }))}>{s}</button>
              ))}
            </div>
            <p className="text-xs text-slate-500">Javob hamma uchun sharh ostida «RentaGift javobi» bo'lib ko'rinadi. Birinchi javobda mijozga bot orqali xabar boradi.</p>
          </div>
        )}
      </Modal>
      <Modal open={!!confirm} onClose={() => setConfirm(null)} title="Sharhni o'chirish"
        footer={<><button className="btn-light" onClick={() => setConfirm(null)}>Yo'q</button><button className="btn-red" onClick={() => act(() => api(`/reviews/${confirm.id}`, { method: 'DELETE' }), "Sharh o'chirildi").then((x) => { if (x) { setConfirm(null); reload(); } })}>Ha, o'chirish</button></>}>
        <p className="text-sm"><b>{confirm?.name}</b> ning sharhi butunlay o'chirilsinmi? Shundan keyin mijoz shu xarid uchun yangi sharh yozishi mumkin.</p>
      </Modal>
    </>
  );
}
