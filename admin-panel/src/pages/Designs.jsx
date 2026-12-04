import { useState } from 'react';
import { Palette, CalendarClock, CheckCircle2, Eye, Sparkles } from 'lucide-react';
import { Card, PageHeader, Badge, Loading, ErrorBox } from '../components/ui.jsx';
import { useAction } from '../components/Layout.jsx';
import { api, useApi, getApiBase } from '../data/api.js';

// Mini App design: automatic by date (Dec–Feb winter, Mar–May spring) or one design applied by hand.
export default function Designs() {
  const act = useAction();
  const { data, error, loading, reload } = useApi('/designs');
  const [busy, setBusy] = useState('');

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} onRetry={reload} />;

  const base = getApiBase();
  const name = (id) => data.designs.find((d) => d.id === id)?.name || id;
  const apply = async (mode, msg) => {
    setBusy(mode);
    const r = await act(() => api('/designs', { method: 'POST', body: { mode } }), msg);
    setBusy('');
    if (r) reload();
  };

  return (
    <>
      <PageHeader title="Dizaynlar" subtitle="Mini App ko'rinishi: sana bo'yicha avtomatik yoki o'zingiz tanlagan dizayn" />

      <Card className={`mb-5 flex flex-col gap-4 p-5 sm:flex-row sm:items-center ${data.mode === 'auto' ? 'ring-2 ring-emerald-400/70' : ''}`}>
        <div className="flex min-w-0 flex-1 items-start gap-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-emerald-400 to-sky-500 text-white"><CalendarClock size={22} /></span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-semibold">
            Avtomatik (sana bo'yicha)
            {data.mode === 'auto' && <Badge tone="green"><CheckCircle2 size={12} /> Yoqilgan</Badge>}
          </p>
          <p className="text-sm text-slate-600">
            1-dekabrda qishki, 1-martda bahorgi, 1-iyunda yozgi, 1-sentabrda oddiy dizaynga o'zi o'tadi (Toshkent vaqti). Hozir sana bo'yicha: <b>{name(data.by_date)}</b>.
          </p>
        </div>
        </div>
        {data.mode !== 'auto' && (
          <button className="btn-green shrink-0 self-start sm:self-auto" disabled={!!busy} onClick={() => apply('auto', '✅ Avtomatik rejim yoqildi')}>
            <Sparkles size={16} /> Avtomatikka qaytarish
          </button>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data.designs.map((d) => {
          const isActive = data.active === d.id;
          const manual = data.mode === d.id;
          return (
            <Card key={d.id} className={`overflow-hidden ${isActive ? 'ring-2 ring-emerald-400/70' : ''}`}>
              <div className="flex h-40 items-center justify-center" style={{ background: `radial-gradient(circle at 50% 30%, ${d.colors[1]}55, ${d.colors[0]} 70%)` }}>
                <img src={`${base}${d.preview}`} alt="" className="h-28 w-28 rounded-3xl object-contain drop-shadow-xl" />
              </div>
              <div className="p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold">{d.name}</p>
                  {isActive && <Badge tone="green"><CheckCircle2 size={12} /> Hozir faol</Badge>}
                  {manual && <Badge tone="violet">Qo'lda tanlangan</Badge>}
                </div>
                <p className="mt-1 text-sm text-slate-600">Avtomatik: {d.period}</p>
                <div className="mt-3 flex gap-1.5">
                  {d.colors.map((c) => <span key={c} className="h-5 w-5 rounded-full ring-1 ring-black/10" style={{ background: c }} />)}
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button className="btn-dark" disabled={manual || !!busy}
                    onClick={() => apply(d.id, `✅ ${d.name} tatbiq etildi`)}>
                    <Palette size={16} /> {manual ? 'Tatbiq etilgan' : 'Tatbiq etish'}
                  </button>
                  <a className="btn-light" href={`${base}/?season=${d.id}`} target="_blank" rel="noreferrer"><Eye size={16} /> Ko'rish</a>
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      <p className="mt-5 text-sm text-white/85">
        Qo'lda tanlangan dizayn «Avtomatikka qaytarish» bosilmaguncha saqlanadi. O'zgarish mijozlarda Mini App qayta ochilganda ko'rinadi.
      </p>
    </>
  );
}
