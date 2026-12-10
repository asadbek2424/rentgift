import { api, ApiError } from './api.js';
import { art, flat, glow, icons, nav, placeholder } from './icons.js';
import { clock, dateTime, duration, lang, loadLang, locale, money, t } from './i18n.js';

const tg = window.Telegram?.WebApp;
const $ = (sel, root = document) => root.querySelector(sel);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const haptic = (type = 'light') => { try { tg?.HapticFeedback?.impactOccurred(type); } catch { /* not in Telegram */ } };
const FINAL = new Set(['expired', 'cancelled', 'refunded', 'failed', 'extended']);

const state = {
  me: null, tab: 'catalog', segment: 'all', sort: 'recently_touch', category: 'gift', q: '', starsSeg: 'stars',
  filters: { collections: [], model: '', backdrop: '', symbol: '', price_min: '', price_max: '', num_min: '', num_max: '' },
  gifts: [], cursor: null, giftsLoaded: false, giftsError: false, collections: null,
  view: null, orders: null, timers: [], poll: null, invSeg: 'gifts', invQ: '',
  cart: loadCart(), cartSel: new Set(),
};

// ------------------------------------------------------------------ cart (kept on this device)
function loadCart() {
  try { const v = JSON.parse(localStorage.getItem('gr_cart') || '[]'); return Array.isArray(v) ? v.slice(0, 100) : []; } catch { return []; }
}
function saveCart() { try { localStorage.setItem('gr_cart', JSON.stringify(state.cart)); } catch { /* private mode */ } }
const inCart = address => state.cart.some(g => g.address === address);
function toggleCart(g) {
  haptic();
  if (inCart(g.address)) { state.cart = state.cart.filter(x => x.address !== g.address); state.cartSel.delete(g.address); toast(t('ui.cart_removed')); }
  else { state.cart.unshift(g); toast(t('ui.cart_added')); }
  saveCart();
  document.querySelectorAll(`[data-cart="${CSS.escape(g.address)}"]`).forEach(b => b.classList.toggle('on', inCart(g.address)));
  renderTabbar();
}

// ------------------------------------------------------------------ utilities
export function toast(text, error = false) {
  const el = $('#toast');
  el.textContent = text;
  el.className = 'toast show' + (error ? ' error' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.className = 'toast' + (error ? ' error' : ''); }, Math.min(8000, Math.max(2600, text.length * 55)));
  if (error) { try { tg?.HapticFeedback?.notificationOccurred('error'); } catch { /* noop */ } }
}

export const errText = e => t(`error.${e instanceof ApiError ? e.code : 'generic'}`);

export function giftImage(url, name) {
  const urls = (Array.isArray(url) ? url : [url]).filter(Boolean);
  if (!urls.length) return placeholder(name);
  return `<img src="${esc(urls[0])}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-ph="${esc(name)}" data-alts="${esc(urls.slice(1).join('|'))}">`;
}

// Try the next candidate URL, then fall back to a generated placeholder.
document.addEventListener('error', ev => {
  const img = ev.target;
  if (img.tagName !== 'IMG' || img.dataset.ph === undefined) return;
  const alts = (img.dataset.alts || '').split('|').filter(Boolean);
  if (alts.length) { img.dataset.alts = alts.slice(1).join('|'); img.src = alts[0]; return; }
  img.outerHTML = placeholder(img.dataset.ph);
}, true);

async function copy(text) {
  try { await navigator.clipboard.writeText(text); } catch {
    const area = document.createElement('textarea'); area.value = text; document.body.append(area); area.select();
    document.execCommand('copy'); area.remove();
  }
  haptic(); toast(t('common.copied'));
}

function openLink(url) { if (tg?.openLink) tg.openLink(url); else window.open(url, '_blank', 'noopener'); }
function openTg(username) { const url = `https://t.me/${username}`; if (tg?.openTelegramLink) tg.openTelegramLink(url); else openLink(url); }

function statusBadge(status) {
  const color = { active: 'green', awaiting_link: 'blue', connecting: 'blue', connect_signing: 'blue', renting: 'blue', paid: 'blue',
    awaiting_payment: 'orange', payment_review: 'orange', failed: 'red', cancelled: '', expired: '', refunded: '', extended: 'green' }[status] || '';
  return `<span class="badge ${color}">${esc(t(`status.${status}`))}</span>`;
}

function clearTimers() {
  state.timers.forEach(clearInterval); state.timers = [];
  if (tgOnVisible) { document.removeEventListener('visibilitychange', tgOnVisible); tgOnVisible = null; }
  clearInterval(state.poll); state.poll = null;
}

// ------------------------------------------------------------------ sheets
let sheetStack = [];

// While a sheet is open the page behind must not scroll (phones chain the scroll to <body> otherwise).
let lockedY = 0;
function lockScroll() {
  if (document.body.classList.contains('scroll-locked')) return;
  lockedY = window.scrollY;
  document.body.style.top = `-${lockedY}px`;
  document.body.classList.add('scroll-locked');
}
function unlockScroll() {
  if (!document.body.classList.contains('scroll-locked')) return;
  document.body.classList.remove('scroll-locked');
  document.body.style.top = '';
  window.scrollTo(0, lockedY);
}

export function openSheet(html, mount) {
  const root = $('#sheet-root');
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `<div class="sheet" role="dialog"><button class="sheet-close" aria-label="close">${icons.close}</button>${html}</div>`;
  const close = () => {
    overlay.remove(); sheetStack = sheetStack.filter(c => c !== close);
    if (!sheetStack.length) unlockScroll();
    syncBackButton();
  };
  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  $('.sheet-close', overlay).onclick = close;
  root.append(overlay);
  lockScroll();
  sheetStack.push(close);
  syncBackButton();
  mount?.($('.sheet', overlay), close);
  return close;
}

function syncBackButton() {
  if (!tg?.BackButton) return;
  if (sheetStack.length || state.view) tg.BackButton.show(); else tg.BackButton.hide();
}

function goBack() {
  if (sheetStack.length) { sheetStack[sheetStack.length - 1](); return; }
  if (state.view) { state.view = null; render(); }
}

// ------------------------------------------------------------------ chrome
function avatarHtml(user) {
  if (user?.photo_url) return `<div class="avatar"><img src="${esc(user.photo_url)}" alt=""></div>`;
  const initials = ((user?.first_name || '?')[0] + ((user?.last_name || '')[0] || '')).toUpperCase();
  return `<div class="avatar">${esc(initials.trim() || '?')}</div>`;
}

const TAB_LABEL = { catalog: 'nav.market', rentals: 'nav.inventory', top: 'nav.leaders', cart: 'nav.cart', profile: 'nav.profile', stars: 'nav.stars', admin: 'nav.admin', guide: 'nav.guide' };

function pageTitle() {
  if (state.view?.name === 'order') return t('order.title', { id: state.view.id });
  if (state.view?.name === 'notices') return t('x.bell');
  if (state.view?.name === 'favorites') return t('x.favorites');
  if (state.view) return t(`nav.${state.view.name}`);
  return ['catalog', 'profile', 'top'].includes(state.tab) ? '' : t(TAB_LABEL[state.tab] || `nav.${state.tab}`);
}

function pageSub() {
  if (state.view?.name === 'notices' || state.view?.name === 'favorites') return '';
  if (state.tab === 'cart' && !state.view) return t('ui.cart_sub');
  if (state.view) return '';
  return { rentals: t(state.invSeg === 'history' ? 'ui.act_sub' : 'ui.inv_sub') }[state.tab] || '';
}

function renderTopbar() {
  const bar = $('#topbar');
  const user = state.me?.user;
  const left = state.view
    ? `<button class="icon-btn" id="tb-back" aria-label="back">${icons.chevronLeft}</button>`
    : `<button class="avatar-btn" id="tb-profile" aria-label="profile">${avatarHtml(user)}</button>
       <button class="stars-pill" id="tb-stars"><span class="lbl">Stars</span>${icons.star}</button>`;
  const right = user
    ? `<button class="round-btn" id="tb-bell" aria-label="${esc(t('x.bell'))}">${icons.bell}<i ${state.me?.unread ? '' : 'hidden'}>${Math.min(99, state.me?.unread || 0)}</i></button>
       <div class="bal-pill"><button class="bal-plus" id="tb-plus" aria-label="top up">${icons.plus}</button>
       <button class="bal-sum" id="tb-bal">${esc(Number(user.balance_uzs || 0).toLocaleString('ru-RU').replace(/,/g, ' '))}<span class="sum-ico">${esc(t('common.sum'))}</span></button></div>`
    : `<button class="icon-btn" id="tb-lang" aria-label="language">${icons.globe}</button>`;
  // «RENT GIFTS» over the header picture (shown only with the winter theme, css/winter.css)
  bar.innerHTML = `<div class="w-brand" aria-hidden="true">${SEASON_ART ? `<img src="${SEASON_ART.brand}" alt="">` : ''}</div><div class="hdr">${left}</div><div class="hdr">${right}</div>`;
  const title = $('#page-title');
  if (title) {
    const sub = pageSub();
    title.innerHTML = pageTitle() ? `${esc(pageTitle())}${sub ? `<small>${esc(sub)}</small>` : ''}` : '';
  }
  $('#tb-bell', bar)?.addEventListener('click', () => openView('notices'));
  $('#tb-profile', bar)?.addEventListener('click', () => switchTab('profile'));
  $('#tb-stars', bar)?.addEventListener('click', () => { state.category = 'stars'; switchTab('catalog'); });
  $('#tb-bal', bar)?.addEventListener('click', () => openView('balance'));
  $('#tb-plus', bar)?.addEventListener('click', () => openView('balance'));
  $('#tb-back', bar)?.addEventListener('click', goBack);
  $('#tb-lang', bar)?.addEventListener('click', langSheet);
  renderTabbar();          // the cart badge lives in the bottom bar
}

function renderTabbar() {
  const tabs = [['catalog', nav.market], ['rentals', nav.inventory], ['top', '<img class="tab-trophy" src="/static/img/trophy-sm.webp" alt="">'], ['cart', nav.cart], ['profile', nav.profile]];
  if (state.me && state.me.leaderboard === false) tabs.splice(2, 1);     // switched off in the admin panel
  const bar = $('#tabbar');
  if (!bar) return;
  const current = state.tab === 'stars' ? 'catalog' : state.tab;
  const n = state.cart.length;
  bar.innerHTML = tabs.map(([id, icon]) =>
    `<button class="tab ${id === 'top' ? 'tab-top ' : ''}${current === id && !state.view ? 'active' : ''}" data-tab="${id}"><span class="tab-ico">${icon}${id === 'cart' && n ? `<i class="tab-badge">${n > 99 ? '99+' : n}</i>` : ''}</span><span>${esc(t(TAB_LABEL[id]))}</span></button>`).join('');
  bar.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
}

function switchTab(tab) {
  haptic();
  state.tab = tab; state.view = null;
  render();
  window.scrollTo({ top: 0 });
}

export function openView(name, extra = {}) {
  haptic();
  state.view = { name, ...extra };
  render();
  window.scrollTo({ top: 0 });
}

const helpers = () => ({ askReviewSoon, state, exactBox, render, renderTopbar, openSheet, toast, errText, esc, giftImage, statusBadge, copy, haptic, loadLottie,
  openView, switchTab, openTg, openLink });

export function openOrder(id) {
  state.view = { name: 'order', id: Number(id) };
  render();
  window.scrollTo({ top: 0 });
}

export async function render() {
  clearTimers();
  if (!sheetStack.length) unlockScroll();
  renderTopbar();
  renderTabbar();
  syncBackButton();
  const view = $('#view');
  if (state.view?.name === 'order') return orderView(view, state.view.id);
  if (state.view?.name === 'guide') return guideView(view);
  if (state.view?.name === 'notices') return noticesView(view);
  if (state.view?.name === 'favorites') return favoritesView(view);
  if (state.view) {
    const mod = await import('./wallet.js');
    if (state.view.name === 'cart') { state.view = null; state.tab = 'cart'; return render(); }
    if (state.view.name === 'top') { state.view = null; state.tab = 'top'; return render(); }
    const fn = { balance: mod.balanceView, topup: mod.topupView, referral: mod.referralView }[state.view.name];
    if (fn) return fn(view, helpers(), state.view.id);
  }
  if (state.tab === 'stars') { state.tab = 'catalog'; state.category = 'stars'; }
  if (state.tab === 'catalog' && state.category === 'stars' && state.starsSeg === 'gifts') state.category = 'tggifts';
  if (state.tab === 'catalog' && state.category === 'tggifts') {
    // Telegram's regular gifts (bought, not rented) — their own tab, the rental market stays as it is
    view.innerHTML = categoryTabs() + '<div id="tgg-body"></div>';
    bindCategoryTabs(view);
    return (await import('./wallet.js')).tgGiftsView($('#tgg-body', view), helpers());
  }
  if (state.tab === 'catalog' && state.category === 'stars') {
    if (state.starsSeg === 'gifts') state.starsSeg = 'stars';
    view.innerHTML = categoryTabs() + `<div class="seg pill">
      <button data-sseg="stars" class="${state.starsSeg === 'stars' ? 'active' : ''}">${esc(t('stars.seg_stars'))}</button>
      <button data-sseg="premium" class="${state.starsSeg === 'premium' ? 'active' : ''}">${esc(t('stars.seg_premium'))}</button></div><div id="stars-body"></div>`;
    view.querySelectorAll('[data-sseg]').forEach(b => b.onclick = () => { state.starsSeg = b.dataset.sseg; haptic(); render(); });
    bindCategoryTabs(view);
    return (await import('./wallet.js')).starsView($('#stars-body', view), helpers());
  }
  if (state.tab === 'catalog' && state.category !== 'gift') return otherCatalogView(view);
  if (state.tab === 'catalog') return state.segment === 'all' ? catalogView(view) : collectionsView(view);
  if (state.tab === 'rentals') return inventoryView(view);
  if (state.tab === 'activity') { state.tab = 'rentals'; state.invSeg = 'history'; return render(); }
  if (state.tab === 'top') return leaderboardView(view);
  if (state.tab === 'cart') return cartView(view);
  if (state.tab === 'guide') return guideView(view);
  if (state.tab === 'profile') return profileView(view);
  if (state.tab === 'admin') {
    const mod = await import('./admin.js');
    return mod.adminView(view, helpers());
  }
}

// ------------------------------------------------------------------ catalog
const SEASON = document.documentElement.dataset.season || '';
// seasonal pictures (css/winter.css, css/spring.css)
const SEASON_ART = {
  winter: { brand: '/static/img/winter/logo-hat.webp', icon: '/static/img/winter/app-icon.webp', logo: '/static/img/winter/logo-ring.webp' },
  spring: { brand: '/static/img/spring/logo-text.webp', icon: '/static/img/spring/app-icon.webp', logo: '/static/img/spring/logo-full.webp' },
  summer: { brand: '/static/img/summer/logo-sky.webp', icon: '/static/img/summer/app-icon.webp', logo: '/static/img/summer/logo-full.webp' },
}[SEASON] || null;
// Reviews card in place of the old promo banner: average, count and the latest comment; opens the reviews sheet.
function banner() {
  const r = state.rvSummary;
  if (!r) loadReviewSummary();
  const latest = r?.latest ? `«${r.latest.text}» — ${r.latest.name}` : t(r?.count ? 'rv.see_all' : 'rv.first');
  return `<button class="rv-card" id="banner">
    <span class="rv-score">${icons.star}<b>${r && r.count ? r.avg.toFixed(1) : '5.0'}</b></span>
    <span class="rv-txt"><b>${esc(t('rv.count', { n: rvNum(r?.count || 0) }))}</b><small>${esc(latest)}</small></span>
    ${icons.chevronRight}</button>`;
}
let rvLoading = null;
const rvNum = n => Number(n || 0).toLocaleString('ru-RU').replace(/,/g, ' ');
function loadReviewSummary(force = false) {
  if (rvLoading && !force) return rvLoading;
  rvLoading = api.reviewsSummary().then(r => {
    const had = JSON.stringify(state.rvSummary || null);
    state.rvSummary = r;
    const el = $('#banner');
    if (el && had !== JSON.stringify(r)) el.outerHTML = banner(), $('#banner').onclick = () => openReviews();
  }).catch(() => {});
  return rvLoading;
}
const starsRow = (n, cls = '') => `<span class="rv-stars ${cls}">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= n ? 'on' : ''}">★</i>`).join('')}</span>`;
function reviewDate(iso) {
  const d = new Date(iso);
  const p = v => String(v).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
const reviewCard = r => `<div class="rv-item"><div class="rv-head"><b>${esc(r.name)}</b>${starsRow(r.rating)}</div>
  ${r.text ? `<p>${esc(r.text)}</p>` : ''}<small>${esc(r.item ? `${r.item} · ` : '')}${esc(reviewDate(r.created_at))}</small>
  ${r.reply ? `<div class="rv-reply"><b><img src="/static/img/logo.webp" alt="">${esc(t('rv.reply_from'))}</b><p>${esc(r.reply)}</p></div>` : ''}</div>`;

// ---------------------------------------------------------------------------- weekly leaderboard
// Every paid so'm this week (rentals, extensions, Stars/Premium/gifts) is one point; Monday 00:00 (Tashkent) it starts
// again. The admin pays the prizes of the top places to their balance.
const lbNum = n => {
  n = Number(n || 0);
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M`;
  if (n >= 1e4) return `${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1).replace(/\.0$/, '')}K`;
  return rvNum(n);
};
const lbLeft = iso => {
  let s = Math.max(0, Math.floor((new Date(iso) - Date.now()) / 1000));
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  const p2 = v => String(v).padStart(2, '0');
  return `${d ? `${d} ${t('lb.d')} ` : ''}${p2(h)}:${p2(m)}:${p2(s)}`;
};
const lbAvatar = (photo, name) => photo
  ? `<img src="${esc(photo)}" alt="" loading="lazy" onerror="this.outerHTML='<i>${esc((name || '?').slice(0, 1).toUpperCase())}</i>'">`
  : `<i>${esc((name || '?').slice(0, 1).toUpperCase())}</i>`;
const lbRow = (r, prizeLabel) => `<div class="lb-row ${r.rank <= 3 ? `p${r.rank}` : ''} ${r.me ? 'me' : ''}">
    <span class="lb-pos">${r.rank || '—'}</span><span class="lb-ava">${lbAvatar(r.photo, r.name)}</span>
    <b class="lb-name">${esc(r.name)}${r.me ? ` <em>${esc(t('lb.you'))}</em>` : ''}</b>
    <span class="lb-prize">${r.prize ? `${lbNum(r.prize)}<small>${esc(prizeLabel)}</small>` : '—'}</span>
    <span class="lb-pts">${lbNum(r.points)}</span></div>`;

async function leaderboardView(view) {
  view.innerHTML = `<div class="skeleton" style="height:190px"></div><div class="skeleton mt" style="height:320px"></div>`;
  let d;
  try { d = await api.leaderboard(); } catch (e) { view.innerHTML = `<div class="empty">${esc(errText(e))}</div>`; return; }
  if (state.tab !== 'top' || state.view) return;
  if (d.enabled === false) {
    view.innerHTML = `<div class="lb-hero lb-off"><img class="lb-cup" src="/static/img/trophy.webp" alt=""><div class="lb-hero-top"><h2>${esc(t('lb.title'))}</h2></div>
      <p class="lb-sub">${esc(t('lb.off'))}</p></div>`;
    return;
  }
  const sum = t('common.sum');
  const total = d.prizes.reduce((a, b) => a + b, 0);
  const meRow = { ...d.me, name: state.me?.user?.first_name || t('lb.you'), me: true };
  view.innerHTML = `<div class="lb-hero">
      <img class="lb-cup" src="/static/img/trophy.webp" alt="">
      <div class="lb-hero-top"><h2>${esc(t('lb.title'))}</h2><button class="lb-help" id="lb-help" aria-label="?">?</button></div>
      <p class="lb-sub">${esc(t('lb.sub'))}</p>
      <div class="lb-stats">
        <div class="lb-ends"><small>${esc(t('lb.ends_in'))}</small><b>${icons.clock || ''}<span id="lb-left">${esc(lbLeft(d.ends_at))}</span></b></div>
        <div class="lb-fund"><small>${esc(t('lb.fund'))}</small><b>${total ? `${rvNum(total)} <em>${esc(sum)}</em>` : '—'}</b>
          <span>${esc(t('lb.winners', { n: d.prizes.length }))} · ${esc(t('lb.players', { n: rvNum(d.players) }))}</span></div>
      </div>
      ${d.min_points && d.prizes.length ? `<p class="lb-min">🎯 ${esc(t('lb.min_note', { n: rvNum(d.min_points) }))}</p>` : ''}
    </div>
    <div class="lb-me-wrap"><div class="lb-me">${lbRow({ ...meRow, rank: d.me.rank ? (d.me.rank > 999 ? '999+' : d.me.rank) : '—' }, sum)}
      <p>${esc(d.me.to_min > 0 && d.prizes.length ? t('lb.to_min', { n: rvNum(d.me.to_min), min: rvNum(d.min_points) })
        : d.me.rank === 1 ? t('lb.lead') : t(d.me.rank ? 'lb.behind' : 'lb.join', { n: rvNum(d.me.behind) }))}
        <button class="lb-go" id="lb-go">${esc(t('lb.go'))} →</button></p></div></div>
    <div class="lb-head"><h3>${icons.trophy || ''} ${esc(t('lb.top'))}</h3><button class="lb-refresh" id="lb-refresh" aria-label="refresh">↻</button>
      <span>${esc(t('lb.prize'))}</span><span>${esc(t('lb.points'))}</span></div>
    <div class="lb-list">${d.items.length ? d.items.map(r => lbRow(r, sum)).join('') : `<div class="empty lb-empty">${esc(t('lb.empty'))}</div>`}</div>
    ${d.last.length ? `<details class="lb-last"><summary>🏆 ${esc(t('lb.last_week'))}</summary>${d.last.map(r => lbRow(r, sum)).join('')}</details>` : ''}`;
  const tick = () => { const el = $('#lb-left'); if (el) el.textContent = lbLeft(d.ends_at); };
  state.timers.push(setInterval(tick, 1000));
  $('#lb-refresh', view).onclick = () => { haptic(); leaderboardView(view); };
  $('#lb-go', view).onclick = () => switchTab('catalog');
  $('#lb-help', view).onclick = () => {
    haptic();
    openSheet(`<div class="lb-rules"><img src="/static/img/trophy.webp" alt=""><h3>${esc(t('lb.rules_title'))}</h3>
      <ol>${['r1', 'r2', 'r3', 'r4'].map(k => `<li>${esc(t(`lb.${k}`))}</li>`).join('')}${d.min_points ? `<li><b>${esc(t('lb.r5', { n: rvNum(d.min_points) }))}</b></li>` : ''}</ol>
      ${d.prizes.length ? `<div class="lb-rule-prizes">${d.prizes.map((p, i) => `<div><span>${i + 1}-${esc(t('lb.place'))}</span><b>${rvNum(p)} ${esc(sum)}</b></div>`).join('')}</div>` : ''}</div>`);
  };
}

// Bottom sheet with every review; «Sharh qoldirish» for customers who have a finished, unreviewed rental/purchase.
export async function openReviews(writeRef = '') {
  haptic();
  openSheet(`<div class="rv-sheet"><div class="skeleton" style="height:96px"></div><div class="skeleton mt" style="height:110px"></div></div>`, async (sheet, close) => {
    const box = $('.rv-sheet', sheet);
    let data;
    try { data = await api.reviews(0); } catch (e) { box.innerHTML = `<div class="empty">${esc(errText(e))}</div>`; return; }
    state.rvSummary = data.summary;
    let offset = data.items.length;
    const s = data.summary;
    box.innerHTML = `<div class="rv-top"><div class="rv-big"><b>${s.count ? s.avg.toFixed(1) : '—'}</b>${starsRow(Math.round(s.avg), 'gold')}</div>
        <div><h3>${esc(t('rv.title'))}</h3><span class="muted">${esc(t('rv.count', { n: rvNum(s.count) }))}</span></div></div>
      ${data.can.length ? `<button class="btn mt" id="rv-write">✍️ ${esc(t('rv.write'))}</button>` : ''}
      <div class="rv-list">${data.items.length ? data.items.map(reviewCard).join('') : `<div class="empty">${esc(t('rv.empty'))}</div>`}</div>
      ${data.items.length >= 20 ? `<button class="btn secondary mt" id="rv-more">${esc(t('catalog.load_more'))}</button>` : ''}`;
    $('#rv-write', box)?.addEventListener('click', () => { close(); reviewForm(data.can); });
    $('#rv-more', box)?.addEventListener('click', async e => {
      e.target.disabled = true;
      try {
        const more = await api.reviews(offset);
        offset += more.items.length;
        $('.rv-list', box).insertAdjacentHTML('beforeend', more.items.map(reviewCard).join(''));
        if (more.items.length < 20) e.target.remove(); else e.target.disabled = false;
      } catch (err) { toast(errText(err), true); e.target.disabled = false; }
    });
    if (writeRef) {
      const pick = data.can.find(c => c.ref === writeRef);
      if (pick) { close(); reviewForm(data.can, pick.ref); }
    }
  });
}

// Right after the customer's own action is delivered (gift shown on the profile, Stars/Premium/gift sent) — never just
// because the app was opened — pop up the star rating once.
// The server remembers what it already asked about, so the window never repeats for the same rental/purchase.
let rvAsking = false;
export async function askReview() {
  if (rvAsking || document.hidden || $('#sheet-root')?.children.length) return;
  rvAsking = true;
  try {
    const { ask } = await api.reviewAsk();
    if (ask && !$('#sheet-root')?.children.length) reviewForm([ask], ask.ref, true);
  } catch { /* not important */ } finally { rvAsking = false; }
}
// a purchase finishes in the background: look again a few times
export function askReviewSoon() { [8, 25, 60, 120].forEach(s => setTimeout(askReview, s * 1000)); }

function reviewForm(can, ref = '', popup = false) {
  let chosen = ref || can[0]?.ref, rating = 0;   // the customer picks the stars themselves
  openSheet(`<div class="rv-form">${popup ? `<div class="rv-pop">🎉</div><h3>${esc(t('rv.pop_title'))}</h3><p class="muted" style="margin:0 0 2px">${esc(t('rv.pop_sub'))}</p>` : `<h3>${esc(t('rv.form_title'))}</h3>`}
      ${can.length > 1 ? `<p class="muted">${esc(t('rv.which'))}</p><div class="chips rv-pick">${can.map(c =>
        `<button class="chip ${c.ref === chosen ? 'active' : ''}" data-ref="${esc(c.ref)}">${esc(c.item)}</button>`).join('')}</div>`
        : `<p class="muted">${esc(can[0]?.item || '')}</p>`}
      <div class="rv-rate">${[1, 2, 3, 4, 5].map(i => `<button data-r="${i}">★</button>`).join('')}</div>
      <p class="rv-word" id="rv-word">${esc(t('rv.tap_star'))}</p>
      <textarea class="input" id="rv-text" rows="3" maxlength="300" placeholder="${esc(t('rv.placeholder'))}"></textarea>
      <button class="btn mt" id="rv-send" disabled>${esc(t('rv.send'))}</button>
      ${popup ? `<button class="btn secondary mt" id="rv-later">${esc(t('rv.later'))}</button>` : ''}</div>`, (sheet, close) => {
    $('#rv-later', sheet)?.addEventListener('click', close);
    sheet.querySelectorAll('.rv-pick .chip').forEach(b => b.onclick = () => {
      chosen = b.dataset.ref; haptic();
      sheet.querySelectorAll('.rv-pick .chip').forEach(x => x.classList.toggle('active', x === b));
    });
    sheet.querySelectorAll('.rv-rate button').forEach(b => b.onclick = () => {
      rating = Number(b.dataset.r); haptic();
      sheet.querySelectorAll('.rv-rate button').forEach(x => x.classList.toggle('on', Number(x.dataset.r) <= rating));
      $('#rv-word', sheet).textContent = t(`rv.r${rating}`);
      $('#rv-word', sheet).classList.add('on');
      $('#rv-send', sheet).disabled = false;
    });
    $('#rv-send', sheet).onclick = async e => {
      e.target.disabled = true;
      try {
        await api.addReview(chosen, rating, $('#rv-text', sheet).value.trim());
        haptic('medium'); toast(t('rv.thanks')); close();
        await loadReviewSummary(true);
        if (!popup) openReviews();
      } catch (err) { toast(errText(err), true); e.target.disabled = false; }
    };
  });
}

if (SEASON_ART) {
  // empty lists show the season's gift-box icon
  art.giftBox = `<img class="art-img w-icon" src="${SEASON_ART.icon}" alt="" draggable="false">`;
}

// Category bar: Gift · Username · Raqam · Stars
const catLabel = c => t(`cat.${c}`).replace(/^[^\p{L}]+/u, '').trim();

function categoryTabs() {
  // Tower-style text tabs: active one white with a blue underline, the rest muted
  return `<div class="cat-text" role="tablist">${['gift', 'username', 'number', 'stars', 'tggifts'].map(c =>
    `<button role="tab" class="${state.category === c ? 'active' : ''}" data-cat="${c}" aria-selected="${state.category === c}">${esc(catLabel(c))}</button>`).join('')}</div>`;
}

function bindCategoryTabs(view) {
  view.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => {
    if (state.category === b.dataset.cat) return;
    state.category = b.dataset.cat; state.q = ''; state.other = null; haptic(); render();
  });
}

function nameTile(g) {
  const isNum = g.category === 'number';
  let h = 0;
  for (const c of g.name || '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = isNum ? 150 + (h % 60) : 200 + (h % 80);
  return `<div class="name-tile ${isNum ? 'num' : ''}" style="background:linear-gradient(140deg,hsl(${hue} 70% 48%),hsl(${(hue + 40) % 360} 70% 30%))">
    ${isNum ? `<span class="tile-icon">${icons.phone}</span>` : ''}<b>${esc(g.name)}</b></div>`;
}

function priceBtn(g) {
  const price = g.per_day_uzs != null ? Number(g.per_day_uzs).toLocaleString('ru-RU').replace(/,/g, ' ') : '—';
  return `<div class="gift-foot"><span class="price-btn"><span class="sum-ico">${esc(t('common.sum'))}</span>${esc(price)}<small>${esc(t('catalog.per_day').replace(/\s/g, ''))}</small></span>
    <button class="icon-sq ${inCart(g.address) ? 'on' : ''}" data-cart="${esc(g.address)}" aria-label="${esc(t('ui.to_cart'))}">${flat.basket}</button></div>`;
}

// Cart buttons live inside clickable cards: handle them first and stop the card from opening.
function bindCartButtons(root, list) {
  root.querySelectorAll('[data-cart]').forEach(b => b.onclick = e => {
    e.stopPropagation();
    const g = list().find(x => x.address === b.dataset.cart); if (g) toggleCart(g);
  });
}

function otherCard(g) {
  return `<div class="gift-card" role="button" tabindex="0" data-gift="${esc(g.address)}">
    <div class="gift-img">${nameTile(g)}</div>
    <div class="gift-meta"><div class="gift-name">${esc(g.name)}</div>
      <div class="gift-sub">${esc(t(`cat.${g.category}_one`))} · ${esc(t('catalog.days_range', { min: g.min_days, max: g.max_days }))}</div></div>
    ${priceBtn(g)}</div>`;
}

async function loadOther(reset) {
  const o = state.other || (state.other = { items: [], cursor: null, loaded: false, error: false });
  if (reset) { o.items = []; o.cursor = null; o.loaded = false; }
  o.error = false;
  try {
    const page = await api.gifts({ category: state.category, sort: state.sort, q: state.q, cursor: reset ? null : o.cursor });
    o.items = reset ? page.items : o.items.concat(page.items);
    o.cursor = page.cursor;
  } catch { o.error = true; }
  o.loaded = true;
}

async function otherCatalogView(view) {
  const cat = state.category;
  const draw = () => {
    if (state.tab !== 'catalog' || state.category !== cat || state.view) return;
    const o = state.other;
    let body;
    if (!o?.loaded) body = `<div class="grid">${'<div class="skeleton" style="aspect-ratio:.78"></div>'.repeat(6)}</div>`;
    else if (o.error && !o.items.length) body = `<div class="empty"><p>${esc(t('catalog.error'))}</p><button class="btn secondary small" id="retry">${esc(t('common.retry'))}</button></div>`;
    else if (!o.items.length) body = `<div class="empty"><div class="hero-art">${art.giftBox}</div>${esc(t(state.q ? 'catalog.no_results' : 'catalog.empty'))}</div>`;
    else body = `<div class="grid">${o.items.map(otherCard).join('')}</div>`
      + (o.cursor ? `<button class="btn secondary mt2" id="more">${esc(t('catalog.load_more'))}</button>` : '');
    view.innerHTML = banner() + categoryTabs() + `<div class="toolbar"><div class="search grow-search">${icons.search}<input id="q" placeholder="${esc(t('catalog.search_name'))}" value="${esc(state.q)}"></div>
      <button class="tool icon-only" id="open-sort" aria-label="${esc(t('catalog.sort_btn'))}">${icons.sort}</button></div>
      <p class="note" style="margin-top:-4px">${esc(t('catalog.other_hint'))}</p>` + body;
    bindCategoryTabs(view);
    $('#banner', view).onclick = () => openReviews();
    $('#open-sort', view).onclick = sortSheet;
    const q = $('#q', view);
    let timer;
    q.oninput = () => { clearTimeout(timer); timer = setTimeout(async () => { state.q = q.value.trim(); state.other.loaded = false; await loadOther(true); draw(); const n = $('#q', view); n?.focus(); n?.setSelectionRange(n.value.length, n.value.length); }, 500); };
    $('#retry', view)?.addEventListener('click', async () => { state.other.loaded = false; draw(); await loadOther(true); draw(); });
    $('#more', view)?.addEventListener('click', async e => { e.target.disabled = true; await loadOther(false); draw(); });
    view.querySelectorAll('[data-gift]').forEach(b => b.onclick = () => {
      const g = state.other.items.find(x => x.address === b.dataset.gift); if (g) giftSheet(g);
    });
    bindCartButtons(view, () => state.other?.items || []);
  };
  draw();
  if (!state.other?.loaded) { await loadOther(true); draw(); }
}

function giftCard(g) {
  const sub = g.number ? `#${g.number}` : [g.model, g.backdrop].filter(Boolean).join(' · ') || t('catalog.days_range', { min: g.min_days, max: g.max_days });
  return `<div class="gift-card" role="button" tabindex="0" data-gift="${esc(g.address)}">
    <div class="gift-img">${giftImage(g.image, g.name)}${g.discount ? `<span class="disc-ribbon"><b>-${esc(String(g.discount))}%</b></span>` : ''}${g.max_days ? `<span class="days-badge">${icons.clock}${esc(t('catalog.days_range', { min: g.min_days, max: g.max_days }))}</span>` : ''}</div>
    <div class="gift-meta"><div class="gift-name">${esc(g.collection || g.name)}</div><div class="gift-sub">${esc(sub)}</div></div>
    ${priceBtn(g)}</div>`;
}

const giftBy = (list, address) => list.find(x => x.address === address);

// Gift search: the Marketapp catalogue has no name search for gifts, so it filters the loaded cards.
function matchGift(g) {
  const q = (state.gq || '').trim().toLowerCase().replace(/^#/, '');
  if (!q) return true;
  return [g.collection, g.name, g.model, g.backdrop, g.symbol, g.number].some(v => String(v ?? '').toLowerCase().includes(q));
}

function filterParams() {
  const f = state.filters;
  return { sort: state.sort, collections: f.collections.map(c => c.address).join(','), model: f.model, backdrop: f.backdrop,
    symbol: f.symbol, price_min: f.price_min, price_max: f.price_max, num_min: f.num_min, num_max: f.num_max };
}

function filterCount() {
  const f = state.filters;
  return ['model', 'backdrop', 'symbol'].filter(k => f[k]).length + (f.price_min || f.price_max ? 1 : 0) + (f.num_min || f.num_max ? 1 : 0);
}

async function loadGifts(reset) {
  if (reset) { state.gifts = []; state.cursor = null; state.giftsLoaded = false; }
  state.giftsError = false;
  try {
    // the first page may already be on its way (asked at start-up together with the profile)
    const pf = reset ? state.giftsPrefetch : null;
    state.giftsPrefetch = null;
    let page = pf && pf.key === JSON.stringify(filterParams()) ? await pf.page : null;
    if (!page) page = await api.gifts({ ...filterParams(), cursor: reset ? null : state.cursor });
    state.gifts = reset ? page.items : state.gifts.concat(page.items);
    state.cursor = page.cursor;
  } catch { state.giftsError = true; }
  state.giftsLoaded = true;
}

const SORTS = [['recently_touch', 'catalog.sort_new'], ['price_per_day', 'catalog.sort_cheap'],
  ['item_num_asc', 'catalog.sort_number'], ['item_num_desc', 'catalog.sort_number_desc']];

async function applyFilters() {
  state.giftsLoaded = false; state.segment = 'all';
  if (state.tab === 'catalog' && !state.view) render();
  await loadGifts(true);
  if (state.tab === 'catalog' && state.segment === 'all' && !state.view) render();
}

function activeChips() {
  const f = state.filters, chips = [];
  f.collections.forEach(c => chips.push([`col:${c.address}`, c.name]));
  if (f.model) chips.push(['model', `${t('gift.model')}: ${f.model}`]);
  if (f.backdrop) chips.push(['backdrop', `${t('gift.backdrop')}: ${f.backdrop}`]);
  if (f.symbol) chips.push(['symbol', `${t('gift.symbol')}: ${f.symbol}`]);
  if (f.price_min || f.price_max) chips.push(['price', `${f.price_min || 0} – ${f.price_max || '∞'} ${t('common.sum')}`]);
  if (f.num_min || f.num_max) chips.push(['num', `#${f.num_min || 1} – ${f.num_max || '∞'}`]);
  return chips;
}

function removeChip(key) {
  const f = state.filters;
  if (key.startsWith('col:')) {
    f.collections = f.collections.filter(c => c.address !== key.slice(4));
    if (f.collections.length !== 1) f.model = '';
  } else if (key === 'price') { f.price_min = ''; f.price_max = ''; }
  else if (key === 'num') { f.num_min = ''; f.num_max = ''; }
  else f[key] = '';
  applyFilters();
}

function filterPills() {
  const f = state.filters, n = f.collections.length;
  const pill = (attrs, label, on) => `<button class="fpill ${on ? 'on' : ''}" ${attrs}><span>${esc(label)}</span>${icons.chevronDown}</button>`;
  const colLabel = n === 1 ? f.collections[0].name : n ? `${t('catalog.collections_btn')} · ${n}` : t('catalog.collections_btn');
  // Tower-style row: Collection · Model · Backdrop · Symbol (each opens the filter sheet on that group), then sort
  const trait = k => pill(`data-pick="${k}"`, f[k] || t(`gift.${k}`), !!f[k]);
  return `<div class="fpills">${pill('id="open-cols"', colLabel, n > 0)}${trait('model')}${trait('backdrop')}${trait('symbol')}
    <button class="fpill icon" id="open-sort" aria-label="${esc(t('catalog.sort_btn'))}">${icons.sort}</button></div>`;
}

async function catalogView(view) {
  const drawBody = () => {
    const body = $('#gift-body', view);
    if (!body) return;
    const items = state.gifts.filter(matchGift);
    if (!state.giftsLoaded) body.innerHTML = `<div class="grid">${'<div class="skeleton" style="aspect-ratio:.72"></div>'.repeat(6)}</div>`;
    else if (state.giftsError && !state.gifts.length) body.innerHTML = `<div class="empty"><p>${esc(t('catalog.error'))}</p><button class="btn secondary small" id="retry" style="margin:0 auto">${esc(t('common.retry'))}</button></div>`;
    else if (!items.length) body.innerHTML = `<div class="empty"><div class="hero-art">${art.giftBox}</div>${esc(t(activeChips().length || state.gq ? 'catalog.no_results' : 'catalog.empty'))}</div>`;
    else body.innerHTML = `<div class="grid">${items.map(giftCard).join('')}</div>`
      + (state.cursor ? `<button class="btn secondary mt2" id="more">${esc(t('catalog.load_more'))}</button>` : '');
    $('#retry', body)?.addEventListener('click', async () => { state.giftsLoaded = false; drawBody(); await loadGifts(true); draw(); });
    $('#more', body)?.addEventListener('click', async e => { e.target.disabled = true; await loadGifts(false); drawBody(); });
    body.querySelectorAll('[data-gift]').forEach(b => b.onclick = () => {
      const g = state.gifts.find(x => x.address === b.dataset.gift); if (g) giftSheet(g);
    });
    bindCartButtons(body, () => state.gifts);
  };
  const draw = () => {
    if (state.tab !== 'catalog' || state.segment !== 'all' || state.view) return;
    const nFil = filterCount();
    // price / item-number filters have no pill of their own: show them as removable chips
    const chips = activeChips().filter(([k]) => !k.startsWith('col:') && !['model', 'backdrop', 'symbol'].includes(k));
    const chipRow = chips.length ? `<div class="chips">${chips.map(([k, label]) =>
      `<button class="chip active" data-rm="${esc(k)}">${esc(label)} ${icons.x}</button>`).join('')}</div>` : '';
    view.innerHTML = banner() + categoryTabs()
      + `<div class="toolbar"><div class="search grow-search">${icons.search}<input id="gq" placeholder="${esc(t('catalog.search_gift'))}" value="${esc(state.gq || '')}"></div>
        <button class="tool icon-only ${nFil ? 'on' : ''}" id="open-filters" aria-label="${esc(t('catalog.filters_btn'))}">${icons.sliders}${nFil ? `<i>${nFil}</i>` : ''}</button></div>`
      + filterPills() + chipRow
      + `<div class="sec-row"><b>${icons.gift.replace('<svg', '<svg width="20" height="20"')}${esc(t('catalog.all_gifts'))}</b>
        <button class="link-btn" id="to-cols">${esc(t('catalog.segment_collections'))} ›</button></div><div id="gift-body"></div>`;
    bindCategoryTabs(view);
    $('#banner', view).onclick = () => openReviews();
    $('#open-cols', view).onclick = collectionsSheet;
    $('#open-filters', view).onclick = () => filtersSheet();
    $('#open-sort', view).onclick = sortSheet;
    $('#to-cols', view).onclick = () => { state.segment = 'collections'; haptic(); render(); };
    view.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => traitSheet(b.dataset.pick));
    view.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => removeChip(b.dataset.rm));
    $('#gq', view).oninput = e => { state.gq = e.target.value; drawBody(); };
    drawBody();
  };
  draw();
  if (!state.giftsLoaded) { await loadGifts(true); draw(); }
}

async function ensureCollections() {
  if (!state.collections) state.collections = (await api.collections()).items;
  return state.collections;
}

function collectionRow(c, checkbox, checked) {
  const floor = c.floor_uzs != null ? `${esc(t('catalog.rent_floor'))}: <b>${money(c.floor_uzs)}</b>` : '';
  return `<button class="row-card col-row" data-col="${esc(c.address)}">
    ${checkbox ? `<span class="check ${checked ? 'on' : ''}">${icons.check}</span>` : ''}
    <div class="thumb">${giftImage(c.images, c.name)}</div>
    <div class="grow"><div class="title">${esc(c.name)}</div><div class="sub">${floor}</div></div>
    ${c.for_rent != null ? `<div class="right-num"><b>${Number(c.for_rent).toLocaleString('ru-RU')}</b><span>${esc(t('catalog.for_rent'))}</span></div>`
      : c.items ? `<div class="right-num"><b>${Number(c.items).toLocaleString('ru-RU')}</b><span>${esc(t('catalog.available'))}</span></div>` : `<span class="chev">${icons.chevronRight}</span>`}
  </button>`;
}

async function collectionsView(view) {
  const head = () => banner() + categoryTabs() + `<div class="sec-row"><b>${icons.layers.replace('<svg', '<svg width="20" height="20"')}${esc(t('catalog.segment_collections'))}</b>
    <button class="link-btn" id="to-all">${esc(t('catalog.all_gifts'))} ›</button></div>`;
  const bind = () => {
    $('#banner', view).onclick = () => openReviews();
    $('#to-all', view).onclick = () => { state.segment = 'all'; haptic(); render(); };
    bindCategoryTabs(view);
  };
  view.innerHTML = head() + `<div class="list">${'<div class="skeleton" style="height:76px"></div>'.repeat(6)}</div>`;
  bind();
  try { await ensureCollections(); } catch { view.innerHTML = head() + `<div class="empty">${esc(t('catalog.error'))}</div>`; bind(); return; }
  if (state.tab !== 'catalog' || state.segment !== 'collections' || state.view) return;
  view.innerHTML = head() + `<div class="list">${state.collections.map(c => collectionRow(c, false)).join('')}</div>`;
  bind();
  view.querySelectorAll('[data-col]').forEach(b => b.onclick = () => {
    const c = state.collections.find(x => x.address === b.dataset.col);
    state.filters.collections = [{ address: c.address, name: c.name }]; state.filters.model = ''; haptic(); applyFilters();
  });
}

function collectionsSheet() {
  const picked = new Map(state.filters.collections.map(c => [c.address, c]));
  const html = `<h3 class="left-title">${esc(t('catalog.collections_btn'))}</h3>
    <div class="search">${icons.search}<input id="col-q" placeholder="${esc(t('catalog.search_collection'))}"></div>
    <div class="list" id="col-list"><div class="skeleton" style="height:70px"></div></div>
    <div class="sheet-footer"><button class="btn secondary" id="col-reset">${esc(t('catalog.reset'))}</button><button class="btn" id="col-apply">${esc(t('catalog.apply'))}</button></div>`;
  openSheet(html, async (sheet, close) => {
    const list = $('#col-list', sheet);
    try { await ensureCollections(); } catch { list.innerHTML = `<div class="empty">${esc(t('catalog.error'))}</div>`; return; }
    const draw = () => {
      const q = $('#col-q', sheet).value.trim().toLowerCase();
      const items = state.collections.filter(c => !q || (c.name || '').toLowerCase().includes(q));
      list.innerHTML = items.map(c => collectionRow(c, true, picked.has(c.address))).join('') || `<div class="empty">—</div>`;
      list.querySelectorAll('[data-col]').forEach(b => b.onclick = () => {
        const c = state.collections.find(x => x.address === b.dataset.col);
        if (picked.has(c.address)) picked.delete(c.address);
        else if (picked.size >= 5) { toast(t('catalog.max_collections'), true); return; }
        else picked.set(c.address, { address: c.address, name: c.name });
        haptic(); b.querySelector('.check').classList.toggle('on', picked.has(c.address));
      });
    };
    $('#col-q', sheet).oninput = draw;
    draw();
    $('#col-reset', sheet).onclick = () => { picked.clear(); draw(); };
    $('#col-apply', sheet).onclick = () => {
      state.filters.collections = [...picked.values()];
      if (state.filters.collections.length !== 1) state.filters.model = '';
      close(); applyFilters();
    };
  });
}

// Pictures for the filter pickers. Model/Symbol art comes from the public gift dataset (cdn.changes.tg);
// backdrop colours come from the server (/api/attributes → backdrop_colors). Everything has a fallback.
const GIFT_CDN = 'https://cdn.changes.tg/gifts';
// Marketapp collections are plural ("Light Swords", "Swiss Watches", "Jelly Bunnies"); gift art uses the singular name.
function giftName(collection) {
  const words = String(collection || '').trim().split(/\s+/);
  let last = words.pop() || '';
  if (last.length > 4 && /ies$/i.test(last)) last = last.slice(0, -3) + 'y';
  else if (last.length > 4 && /(ches|shes|sses|xes|zes)$/i.test(last)) last = last.slice(0, -2);
  else if (last.length > 3 && /s$/i.test(last) && !/ss$/i.test(last)) last = last.slice(0, -1);
  return [...words, last].join(' ');
}
function hashHue(text) { let h = 0; for (const c of text || '') h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; }
// Fallback when the colour list is unreachable: guess from colour words in the backdrop name ("Ice Blue", "Mint Green").
const COLOR_WORDS = [['black', '#3a3a3e', '#141416'], ['onyx', '#3a3a3e', '#141416'], ['white', '#e9edf2', '#a9b0ba'], ['ivory', '#efe6cf', '#b9ab86'],
  ['silver', '#c4ccd6', '#7f8a98'], ['gray', '#9aa1ab', '#5b626c'], ['grey', '#9aa1ab', '#5b626c'], ['navy', '#3b5c8c', '#1f3152'],
  ['ice', '#bfe3f5', '#6aa8c9'], ['sky', '#7cc4f0', '#3b84b8'], ['blue', '#4a90e2', '#22508f'], ['cyan', '#4fd1e0', '#1f8a99'],
  ['teal', '#3fb6a8', '#1d6e66'], ['turquoise', '#46cfc0', '#1f857a'], ['mint', '#8fe0b8', '#3f9a74'], ['emerald', '#3fbf7f', '#1c7048'],
  ['green', '#5cbf5c', '#2b6e2b'], ['lime', '#b5e05a', '#6f9a22'], ['olive', '#a7a85a', '#5f6029'], ['jade', '#4fb38a', '#25694f'],
  ['gold', '#f1c75a', '#a8781c'], ['yellow', '#f5d94e', '#b0961c'], ['amber', '#f2b24a', '#a9681a'], ['orange', '#f39a4a', '#b0561a'],
  ['carrot', '#f39a4a', '#b0561a'], ['caramel', '#d9a066', '#8f5b2b'], ['brown', '#a87956', '#5e3d26'], ['chocolate', '#8b5a3c', '#4a2c1b'],
  ['coffee', '#9c6b4a', '#553521'], ['red', '#e25b5b', '#8f2424'], ['crimson', '#d6404f', '#7a1520'], ['ruby', '#d0405a', '#7a1428'],
  ['rose', '#e88aa6', '#a0465f'], ['pink', '#f29ac1', '#b04f7c'], ['coral', '#f58b78', '#b04a39'], ['peach', '#f6b69a', '#b9705a'],
  ['purple', '#9b6ce0', '#55309a'], ['violet', '#9b6ce0', '#55309a'], ['lavender', '#b9a4ec', '#6f5aa8'], ['lilac', '#c3a2e6', '#7a5aa0'],
  ['plum', '#9a5a8c', '#55284c'], ['indigo', '#6a6fe0', '#33379a'], ['midnight', '#3a4a7a', '#151d38'], ['sapphire', '#3f6fd6', '#1c3a85']];
function guessBackdrop(name) {
  const n = (name || '').toLowerCase();
  const hit = COLOR_WORDS.find(([w]) => n.includes(w));
  if (hit) return [hit[1], hit[2]];
  const h = hashHue(name);
  return [`hsl(${h} 55% 58%)`, `hsl(${h} 60% 32%)`];
}
// "0.1%" style like gift lists: one decimal from 1% up, two below 1% (trailing zeros dropped)
const fmtPerc = p => { const n = Number(p); if (!n) return ''; const v = n >= 1 ? n.toFixed(1) : n.toFixed(2); return v.replace(/\.?0+$/, ''); };
function traitThumb(trait, value, collection, colors) {
  if (trait === 'backdrop') {
    const c = colors?.[value] || guessBackdrop(value);
    const bg = `radial-gradient(circle at 35% 30%, ${c[0]}, ${c[1]})`;
    return `<span class="opt-thumb swatch" style="background:${bg}"></span>`;
  }
  if (!collection) return `<span class="opt-thumb letter">${esc((value || '?')[0])}</span>`;
  const kind = trait === 'model' ? 'models' : 'patterns';
  const src = `${GIFT_CDN}/${kind}/${encodeURIComponent(giftName(collection))}/png/${encodeURIComponent(value)}.png`;
  return `<span class="opt-thumb ${trait}"><img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer"
    onerror="this.parentNode.classList.add('letter');this.parentNode.textContent='${esc((value || '?')[0]).replace(/'/g, '')}'"></span>`;
}

function filtersSheet(focus) {
  const f = { ...state.filters };
  const one = f.collections.length === 1 ? f.collections[0].address : '';
  const oneName = f.collections.length === 1 ? f.collections[0].name : '';
  let colors = {};
  const html = `<h3 class="left-title">${esc(t('catalog.filters_btn'))}</h3>
    <div class="f-title">${esc(t('catalog.price'))}</div>
    <div class="pair"><input class="input" id="p-min" inputmode="numeric" placeholder="${esc(t('catalog.from'))}" value="${esc(f.price_min)}">
      <input class="input" id="p-max" inputmode="numeric" placeholder="${esc(t('catalog.to'))}" value="${esc(f.price_max)}"></div>
    <div class="f-title">${esc(t('catalog.item_id'))}</div>
    <div class="pair"><input class="input" id="n-min" inputmode="numeric" placeholder="${esc(t('catalog.from'))}" value="${esc(f.num_min)}">
      <input class="input" id="n-max" inputmode="numeric" placeholder="${esc(t('catalog.to'))}" value="${esc(f.num_max)}"></div>
    <div class="f-title">${esc(t('catalog.attributes'))}</div>
    <div class="search">${icons.search}<input id="a-q" placeholder="${esc(t('catalog.search_attr'))}"></div>
    ${one ? '' : `<p class="note" style="margin-top:0">${esc(t('catalog.model_hint'))}</p>`}
    <div id="attr-groups"><div class="skeleton" style="height:56px"></div></div>
    <div class="sheet-footer"><button class="btn secondary" id="f-reset">${esc(t('catalog.reset'))}</button><button class="btn" id="f-apply">${esc(t('catalog.apply'))}</button></div>`;
  openSheet(html, async (sheet, close) => {
    const box = $('#attr-groups', sheet);
    let groups = [];
    const open = new Set(typeof focus === 'string' ? [focus] : []);
    const draw = () => {
      const q = $('#a-q', sheet).value.trim().toLowerCase();
      box.innerHTML = groups.map(g => {
        const values = g.values.filter(v => !q || v.value.toLowerCase().includes(q));
        const expanded = open.has(g.trait) || (q && values.length);
        const label = t(`gift.${g.trait}`);
        return `<div class="acc"><button class="acc-head" data-acc="${g.trait}"><b>${esc(label)}${f[g.trait] ? ` · <span class="accent">${esc(f[g.trait])}</span>` : ''}</b>
          <span class="muted">${g.values.length} ${expanded ? '▴' : '▾'}</span></button>
          ${expanded ? `<div class="acc-body">${values.slice(0, 200).map(v => `<button class="opt ${f[g.trait] === v.value ? 'on' : ''}" data-trait="${g.trait}" data-val="${esc(v.value)}">
            <span class="radio"></span>${traitThumb(g.trait, v.value, oneName, colors)}<span class="grow">${esc(v.value)}</span>
            ${v.perc ? `<em class="opt-perc">${esc(fmtPerc(v.perc))}%</em>` : ''}<span class="opt-count">${v.count || ''}</span></button>`).join('')}</div>` : ''}</div>`;
      }).join('');
      box.querySelectorAll('[data-acc]').forEach(b => b.onclick = () => { open.has(b.dataset.acc) ? open.delete(b.dataset.acc) : open.add(b.dataset.acc); draw(); });
      box.querySelectorAll('[data-trait]').forEach(b => b.onclick = () => {
        const { trait, val } = b.dataset; f[trait] = f[trait] === val ? '' : val; haptic(); draw();
      });
    };
    $('#a-q', sheet).oninput = draw;
    try { const r = await api.attributes(one); groups = r.attributes; colors = r.backdrop_colors || {}; } catch { box.innerHTML = `<p class="note">${esc(t('catalog.error'))}</p>`; }
    if (groups.length) draw();
    const num = id => $(id, sheet).value.replace(/[^\d]/g, '');
    $('#f-reset', sheet).onclick = () => {
      Object.assign(state.filters, { model: '', backdrop: '', symbol: '', price_min: '', price_max: '', num_min: '', num_max: '' });
      close(); applyFilters();
    };
    $('#f-apply', sheet).onclick = () => {
      Object.assign(state.filters, { model: f.model, backdrop: f.backdrop, symbol: f.symbol,
        price_min: num('#p-min'), price_max: num('#p-max'), num_min: num('#n-min'), num_max: num('#n-max') });
      close(); applyFilters();
    };
  });
}

// One trait as a dropdown-like sheet (Model / Fon / Belgi pills): tap a value → applied at once.
function traitSheet(trait) {
  const f = state.filters;
  const one = f.collections.length === 1 ? f.collections[0].address : '';
  const oneName = f.collections.length === 1 ? f.collections[0].name : '';
  if (trait === 'model' && !one) {          // models only exist inside one collection
    toast(t('catalog.model_hint'));
    collectionsSheet();
    return;
  }
  const label = t(`gift.${trait}`);
  const html = `<h3 class="left-title">${esc(label)}${oneName ? ` <small class="muted" style="font-size:14px;font-weight:600">· ${esc(oneName)}</small>` : ''}</h3>
    <div class="search">${icons.search}<input id="t-q" placeholder="${esc(t('catalog.search_attr'))}"></div>
    <div id="t-list" class="acc-body t-list"><div class="skeleton" style="height:56px"></div><div class="skeleton mt" style="height:56px"></div></div>
    ${f[trait] ? `<div class="sheet-footer"><button class="btn secondary" id="t-clear">${esc(t('catalog.reset'))}</button></div>` : ''}`;
  openSheet(html, async (sheet, close) => {
    const box = $('#t-list', sheet);
    let values = [], colors = {};
    const pick = val => { state.filters[trait] = state.filters[trait] === val ? '' : val; haptic(); close(); applyFilters(); };
    const draw = () => {
      const q = $('#t-q', sheet).value.trim().toLowerCase();
      const list = values.filter(v => !q || v.value.toLowerCase().includes(q));
      box.innerHTML = list.length ? list.slice(0, 300).map(v => `<button class="opt ${f[trait] === v.value ? 'on' : ''}" data-val="${esc(v.value)}">
        <span class="radio"></span>${traitThumb(trait, v.value, oneName, colors)}<span class="grow">${esc(v.value)}</span>
        ${v.perc ? `<em class="opt-perc">${esc(fmtPerc(v.perc))}%</em>` : ''}<span class="opt-count">${v.count || ''}</span></button>`).join('')
        : `<p class="note center">${esc(t('catalog.no_results'))}</p>`;
      box.querySelectorAll('[data-val]').forEach(b => b.onclick = () => pick(b.dataset.val));
    };
    $('#t-q', sheet).oninput = draw;
    $('#t-clear', sheet)?.addEventListener('click', () => { state.filters[trait] = ''; close(); applyFilters(); });
    try {
      const r = await api.attributes(one);
      values = (r.attributes.find(g => g.trait === trait) || {}).values || [];
      colors = r.backdrop_colors || {};
      draw();
    } catch { box.innerHTML = `<p class="note">${esc(t('catalog.error'))}</p>`; }
  });
}

function sortSheet() {
  const html = `<h3>${esc(t('catalog.sort_btn'))}</h3><div class="mt">${SORTS.map(([v, k]) =>
    `<button class="radio-row ${state.sort === v ? 'active' : ''}" data-sort="${v}"><span class="radio"></span><div><b>${esc(t(k))}</b></div></button>`).join('')}</div>`;
  openSheet(html, (sheet, close) => {
    sheet.querySelectorAll('[data-sort]').forEach(b => b.onclick = () => {
      state.sort = b.dataset.sort; haptic(); close();
      if (state.category !== 'gift') { state.other = null; render(); } else applyFilters();
    });
  });
}

// ------------------------------------------------------------------ price breakdown ("Ijara × kun" + "Xizmat haqi")
function breakdown(perDay, days, fee, total, add = 0, discount = 0, ownerOff = 0, ownerPct = 0) {
  return `<div class="card breakdown" style="padding:6px 16px">
    <div class="kv"><span>${esc(t('price.rent', { per: money(perDay), days }))}</span><b>${money(perDay * days)}</b></div>
    ${ownerOff ? `<div class="kv disc"><span>${esc(t('price.owner_discount', { pct: ownerPct ? `−${ownerPct}%` : '' }))}</span><b>−${money(ownerOff)}</b></div>` : ''}
    ${fee ? `<div class="kv"><span>${esc(t('price.fee'))}</span><b>${money(fee)}</b></div>` : ''}
    ${add ? `<div class="kv"><span>${esc(t('price.unique'))}</span><b>+${money(add)}</b></div>` : ''}
    ${discount ? `<div class="kv disc"><span>${esc(t('x.discount'))}</span><b>−${money(discount)}</b></div>` : ''}
    <div class="kv"><span><b style="color:var(--text)">${esc(t('price.total'))}</b></span><b style="font-size:17px">${money(total)}</b></div></div>`;
}

// ------------------------------------------------------------------ animated gifts (Lottie from Fragment)
// The static .webp is shown at once; the animation (model only, transparent) is drawn over the gift's backdrop
// gradient and fades in when ready. Fragment's animation is the full picture (backdrop + pattern + model). If anything fails, the static picture simply stays.
let lottieLoading = null;
function loadLottie() {
  if (window.lottie) return Promise.resolve(window.lottie);
  return lottieLoading || (lottieLoading = new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = '/static/js/vendor/lottie_light.min.js?v=5.12.2';
    s.onload = () => (window.lottie ? ok(window.lottie) : fail());
    s.onerror = () => { lottieLoading = null; fail(); };
    document.head.appendChild(s);
  }));
}

function animKey(image) {
  const url = Array.isArray(image) ? image[0] : image;
  const m = /nft\.fragment\.com\/gift\/([a-z0-9]+-\d+)\.webp/.exec(url || '');
  return m ? m[1] : null;
}

async function animateHero(hero, image, colors) {
  const key = animKey(image);
  if (!key || !hero || hero.querySelector('.gift-anim')) return;
  let data, lib;
  try {
    [lib, data] = await Promise.all([loadLottie(), fetch(`/api/gift-anim/${key}`).then(r => (r.ok ? r.json() : null))]);
  } catch { return; }
  if (!data || !hero.isConnected || hero.querySelector('.gift-anim')) return;
  const box = document.createElement('div');
  box.className = 'gift-anim';
  if (Array.isArray(colors) && colors[0]) box.style.background = `radial-gradient(circle at 50% 46%, ${colors[0]} 0%, ${colors[1] || colors[0]} 78%)`;
  else {
    const src = hero.querySelector('img')?.src;
    if (src) { const bg = document.createElement('i'); bg.className = 'ga-blur'; bg.style.backgroundImage = `url("${src}")`; box.appendChild(bg); }
  }
  const stage = document.createElement('div');
  stage.className = 'ga-stage';
  box.appendChild(stage);
  hero.insertBefore(box, hero.querySelector('.gd-title'));
  let anim;
  try {
    anim = lib.loadAnimation({ container: stage, renderer: 'svg', loop: true, autoplay: true, animationData: data,
      rendererSettings: { preserveAspectRatio: 'xMidYMid slice' } });
  } catch { box.remove(); return; }
  // With inline data lottie may finish loading inside loadAnimation(), before a 'DOMLoaded' listener exists —
  // so reveal on whichever comes first: already loaded, DOMLoaded, first frame, or a short timeout.
  let shown = false;
  const show = () => {
    if (shown || !box.isConnected) return;
    shown = true;
    box.classList.add('on');
    hero.classList.add('animated');
    anim.play();
  };
  if (anim.isLoaded) requestAnimationFrame(show);
  anim.addEventListener('DOMLoaded', show);
  anim.addEventListener('enterFrame', show);
  setTimeout(show, 600);
  anim.addEventListener('data_failed', () => { box.remove(); hero.classList.remove('animated'); });
  hero.onclick = () => { if (shown) anim.goToAndPlay(0, true); };   // tap → play again from the start
  // stop the animation loop once the sheet is closed
  const watch = setInterval(() => { if (!box.isConnected) { clearInterval(watch); anim.destroy(); } }, 1500);
}

// ------------------------------------------------------------------ gift sheet
// «Instruksiya»: the channel post with the how-to video for renting a gift / a username (set in the admin panel)
function guideBtn(category) {
  const v = state.me?.app?.guide_video || {};
  const url = category === 'username' ? v.username : (!category || category === 'gift') ? v.gift : '';
  if (!url) return '';
  return `<button class="guide-video" data-guide="${esc(url)}">${icons.play}<span><b>${esc(t('gift.guide_btn'))}</b><small>${esc(t('gift.guide_hint'))}</small></span>${icons.chevronRight}</button>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-guide]');
  if (!b) return;
  haptic();
  const url = b.dataset.guide;
  if (tg?.openTelegramLink && url.startsWith('https://t.me/')) tg.openTelegramLink(url); else openLink(url);
});

function giftSheet(g) {
  let days = Math.max(g.min_days, Math.min(g.max_days, 1));
  const attrs = [['model', g.model], ['symbol', g.symbol], ['backdrop', g.backdrop]].filter(([, v]) => v);
  const other = g.category && g.category !== 'gift';
  const title = !other && g.collection && g.number ? [g.collection, `#${g.number}`] : [g.name, ''];
  const perDay = g.per_day_uzs != null ? Number(g.per_day_uzs).toLocaleString('ru-RU').replace(/,/g, ' ') : '—';
  const html = `
    <div class="gd-card">
      <div class="gift-hero">${other ? nameTile(g) : giftImage(g.image, g.name)}
        <div class="gd-title"><h3>${esc(title[0])}</h3>${title[1] ? `<span>${esc(title[1])}</span>` : ''}</div></div>
      <div class="attr-table">
        ${attrs.map(([k, v]) => `<div class="attr-row"><span>${esc(t(`gift.${k}`))}</span><b>${esc(v)}<em class="pct rar loading" data-tr="${k}">…</em></b></div>`).join('')}
        <div class="attr-row"><span>${esc(t('ui.price_day'))}</span><b>${esc(perDay)} <em class="pct">${esc(t('common.sum'))}</em></b></div>
        <div class="attr-row"><span>${esc(t('gift.duration'))}</span><b><em class="pct">${esc(t('gift.limits', { min: g.min_days, max: g.max_days }))}</em></b></div>
        ${g.discount ? `<div class="attr-row"><span>${esc(t('gift.discount'))}</span><b><em class="pct disc-pct">${esc(t('gift.discount_val', { pct: g.discount }))}</em></b></div>` : ''}
      </div>
      <div class="gd-actions">
        <button id="gd-share">${flat.share}<span>${esc(t('ui.share'))}</span></button>
        <button id="gd-cart" class="${inCart(g.address) ? 'on' : ''}">${flat.basket}<span>${esc(t(inCart(g.address) ? 'ui.in_cart' : 'ui.to_cart'))}</span></button>
        ${other ? '' : `<button id="gd-fav" class="fav ${isFav(g.address) ? 'on' : ''}">${icons.heart}<span>${esc(t('x.favorites'))}</span></button>`}
        <button id="gd-preview">${flat.eye || icons.eye || icons.user}<span>${esc(t('pv.btn'))}</span></button>
      </div>
    </div>
    <div class="card" style="padding:14px">
      <div class="stepper"><button id="minus">−</button><div class="val"><b id="days"></b><span>${esc(t('gift.days'))}</span></div><button id="plus">+</button></div>
      <div class="chips mt" id="quick" style="margin-bottom:0"></div>
    </div>
    <div class="promo-box mt" id="promo-box"><button class="promo-open" id="promo-open">${icons.tag}<span>${esc(t('x.promo'))}</span></button></div>
    <div class="mt" id="bd"></div><p class="note center" id="ton" style="margin-top:6px"></p>
    ${g.sellable ? `<p class="note center sellable-note">${esc(t('gift.sellable'))}</p>` : ''}
    ${guideBtn(g.category || 'gift')}
    <p class="note center">${esc(other ? t('catalog.other_hint') : t('gift.how'))}</p>
    <div class="sticky-cta"><button class="btn" id="rent">${esc(t('gift.rent'))}</button></div>`;
  api.track('view');                      // conversion funnel: a gift was opened
  openSheet(html, (sheet, close) => {
    sheet.classList.add('gift-sheet');
    $('#gd-preview', sheet).onclick = () => { haptic(); profilePreview(g); };
    // rarity of each trait in the collection (Marketapp collection attributes, cached on the server)
    const hero = $('.gift-hero', sheet);
    if (attrs.length && !other) {
      api.traits(g.address).then(r => {
        animateHero(hero, g.image, r.backdrop_colors);
        (r.traits || []).forEach(x => {
          const chip = sheet.querySelector(`[data-tr="${x.trait}"]`);
          if (!chip) return;
          if (x.perc) { chip.textContent = `${x.perc}%`; chip.classList.remove('loading'); } else chip.remove();
        });
        sheet.querySelectorAll('.rar.loading').forEach(c => c.remove());
      }).catch(() => { sheet.querySelectorAll('.rar').forEach(c => c.remove()); animateHero(hero, g.image, null); });
    } else if (!other) animateHero(hero, g.image, null);
    sheet.parentElement.classList.add('gift-ov');   // see-through backdrop: the gift floats over the blurred app
    let seq = 0;
    let promo = null;                                // {code, discount_uzs}
    $('#gd-fav', sheet)?.addEventListener('click', e => toggleFav(g, e.currentTarget));
    const promoUi = () => {
      const box = $('#promo-box', sheet);
      if (promo) {
        box.innerHTML = `<div class="promo-on">${icons.tag}<span>${esc(t('x.promo_ok', { amount: money(promo.discount_uzs) }))}</span><b>${esc(promo.code)}</b>
          <button id="promo-del">${esc(t('x.promo_remove'))}</button></div>`;
        $('#promo-del', box).onclick = () => { promo = null; promoUi(); update(); };
        return;
      }
      box.innerHTML = `<button class="promo-open" id="promo-open">${icons.tag}<span>${esc(t('x.promo'))}</span></button>`;
      $('#promo-open', box).onclick = () => {
        box.innerHTML = `<div class="promo-form"><input id="promo-in" maxlength="24" autocapitalize="characters" placeholder="${esc(t('x.promo_ph'))}">
          <button class="btn" id="promo-go">${esc(t('x.promo_apply'))}</button></div>`;
        const input = $('#promo-in', box); input.focus();
        const go = async () => {
          const code = input.value.trim();
          if (!code) return;
          $('#promo-go', box).disabled = true;
          try { promo = await api.promoCheck(code, g.address, days); haptic('medium'); promoUi(); update(); }
          catch (err) { toast(errText(err), true); $('#promo-go', box).disabled = false; }
        };
        $('#promo-go', box).onclick = go;
        input.onkeydown = ev => { if (ev.key === 'Enter') go(); };
      };
    };
    $('#gd-share', sheet).onclick = () => {
      const bot = state.me?.app?.bot_username;
      const url = bot ? `https://t.me/${bot}?${state.me?.app?.bot_main_app ? 'startapp' : 'start'}=g_${g.address}` : location.href;
      const share = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(`${t('ui.share_text')}: ${g.name}`)}`;
      if (tg?.openTelegramLink && bot) tg.openTelegramLink(share); else copy(url);
    };
    $('#gd-cart', sheet).onclick = e => {
      toggleCart(g);
      const b = e.currentTarget; b.classList.toggle('on', inCart(g.address));
      $('span', b).textContent = t(inCart(g.address) ? 'ui.in_cart' : 'ui.to_cart');
    };
    const quick = [1, 3, 7, 14, 30].filter(d => d >= g.min_days && d <= g.max_days);
    let total = null;
    const update = async () => {
      total = null;
      $('#days', sheet).textContent = days;
      $('#minus', sheet).disabled = days <= g.min_days;
      $('#plus', sheet).disabled = days >= g.max_days;
      $('#quick', sheet).innerHTML = quick.map(d => `<button class="chip ${d === days ? 'active' : ''}" data-d="${d}">${d} ${esc(t('common.days'))}</button>`).join('');
      sheet.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { days = Number(b.dataset.d); haptic(); update(); });
      if (g.per_day_uzs != null) $('#bd', sheet).innerHTML = breakdown(g.per_day_uzs, days, g.service_fee_uzs || 0, g.per_day_uzs * days + (g.service_fee_uzs || 0));
      const mine = ++seq;
      try {
        const q = await api.quote(g.address, days);
        if (promo) promo = await api.promoCheck(promo.code, g.address, days).catch(() => promo);
        if (mine !== seq) return;
        const off = promo ? promo.discount_uzs : 0;
        $('#bd', sheet).innerHTML = breakdown(q.per_day_uzs, q.days, q.service_fee_uzs || 0, q.amount_uzs - off, 0, off,
          q.rent_discount_uzs || 0, q.rent_discount_percent || 0);
        if (promo) promoUi();
        $('#ton', sheet).textContent = '';
        total = q.amount_uzs - off;
        $('#rent', sheet).textContent = t('ui.rent_for', { price: money(total) });
        $('#rent', sheet).disabled = false;
      } catch (e) {
        if (mine !== seq) return;
        $('#ton', sheet).textContent = errText(e);
        if (e.code === 'gift_unavailable') $('#rent', sheet).disabled = true;
      }
    };
    $('#minus', sheet).onclick = () => { if (days > g.min_days) { days--; haptic(); update(); } };
    $('#plus', sheet).onclick = () => { if (days < g.max_days) { days++; haptic(); update(); } };
    $('#rent', sheet).onclick = async e => {
      e.target.disabled = true;
      try {
        if (total != null) {
          // not enough on the balance → straight to top-up with the missing amount, no unpaid order left behind
          const bal = Number((await api.balance().catch(() => null))?.balance_uzs ?? state.me?.user?.balance_uzs ?? 0);
          if (state.me?.user) state.me.user.balance_uzs = bal;
          if (bal < total) {
            haptic('heavy'); close();
            toast(t('wallet.need_more', { amount: money(total - bal) }), true);
            openView('balance', { need: total - bal });
            return;
          }
        }
        const order = await api.createOrder(g.address, days, promo?.code || '');
        // one tap: the balance covers it, so pay right away instead of a second «Balansdan to'lash» tap
        if (total != null && Number(state.me?.user?.balance_uzs || 0) >= total) {
          try { await api.payBalance(order.id); state.me = await api.me().catch(() => state.me); toast(t('pv.paid')); }
          catch (err) {
            if (err.code === 'gift_unavailable') {   // someone else just took it: nothing was charged
              haptic('heavy'); close(); toast(t('error.gift_taken_now'), true); state.orders = null; return;
            }
            /* otherwise the order page still offers every way to pay */
          }
        }
        haptic('medium'); close(); state.orders = null; openOrder(order.id);
      } catch (err) { toast(errText(err), true); e.target.disabled = false; }
    };
    promoUi();
    update();
  });
}

// ------------------------------------------------------------------ 🔔 notifications / ❤️ favorites
function ago(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return t('x.just_now');
    return dateTime(iso);
}

async function noticesView(view) {
  view.innerHTML = `<div class="skeleton" style="height:70px"></div><div class="skeleton mt" style="height:70px"></div>`;
  let data;
  try { data = await api.notices(); } catch (e) { view.innerHTML = `<div class="empty">${esc(errText(e))}</div>`; return; }
  if (state.view?.name !== 'notices') return;
  view.innerHTML = data.items.length ? `<div class="notices">${data.items.map(n => `
    <button class="notice ${n.read ? '' : 'unread'}" ${n.order_id ? `data-order="${n.order_id}"` : n.tab ? `data-tab="${esc(n.tab)}"` : ''}>
      <i>${icons.bell}</i><div><p>${esc(n.text).replace(/\n/g, '<br>')}</p><small>${esc(ago(n.at))}</small></div></button>`).join('')}</div>`
    : `<div class="empty"><div class="hero-art">${art.giftBox}</div>${esc(t('x.bell_empty'))}</div>`;
  view.querySelectorAll('[data-order]').forEach(b => b.onclick = () => openOrder(b.dataset.order));
  view.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
    const tab = b.dataset.tab;
    if (tab === 'favorites') openView('favorites'); else if (tab === 'balance') openView('balance'); else { if (tab !== 'stars') state.invSeg = 'history'; switchTab(tab === 'stars' ? 'stars' : 'rentals'); }
  });
  if (data.unread) {
    api.noticesRead().catch(() => {});
    if (state.me) { state.me.unread = 0; renderTopbar(); }
  }
}

async function favoritesView(view) {
  view.innerHTML = `<div class="grid">${'<div class="skeleton" style="height:210px"></div>'.repeat(4)}</div>`;
  let data;
  try { data = await api.favorites(); } catch (e) { view.innerHTML = `<div class="empty">${esc(errText(e))}</div>`; return; }
  if (state.view?.name !== 'favorites') return;
  if (!data.items.length) { view.innerHTML = `<div class="empty"><div class="hero-art">${art.giftBox}</div>${esc(t('x.fav_empty'))}</div>`; return; }
  view.innerHTML = `<div class="grid">${data.items.map(g => `<div class="fav-wrap ${g.available ? '' : 'gone'}">${giftCard(g)}
    ${g.available ? '' : `<span class="fav-gone">${esc(t('x.fav_gone'))}</span>`}</div>`).join('')}</div>`;
  view.querySelectorAll('[data-gift]').forEach(b => b.onclick = () => {
    const g = data.items.find(x => x.address === b.dataset.gift);
    if (!g) return;
    if (g.available) giftSheet(g); else rerent({ nft_address: g.address });
  });
  bindCartButtons(view, () => data.items.filter(x => x.available));
}

// expired/cancelled rental → open the same gift again (if it is still for rent)
async function rerent(o, btn) {
  if (btn) btn.disabled = true;
  try { giftSheet(await api.gift(o.nft_address)); }
  catch (e) { toast(e.code === 'gift_unavailable' || e.code === 'listing_stale' ? t('x.rerent_gone') : errText(e), true); }
  if (btn) btn.disabled = false;
}

export function isFav(address) { return (state.me?.favorites || []).includes(address); }

export async function toggleFav(g, btn) {
  const on = isFav(g.address);
  try {
    if (on) await api.favDel(g.address); else await api.favAdd(g.address);
    const list = state.me.favorites || (state.me.favorites = []);
    if (on) list.splice(list.indexOf(g.address), 1); else list.push(g.address);
    haptic(on ? 'light' : 'medium');
    toast(t(on ? 'x.fav_removed' : 'x.fav_added'));
    if (btn) btn.classList.toggle('on', !on);
  } catch (e) { toast(errText(e), true); }
}

// ------------------------------------------------------------------ order page
const STEP_OF = { awaiting_payment: 0, payment_review: 1, paid: 2, renting: 2, awaiting_link: 3, connecting: 3, connect_signing: 3, active: 4, expired: 5, extended: 5 };

function stepsHtml(status, kind = 'rent') {
  const now = STEP_OF[status];
  if (now === undefined) return '';
  const names = kind === 'extend' ? ['payment', 'review', 'rent'] : ['payment', 'review', 'rent', 'fragment', 'active'];
  if (kind === 'extend' && now >= 5) return `<div class="steps">${names.map((n) => `<div class="step done" style="width:33%"><i>${icons.check.replace('<svg', '<svg width="14" height="14"')}</i>${esc(t(`steps.${n}`))}</div>`).join('')}</div>`;
  return `<div class="steps">${names.map((n, i) => {
    const cls = i < now || now === 5 ? 'done' : i === now ? 'now' : '';
    return `<div class="step ${cls}"><i>${cls === 'done' ? icons.check.replace('<svg', '<svg width="14" height="14"') : i + 1}</i>${esc(t(`steps.${n}`))}</div>`;
  }).join('')}</div>`;
}

// "Transfer exactly this amount" box: big amount with the +N tag highlighted, why it matters, auto-confirm line.
export function exactBox(amount, add) {
  const fmtN = n => Number(n).toLocaleString('ru-RU').replace(/,/g, ' ');
  const base = amount - (add || 0);
  const str = fmtN(amount), tail = add ? String(add).length : 0;   // highlight the last digits of the exact amount
  const auto = state.me?.app?.auto_payments;
  return `<div class="exact-box">
    <div class="ex-head">${flat.alert}<b>${esc(t('pay.exact_title'))}</b></div>
    <div class="ex-sum">${tail ? `${esc(str.slice(0, -tail))}<em>${esc(str.slice(-tail))}</em>` : esc(str)}<span>${esc(t('common.sum'))}</span></div>
    ${add ? `<p class="ex-why">${t('pay.exact_why', { add: esc(String(add)) })}</p>
      <p class="ex-bad">${flat.minus}${esc(t('pay.exact_bad', { round: money(base) }))}</p>` : `<p class="ex-why">${esc(t('pay.exact_plain'))}</p>`}
  </div>
  <div class="ex-auto ${auto ? '' : 'manual'}">${auto ? flat.check : flat.clock}<span>${esc(t(auto ? 'pay.auto_line' : 'pay.manual_line'))}</span></div>`;
}

function waiting(text) { return `<div class="card"><div class="waiting"><div class="spinner"></div><p>${esc(text)}</p></div></div>`; }

function paymentCard(o) {
  const card = state.me?.card || {};
  const bal = Number(state.me?.user?.balance_uzs || 0), price = o.amount_uzs - (o.unique_add_uzs || 0);
  const balanceBox = `<div class="card pay-balance"><div class="kv" style="padding-top:0"><span>${esc(t('stars.your_balance'))}</span><b>${money(bal)}</b></div>
    ${bal >= price ? `<button class="btn green mt" id="pay-balance">${esc(t('wallet.pay_balance', { amount: money(price) }))}</button>`
      : `<p class="note warn">${esc(t('wallet.low', { amount: money(bal) }))}</p><button class="btn secondary" id="go-topup">${esc(t('wallet.topup'))}</button>`}
    ${bal >= price ? '' : `<div class="or-line"><span>${esc(t('wallet.or_card'))}</span></div>`}</div>`;
  if (!card.number) return balanceBox + `<div class="card"><p class="note warn" style="margin:0">${esc(t('pay.no_card'))}</p></div>`;
  const wrap = html => (bal >= price ? `<details class="alt-way mt"><summary>${esc(t('wallet.or_card'))}</summary>${html}</details>` : html);
  return balanceBox + wrap(`<div class="card">
    <div class="timer-label">${esc(t('pay.time_left'))}</div>
    <div class="timer" data-until="${esc(o.payment_expires_at)}">--:--</div>
    <div class="section-title" style="margin-top:12px">${esc(t('pay.title'))}</div>
    <div class="copy-line"><div><div class="label">${esc(t('pay.amount'))}</div><div class="value">${money(o.amount_uzs)}</div></div>
      <button class="copy-btn" data-copy="${o.amount_uzs}">${esc(t('common.copy'))}</button></div>
    <div class="copy-line"><div><div class="label">${esc(t('pay.card'))}</div><div class="value">${esc(card.number)}</div></div>
      <button class="copy-btn" data-copy="${esc(card.number.replace(/\s/g, ''))}">${esc(t('common.copy'))}</button></div>
    ${card.holder ? `<div class="kv mt"><span>${esc(t('pay.holder'))}</span><b>${esc(card.holder)}</b></div>` : ''}
    ${card.bank ? `<div class="kv"><span>${esc(t('pay.bank'))}</span><b>${esc(card.bank)}</b></div>` : ''}
    ${exactBox(o.amount_uzs, o.unique_add_uzs || 0)}
    <div class="waiting"><div class="spinner"></div><p>${esc(t('wallet.waiting'))}</p></div></div>`)
    + `<button class="btn ghost mt" id="cancel">${esc(t('pay.cancel'))}</button>`;
}

// Fragment "Connect TON" way, as a picture guide: every step shows the screen and rings the button to press.
const RING = (x, y, rx, ry) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="none" stroke="#ffc24d" stroke-width="2" stroke-dasharray="4 3"/>`;
const FG_HEAD = (button, w) => `<rect x="1" y="1" width="298" height="128" rx="16" fill="#1a2128" stroke="#2c3742"/>
  <rect x="12" y="10" width="276" height="18" rx="9" fill="#10161c"/><text x="150" y="23" fill="#8e96a4" font-size="9.5" text-anchor="middle" font-family="Manrope,Arial">🔒 fragment.com</text>
  <path d="M24 44l7-6 7 6-7 6z" fill="#fff"/><text x="44" y="48" fill="#fff" font-size="11" font-weight="800" letter-spacing="1.5" font-family="Manrope,Arial">FRAGMENT</text>
  <rect x="${286 - w}" y="35" width="${w}" height="22" rx="11" fill="#248bda"/>
  <text x="${286 - w / 2}" y="50" fill="#fff" font-size="10.5" font-weight="800" text-anchor="middle" font-family="Manrope,Arial">${button}</text>
  ${RING(286 - w / 2, 46, w / 2 + 9, 17)}`;
const FG_ART = {
  1: `<svg class="tg-art" viewBox="0 0 300 130" aria-hidden="true">${FG_HEAD('Log in', 58)}
    <rect x="24" y="72" width="170" height="10" rx="5" fill="#2c3742"/><rect x="24" y="90" width="120" height="10" rx="5" fill="#2c3742"/>
    <rect x="24" y="108" width="150" height="10" rx="5" fill="#2c3742"/></svg>`,
  2: `<svg class="tg-art" viewBox="0 0 300 130" aria-hidden="true"><rect x="1" y="1" width="298" height="128" rx="16" fill="#1a2128" stroke="#2c3742"/>
    <text x="150" y="26" fill="#fff" font-size="12" font-weight="800" text-anchor="middle" font-family="Manrope,Arial">Log in to Fragment</text>
    <text x="150" y="42" fill="#8e96a4" font-size="9.5" text-anchor="middle" font-family="Manrope,Arial">Please enter your phone number</text>
    <rect x="50" y="52" width="200" height="26" rx="8" fill="#10161c" stroke="#248bda"/>
    <text x="62" y="69" fill="#fff" font-size="11" font-family="Manrope,Arial">+998 90 123 45 67</text>
    <rect x="100" y="90" width="100" height="26" rx="8" fill="#248bda"/><text x="150" y="107" fill="#fff" font-size="11" font-weight="800" text-anchor="middle" font-family="Manrope,Arial">NEXT</text>
    ${RING(150, 103, 62, 20)}</svg>`,
  4: `<svg class="tg-art" viewBox="0 0 300 130" aria-hidden="true">${FG_HEAD('◆ Connect TON', 104)}
    <rect x="24" y="72" width="170" height="10" rx="5" fill="#2c3742"/><rect x="24" y="90" width="120" height="10" rx="5" fill="#2c3742"/>
    <rect x="24" y="108" width="150" height="10" rx="5" fill="#2c3742"/></svg>`,
  5: `<svg class="tg-art" viewBox="0 0 300 150" aria-hidden="true"><rect x="1" y="1" width="298" height="148" rx="16" fill="#1a2128" stroke="#2c3742"/>
    <text x="150" y="24" fill="#fff" font-size="12" font-weight="800" text-anchor="middle" font-family="Manrope,Arial">Connect your wallet</text>
    <rect x="112" y="34" width="76" height="76" rx="10" fill="#fff"/>
    <g fill="#10161c"><rect x="119" y="41" width="18" height="18" rx="3"/><rect x="163" y="41" width="18" height="18" rx="3"/><rect x="119" y="85" width="18" height="18" rx="3"/>
      <rect x="143" y="45" width="6" height="6"/><rect x="151" y="55" width="6" height="6"/><rect x="143" y="65" width="6" height="6"/><rect x="159" y="67" width="6" height="6"/>
      <rect x="171" y="77" width="6" height="6"/><rect x="147" y="85" width="6" height="6"/><rect x="163" y="93" width="6" height="6"/><rect x="155" y="77" width="6" height="6"/></g>
    <rect x="95" y="118" width="110" height="22" rx="11" fill="#2c3742"/><text x="150" y="133" fill="#fff" font-size="10.5" font-weight="800" text-anchor="middle" font-family="Manrope,Arial">⧉ Copy Link</text>
    ${RING(150, 129, 66, 17)}</svg>`,
};

function linkCard(o, relink = false) {
  const step = (n, extra = '') => `<li><div class="fg-n">${n}</div><div class="fg-body"><p>${esc(t(`fg.s${n}`))}</p>${extra}</div></li>`;
  return `<div class="card fg-card">
    <h3 style="margin:0 0 4px;font-size:18px">${esc(t(relink ? 'active.relink' : 'link.title'))}</h3>
    <p class="note" style="margin-top:0">${esc(t('fg.intro'))}</p>
    <ol class="fg-steps">
      ${step(1, `${FG_ART[1]}<button class="btn secondary" id="open-fragment">${icons.link.replace('<svg', '<svg width="18" height="18"')} ${esc(t('link.open_fragment'))}</button>`)}
      ${step(2, FG_ART[2])}
      ${step(3, TG_CONFIRM_ART)}
      ${step(4, FG_ART[4])}
      ${step(5, `${FG_ART[5]}<p class="note warn fg-tip">⚠️ ${esc(t('fg.s5_tip'))}</p>`)}
      ${step(6, `<div class="fg-paste"><textarea class="input" id="tc-url" rows="3" placeholder="${esc(t('link.placeholder'))}"></textarea>
        <button class="btn secondary" id="tc-paste">📋 ${esc(t('fg.paste'))}</button></div>
        <button class="btn mt" id="send-link">${esc(t('link.send'))}</button>
        <p class="note warn">${esc(t('link.note'))}</p>`)}
      ${step(7)}
    </ol></div>`;
}

function numberCard(o) {
  return `<div class="card"><h3 style="margin:0 0 8px">${esc(t('number.title'))}</h3>
    <div class="copy-line"><div><div class="label">${esc(t('cat.number_one'))}</div><div class="value">${esc(o.nft_name)}</div></div>
      <button class="copy-btn" data-copy="${esc(o.nft_name.replace(/\s/g, ''))}">${esc(t('common.copy'))}</button></div>
    <p class="note">${esc(t('number.text'))}</p>
    <div id="code-box"></div>
    <button class="btn mt" id="get-code">${icons.phone.replace('<svg', '<svg width="18" height="18"')} ${esc(t('number.get'))}</button></div>`;
}

let tgOnVisible = null;   // one visibility listener for the Telegram connect screen (removed in clearTimers)

// Picture of the Telegram service message the customer must confirm ("Login attempt … Confirm / Decline").
const TG_CONFIRM_ART = `<svg class="tg-art" viewBox="0 0 300 118" aria-hidden="true">
  <rect x="1" y="1" width="298" height="116" rx="16" fill="#17212b" stroke="#2b5278"/>
  <circle cx="26" cy="27" r="13" fill="#2b8cff"/><path d="M20 27.5l12-5.2-2.1 11-3.8-2.9-2 1.9.3-3.3 5.6-5-6.9 4.3z" fill="#fff"/>
  <text x="46" y="24" fill="#fff" font-size="12" font-weight="700" font-family="Manrope,Arial">Telegram</text>
  <circle cx="111" cy="20" r="5" fill="#2b8cff"/><path d="m108.6 20 1.6 1.6 3-3.2" stroke="#fff" stroke-width="1.4" fill="none"/>
  <text x="46" y="38" fill="#8e96a4" font-size="9.5" font-family="Manrope,Arial">Login attempt · Fragment</text>
  <rect x="14" y="50" width="272" height="22" rx="6" fill="#1e2c3a"/>
  <text x="24" y="65" fill="#c7d0db" font-size="9.5" font-family="Manrope,Arial">Someone wants to log in to your account…</text>
  <rect x="14" y="80" width="132" height="26" rx="8" fill="#2b8cff"/><text x="80" y="97" fill="#fff" font-size="11" font-weight="800" text-anchor="middle" font-family="Manrope,Arial">Confirm ✓</text>
  <rect x="154" y="80" width="132" height="26" rx="8" fill="#26323f"/><text x="220" y="97" fill="#8e96a4" font-size="11" font-weight="700" text-anchor="middle" font-family="Manrope,Arial">Decline</text>
  <circle cx="80" cy="93" r="22" fill="none" stroke="#ffc24d" stroke-width="2" stroke-dasharray="4 3"/>
</svg>`;

function tgCard(o, again = false) {
  const name = state.me?.user?.tg_display_name;
  const steps = again ? '' : `<ol class="tg-steps">
      <li><i>1</i><span>${esc(t('tgc.step1'))}</span></li>
      <li><i>2</i><span>${esc(t('tgc.step2'))}</span></li>
      <li><i>3</i><span>${esc(t('tgc.step3'))}</span></li></ol>
    ${TG_CONFIRM_ART}
    <p class="note tg-where">${esc(t('tgc.where'))}</p>`;
  return `<div class="card tg-card">
    <h3 style="margin:0 0 6px;font-size:18px">${esc(t(again ? 'tgc.again' : 'tgc.title'))}</h3>
    ${again ? '' : `<p class="note" style="margin-top:0">${esc(t('tgc.text'))}</p>`}
    ${steps}
    ${name ? `<p class="note accent">${esc(t('tgc.connected_as', { name }))}</p>` : ''}
    ${o.tg_error && o.tg_error !== 'wrong_account' ? `<p class="note warn">⚠️ ${esc(t(`error.${o.tg_error}`))}</p>` : ''}
    <div id="tg-box"><button class="btn mt" id="tg-start">${icons.telegram.replace('<svg', '<svg width="19" height="19"')} ${esc(t(again ? 'tgc.again' : 'tgc.btn'))}</button></div>
    ${again ? '' : `<p class="note tg-auto">ℹ️ ${esc(t('tgc.auto'))}</p>`}
  </div>`;
}

// 2nd way (Fragment "Connect TON" link): always visible, not hidden behind a collapsed row.
function method2(o, relink = false) {
  return `<div class="card method2 mt"><div class="m2-head"><span class="m2-badge">2</span><b>${esc(t('tgc.method2'))}</b></div>
    <p class="note" style="margin-top:4px">${esc(t('tgc.alt_hint'))}</p>
    <details class="alt-way fg-way"><summary><span>📖 ${esc(t('fg.open_guide'))}</span></summary>${linkCard(o, relink)}</details></div>`;
}

function bindTg(view, o) {
  const box = $('#tg-box', view);
  if (!box) return;
  let link = null, browserLink = null, started = Date.now(), timer = null, busy = false;
  const stop = () => { clearInterval(timer); state.timers = state.timers.filter(x => x !== timer); timer = null; };
  const done = async () => {
    stop(); haptic('medium');
    try { state.me = await api.me(); } catch { /* keep old profile */ }
    toast(t('tgc.displayed', { account: state.me?.user?.tg_display_name || 'Telegram' }));
    render();
    setTimeout(askReview, 1500);
  };
  const msgFor = status => t(status === 'consumed' ? 'tgc.consumed' : status === 'refresh' ? 'tgc.refresh' : 'tgc.waiting');
  // Android Telegram does not open the login link from inside a Mini App: the bot sends it to the chat as a
  // «✅ Tasdiqlash» button instead (it opens Telegram's own login window), and the Mini App closes.
  const android = tg?.platform === 'android';
  const openLogin = async () => {
    if (!link) return;
    if (!android) { if (tg?.openTelegramLink) tg.openTelegramLink(link); else openLink(link); return; }
    // Android: open it in the phone's browser (the Telegram app itself often ignores t.me/oauth links there)
    // try_browser asks Telegram to use Chrome even when its in-app browser is switched on (ignored by old clients);
    // in Chrome our page then opens the t.me link by itself and Chrome hands it to the Telegram app
    if (browserLink) {
      try { tg.openLink(browserLink, { try_browser: 'chrome', try_instant_view: false }); } catch { openLink(browserLink); }
      return;
    }
    try {
      await api.tgSendLink(o.id, link);
      toast(t('tgc.sent_to_chat'));
      setTimeout(() => { try { tg.close(); } catch { /* not in Telegram */ } }, 1400);
    } catch (err) { toast(errText(err), true); }
  };
  const waitingUi = (status) => {
    box.innerHTML = `<div class="waiting mt"><div class="spinner"></div><p id="tg-msg">${esc(msgFor(status))}</p></div>
      <button class="btn mt" id="tg-open">${icons.telegram.replace('<svg', '<svg width="19" height="19"')} ${esc(t('tgc.open'))}</button>
      <button class="btn secondary mt" id="tg-copy">${esc(t('tgc.copy_link'))}</button>
      ${android ? `<button class="btn secondary mt" id="tg-chat">${esc(t('tgc.to_chat'))}</button>` : ''}
      <p class="note center">${esc(t(android ? 'tgc.android2' : 'tgc.android'))}</p>`;
    $('#tg-open', box).onclick = openLogin;
    $('#tg-copy', box).onclick = () => link && copy(link);
    $('#tg-chat', box)?.addEventListener('click', async () => {
      if (!link) return;
      try { await api.tgSendLink(o.id, link); toast(t('tgc.sent_to_chat')); } catch (err) { toast(errText(err), true); }
    });
  };
  const wrongUi = account => {
    stop();
    box.innerHTML = `<div class="tg-wrong mt"><b>⚠️ ${esc(t('tgc.wrong_title'))}</b><p>${esc(t('tgc.wrong_text', { account }))}</p>
      <button class="btn mt" id="tg-reset">${esc(t('tgc.wrong_reset'))}</button>
      <button class="btn secondary mt" id="tg-use">${esc(t('tgc.wrong_use'))}</button></div>`;
    const choose = async (use, btn) => {
      btn.disabled = true;
      try { handle(await api.tgAccount(o.id, use)); if (!use) poll(); }
      catch (err) { toast(errText(err), true); btn.disabled = false; }
    };
    $('#tg-reset', box).onclick = e => choose(false, e.target);
    $('#tg-use', box).onclick = e => choose(true, e.target);
  };
  const handle = res => {
    if (res.status === 'displayed') return done();
    if (res.status === 'wrong_account') return wrongUi(res.account || '');
    if (res.link) link = res.link;
    if (res.browser_link) browserLink = res.browser_link;
    if (!$('#tg-msg', box)) waitingUi(res.status); else $('#tg-msg', box).textContent = msgFor(res.status);
  };
  const check = async () => {
    if (busy) return;
    busy = true;
    try { handle(await api.tgStatus(o.id)); }
    catch (err) { stop(); toast(errText(err), true); render(); }
    busy = false;
  };
  const poll = () => {
    started = Date.now();
    if (timer) return;
    timer = setInterval(() => {
      if (document.hidden) return;
      if (Date.now() - started > 15 * 60 * 1000) { stop(); toast(t('tgc.timeout'), true); render(); return; }
      check();
    }, 2500);
    state.timers.push(timer);
  };
  // Android: Telegram minimizes/closes the Mini App while the login is confirmed — check at once on return.
  if (tgOnVisible) document.removeEventListener('visibilitychange', tgOnVisible);
  tgOnVisible = () => { if (!document.hidden && timer && $('#tg-box')) check(); };
  document.addEventListener('visibilitychange', tgOnVisible);
  $('#tg-start', box).onclick = async e => {
    e.target.disabled = true;
    try {
      const res = await api.tgConnect(o.id);
      handle(res);
      if (res.status === 'displayed' || res.status === 'wrong_account') return;
      if (link) openLogin();
      poll();
    } catch (err) {
      if (err?.code === 'tg_busy') { tgBusyUi($('#tg-start', box), Number(err.detail) || 600, true); return; }
      toast(errText(err), true); e.target.disabled = false;
    }
  };
  // reopened after confirming elsewhere (or app was closed): resume watching instead of asking to tap again
  if (o.tg_waiting && o.status === 'awaiting_link') { waitingUi('consumed'); poll(); check(); }
  if (o.tg_error === 'wrong_account') wrongUi(state.me?.user?.tg_display_name || '');
  // the server is resting this Telegram account and will retry by itself: show the countdown, keep the button locked
  else if (o.tg_error === 'tg_busy' && o.tg_retry_in > 0) tgBusyUi($('#tg-start', box), o.tg_retry_in, false);
}

// Telegram gave no new login link: the server rests this account (asking again only extends Telegram's block) and
// sends the «✅ Confirm» button itself once the pause is over. Lock the button and show «Retry in 9:41».
function tgBusyUi(btn, seconds = 600, withNote = true) {
  if (!btn) return;
  if (withNote) {
    let note = btn.parentElement.querySelector('.tg-busy');
    if (!note) { note = document.createElement('p'); note.className = 'note tg-busy'; btn.after(note); }
    note.textContent = t('error.tg_busy');
    haptic();
  }
  if (btn._busyTimer) clearInterval(btn._busyTimer);
  const label = btn._busyLabel ?? btn.innerHTML;
  btn._busyLabel = label;
  const end = Date.now() + seconds * 1000;
  btn.disabled = true;
  const tick = () => {
    if (!btn.isConnected) return clearInterval(timer);
    const left = Math.ceil((end - Date.now()) / 1000);
    if (left <= 0) { clearInterval(timer); btn._busyTimer = null; btn.innerHTML = label; btn.disabled = false; return; }
    const mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, '0');
    btn.textContent = t('tgc.retry_in', { t: `${mm}:${ss}` });
  };
  const timer = setInterval(tick, 1000);
  btn._busyTimer = timer;
  state.timers.push(timer);
  tick();
}

async function orderView(view, id) {
  view.innerHTML = `<div class="skeleton" style="height:120px"></div><div class="skeleton mt" style="height:280px"></div>`;
  let o;
  try { o = await api.order(id); } catch (e) { view.innerHTML = `<div class="empty">${esc(errText(e))}</div>`; return; }
  if (state.view?.id !== id) return;
  const isGift = (o.category || 'gift') === 'gift';
  const head = `<div class="card"><div class="order-head"><div class="thumb">${isGift ? giftImage(o.image, o.nft_name) : nameTile({ name: o.nft_name, category: o.category })}</div>
      <div><h3>${esc(o.nft_name)}</h3>${o.kind === 'extend' ? `<div class="sub muted" style="margin:-2px 0 6px;font-size:13px">${esc(t('ext.of', { id: o.parent_id }))}</div>` : ''}${statusBadge(o.status)}</div></div>${stepsHtml(o.status, o.kind)}
      <div class="kv mt" style="padding-bottom:4px"><span>${esc(t('order.period'))}</span><b>${o.days} ${esc(t('common.days'))}</b></div></div>
      <div class="mt">${breakdown(o.per_day_uzs, o.days, o.service_fee_uzs || 0, o.amount_uzs, o.unique_add_uzs || 0, o.discount_uzs || 0, o.rent_discount_uzs || 0)}</div>`;
  let body = '';
  switch (o.status) {
    case 'awaiting_payment': body = paymentCard(o); break;
    case 'payment_review': body = waiting(t('review.text')); break;
    case 'paid': case 'renting': body = waiting(t('renting.text')); break;
    case 'awaiting_link': body = isGift ? tgCard(o) + method2(o)
      : o.category === 'username'
        ? `<p class="note">${esc(t('uname.text'))}</p>` + linkCard(o)
          + `<details class="alt-way fg-way mt"><summary><span>⚡ ${esc(t('uname.quick'))}</span></summary><p class="note">${esc(t('uname.quick_note'))}</p>${tgCard(o)}</details>`
        : `<p class="note">${esc(t('uname.text'))}</p>` + linkCard(o); break;
    case 'connecting': case 'connect_signing': body = waiting(t('connecting.text')); break;
    case 'active': body = `<div class="card"><h3 style="margin:0 0 8px">${esc(t('active.title'))}</h3>
        <div class="timer-label">${esc(t('active.left'))}</div><div class="timer" data-left-until="${esc(o.end_time)}">—</div>
        <div class="kv mt"><span>${esc(t('active.ends'))}</span><b>${esc(dateTime(o.end_time))}</b></div>
        <p class="note">${esc(t('active.hint'))}</p>
        <button class="btn green mt" id="extend-btn">${esc(t('ext.btn'))}</button>
        </div>` + (o.category === 'number' ? `<div class="mt">${numberCard(o)}</div>`
          : isGift ? `<div class="mt">${tgCard(o, true)}</div>${method2(o, true)}`
          : `<details class="alt-way mt"><summary>${esc(t('active.relink'))}</summary>${linkCard(o, true)}</details>`); break;
    default: body = `<div class="card center"><p style="margin:0;line-height:1.5">${esc(t(`final.${o.status}`))}</p>
        ${o.kind === 'extend' && o.parent_id ? `<button class="btn mt" id="open-parent">${esc(t('notify.open'))} #${o.parent_id}</button>` : ''}
        ${o.kind !== 'extend' && ['expired', 'cancelled', 'refunded', 'failed'].includes(o.status) ? `<button class="btn mt" id="rerent">${icons.repeat.replace('<svg', '<svg width="18" height="18"')} ${esc(t('x.rerent'))}</button>` : ''}
        <button class="btn secondary mt" id="browse">${esc(t('rentals.browse'))}</button></div>`;
  }
  // the how-to video while the customer still has something to do (pay, connect)
  if (['awaiting_payment', 'awaiting_link'].includes(o.status)) body += guideBtn(o.category || 'gift');
  view.innerHTML = head + `<div class="mt">${body}</div>`;
  bindOrder(view, o);
  // the gift just reached the profile (auto display, server retry, Fragment, Android login in the browser…):
  // the server offers the rating only within minutes of that and only once
  if (o.status === 'active' && o.kind !== 'extend') setTimeout(askReview, 1500);
  // countdowns
  const tick = () => {
    view.querySelectorAll('[data-until]').forEach(el => { el.textContent = clock((new Date(el.dataset.until) - Date.now()) / 1000); });
    view.querySelectorAll('[data-left-until]').forEach(el => { el.textContent = duration((new Date(el.dataset.leftUntil) - Date.now()) / 1000); });
  };
  tick(); state.timers.push(setInterval(tick, 1000));
  // live status updates
  if (!FINAL.has(o.status)) {
    state.poll = setInterval(async () => {
      if (document.hidden || state.view?.id !== id) return;
      if (view.querySelector('textarea:focus') || view.querySelector('#tg-msg')) return;
      try { const fresh = await api.order(id); if (fresh.status !== o.status) { haptic('medium'); render(); } } catch { /* offline */ }
    }, 5000);
  }
}

function bindOrder(view, o) {
  view.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => copy(b.dataset.copy));
  $('#browse', view)?.addEventListener('click', () => switchTab('catalog'));
  $('#open-parent', view)?.addEventListener('click', () => openOrder(o.parent_id));
  $('#rerent', view)?.addEventListener('click', e => rerent(o, e.currentTarget));
  $('#extend-btn', view)?.addEventListener('click', () => extendSheet(o));
  $('#go-topup', view)?.addEventListener('click', () => openView('balance', {
    need: Math.max(0, o.amount_uzs - (o.unique_add_uzs || 0) - Number(state.me?.user?.balance_uzs || 0)) || undefined }));
  $('#pay-balance', view)?.addEventListener('click', async e => {
    e.target.disabled = true;
    try { await api.payBalance(o.id); haptic('medium'); state.me = await api.me(); state.orders = null; render(); }
    catch (err) { toast(errText(err), true); e.target.disabled = false; }
  });
  $('#get-code', view)?.addEventListener('click', async e => {
    e.target.disabled = true;
    try {
      const r = await api.loginCode(o.id);
      $('#code-box', view).innerHTML = `<div class="code-show"><span>${esc(t('number.code'))}</span><b>${esc(r.code)}</b></div>`;
      $('#code-box', view).onclick = () => copy(r.code);
      e.target.textContent = t('number.again');
    } catch (err) { toast(errText(err), true); }
    e.target.disabled = false;
  });
  if (state.autoExtend === o.id && o.status === 'active') { state.autoExtend = null; extendSheet(o); }
  $('#cancel', view)?.addEventListener('click', () => {
    const run = async () => { try { await api.cancel(o.id); state.orders = null; render(); } catch (e) { toast(errText(e), true); } };
    if (tg?.showConfirm) tg.showConfirm(t('pay.cancel_confirm'), ok => ok && run()); else if (confirm(t('pay.cancel_confirm'))) run();
  });
  $('#receipt', view)?.addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { toast(t('error.file_too_large'), true); return; }
    const label = $('#upload-label span', view);
    label.textContent = t('pay.uploading');
    try { await api.receipt(o.id, file); haptic('medium'); render(); } catch (err) { toast(errText(err), true); label.textContent = t('pay.upload'); }
  });
  const bindLink = root => {
    $('#open-fragment', root).onclick = () => openLink('https://fragment.com');
    $('#tc-paste', root)?.addEventListener('click', async () => {
      try {
        const text = (await navigator.clipboard.readText()).trim();
        if (!text) throw new Error('empty');
        $('#tc-url', root).value = text; haptic();
      } catch { toast(t('fg.paste_fail'), true); $('#tc-url', root).focus(); }
    });
    $('#send-link', root).onclick = async e => {
      const url = $('#tc-url', root).value.trim();
      if (!url) return;
      e.target.disabled = true;
      try { await api.link(o.id, url); haptic('medium'); render(); } catch (err) { toast(errText(err), true); e.target.disabled = false; }
    };
  };
  if ($('#send-link', view)) bindLink(view);
  bindTg(view, o);
}

// ------------------------------------------------------------------ extend
function extendSheet(o) {
  const html = `<h3>${esc(t('ext.title'))}</h3><p class="sub">${esc(o.nft_name)}</p>
    <div class="card" style="padding:14px" id="ext-body"><div class="skeleton" style="height:120px"></div></div>
    <div id="ext-bal"></div><div class="mt" id="ext-bd"></div><p class="note center" id="ext-end" style="margin-top:6px"></p>
    <button class="btn" id="ext-pay" disabled>${esc(t('ext.pay'))}</button>`;
  openSheet(html, async (sheet, close) => {
    let info;
    try { info = await api.extendQuote(o.id); } catch (e) { $('#ext-body', sheet).innerHTML = `<p class="note warn" style="margin:0">${esc(errText(e))}</p>`; return; }
    let days = 1, seq = 0;
    const quick = [1, 3, 7, 14, 30].filter(d => d <= info.max_days);
    const afford = Number(info.afford_days || 0), bal = Number(info.balance_uzs || 0);
    const update = async () => {
      // what the balance pays for: one tap picks that many days, a warning when the choice needs more money
      $('#ext-bal', sheet).innerHTML = `<div class="ext-bal ${days > afford ? 'low' : ''}"><span>${esc(t('stars.your_balance'))}: <b>${money(bal)}</b></span>
        ${afford ? `<button class="chip ${days === afford ? 'active' : ''}" id="ext-afford">${esc(t('ext.afford', { n: afford }))}</button>`
          : `<small>${esc(t('ext.afford_none'))}</small>`}</div>
        ${days > afford ? `<p class="note warn" style="margin:8px 0 0">${esc(t(afford ? 'ext.low_more' : 'ext.low_card'))}</p>` : ''}`;
      $('#ext-afford', sheet)?.addEventListener('click', () => { days = afford; haptic(); update(); });
      $('#ext-body', sheet).innerHTML = `<div class="kv" style="padding-top:0"><span>${esc(t('gift.per_day'))}</span><b>${money(info.per_day_uzs)}</b></div>
        <div class="kv" style="border:0;padding-bottom:6px"><span>${esc(t('ext.days'))}</span><b class="muted" style="font-size:13px">${esc(t('ext.max', { n: info.max_days }))}</b></div>
        <div class="stepper"><button id="m" ${days <= 1 ? 'disabled' : ''}>−</button><div class="val"><b>${days}</b><span>${esc(t('gift.days'))}</span></div><button id="p" ${days >= info.max_days ? 'disabled' : ''}>+</button></div>
        <div class="chips mt" style="margin-bottom:0">${quick.map(d => `<button class="chip ${d === days ? 'active' : ''}" data-d="${d}">${d} ${esc(t('common.days'))}</button>`).join('')}</div>`;
      $('#m', sheet).onclick = () => { if (days > 1) { days--; haptic(); update(); } };
      $('#p', sheet).onclick = () => { if (days < info.max_days) { days++; haptic(); update(); } };
      sheet.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { days = Number(b.dataset.d); haptic(); update(); });
      if (o.end_time) $('#ext-end', sheet).textContent = `${t('ext.new_end')}: ${dateTime(new Date(new Date(o.end_time).getTime() + days * 86400000).toISOString())}`;
      const mine = ++seq;
      $('#ext-pay', sheet).disabled = true;
      try {
        const q = await api.extendQuote(o.id, days);
        if (mine !== seq) return;
        $('#ext-bd', sheet).innerHTML = breakdown(q.per_day_uzs, q.days, q.service_fee_uzs || 0, q.amount_uzs);
        $('#ext-pay', sheet).disabled = false;
      } catch (e) { if (mine === seq) $('#ext-bd', sheet).innerHTML = `<p class="note warn">${esc(errText(e))}</p>`; }
    };
    $('#ext-pay', sheet).onclick = async e => {
      e.target.disabled = true;
      try { const created = await api.extend(o.id, days); haptic('medium'); close(); state.orders = null; openOrder(created.id); }
      catch (err) { toast(errText(err), true); e.target.disabled = false; }
    };
    update();
  });
}

// ------------------------------------------------------------------ activity (all orders) — Tower "Activity" screen
const ACT_KIND = { active: 'ok', extended: 'ok', expired: 'info', cancelled: 'info', refunded: 'info', failed: 'err' };
const ACT_ICON = { ok: flat.check, info: flat.snow, err: flat.alert, wait: flat.clock };
const ACT_LABEL = { ok: 'ui.completed', info: 'ui.frozen', err: 'ui.dispute', wait: 'ui.processing' };
const LIVE = new Set(['active', 'awaiting_link', 'connecting', 'connect_signing']);

function orderThumb(o) {
  return (o.category || 'gift') === 'gift' ? giftImage(o.image, o.nft_name) : nameTile({ name: o.nft_name, category: o.category });
}

function shortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  // Uzbek month names are missing in some WebViews' Intl data, so spell them out.
  const uz = ['yan', 'fev', 'mar', 'apr', 'may', 'iyun', 'iyul', 'avg', 'sen', 'okt', 'noy', 'dek'];
  const day = lang === 'uz' ? `${d.getDate()} ${uz[d.getMonth()]}` : d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
  return `${day}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function splitName(name = '') {
  const i = name.lastIndexOf(' #');
  return i > 0 ? [name.slice(0, i), name.slice(i + 1)] : [name, ''];
}

function statusCard(o) {
  const kind = ACT_KIND[o.status] || 'wait';
  const [title, num] = splitName(o.nft_name);
  const label = kind === 'wait' || o.status === 'active' ? t(`status.${o.status}`) : t(ACT_LABEL[kind]);
  return `<div class="act-item">
    <div class="act-top"><span class="act-st ${kind}">${ACT_ICON[kind]}${esc(label)}</span><span class="date">${esc(shortDate(o.created_at))}</span></div>
    <button class="status-card ${kind}" data-order="${o.id}">
      <div class="sc-body"><div class="thumb">${orderThumb(o)}</div>
        <div class="grow"><div class="title">${esc(title)}</div>
          <div class="sub">${esc(num || `#${o.id}`)}${o.kind === 'extend' ? ` · +${esc(t('ext.label'))}` : ''} · ${o.days} ${esc(t('common.days'))}</div></div>
        <div class="price">${esc(Number(o.amount_uzs).toLocaleString('ru-RU').replace(/,/g, ' '))}<span class="sum-ico">${esc(t('common.sum'))}</span></div></div>
      <span class="sc-go">${esc(t('ui.go_order'))}</span></button></div>`;
}

function historyList(view) {
  // every order, newest first: rentals, extensions, failed and refunded ones
  const items = [...state.orders].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  view.innerHTML = items.length ? `<div class="list act-list">${items.map(statusCard).join('')}</div>`
    : `<div class="card hero"><div class="hero-art">${art.giftBox}</div><h2>${esc(t('rentals.empty'))}</h2>
      <p>${esc(t('gift.how'))}</p><button class="btn mt2" id="browse">${esc(t('rentals.browse'))}</button></div>`;
  view.querySelectorAll('[data-order]').forEach(b => b.onclick = () => openOrder(b.dataset.order));
  $('#browse', view)?.addEventListener('click', () => switchTab('catalog'));
}

// ------------------------------------------------------------------ inventory (gifts rented right now) — Tower "Inventory" grid
function invCard(o) {
  const [title, num] = splitName(o.nft_name);
  const left = o.end_time ? duration((new Date(o.end_time) - Date.now()) / 1000) : t(`status.${o.status}`);
  return `<div class="gift-card" role="button" tabindex="0" data-order="${o.id}">
    <div class="gift-img">${orderThumb(o)}${o.status !== 'active' ? `<span class="gift-num">${esc(t(`status.${o.status}`))}</span>` : ''}</div>
    <div class="gift-meta"><div class="gift-name">${esc(title)}</div><div class="gift-sub">${esc(num || `#${o.id}`)}</div></div>
    <div class="gift-foot"><span class="price-btn time">${flat.clock}<span data-left-until="${esc(o.end_time || '')}">${esc(left)}</span></span>
      <span class="icon-sq">${icons.chevronRight}</span></div></div>`;
}

async function inventoryView(view) {
  const head = () => `<div class="toolbar"><div class="search grow-search">${icons.search}<input id="iq" placeholder="${esc(t('ui.search_inv'))}" value="${esc(state.invQ)}"></div>
    <button class="tool icon-only" id="inv-filter" aria-label="${esc(t('catalog.sort_btn'))}">${icons.sliders}</button></div>`;
  const seg = state.invSeg === 'history' ? 'history' : 'gifts';
  const segs = (live, all) => `<div class="seg pill inv-seg">
      <button data-is="gifts" class="${seg === 'gifts' ? 'active' : ''}">${esc(t('ui.my_gifts'))}${live == null ? '' : ` <em>${live}</em>`}</button>
      <button data-is="history" class="${seg === 'history' ? 'active' : ''}">${esc(t('rentals.history'))}${all == null ? '' : ` <em>${all}</em>`}</button></div>`;
  const bindSegs = () => view.querySelectorAll('[data-is]').forEach(b => b.onclick = () => {
    if (b.dataset.is === seg) return;
    haptic(); state.invSeg = b.dataset.is; renderTopbar(); inventoryView(view);
  });
  view.innerHTML = segs() + (seg === 'gifts' ? head() + `<div class="grid">${'<div class="skeleton" style="aspect-ratio:.72"></div>'.repeat(4)}</div>`
    : `<div class="list">${'<div class="skeleton" style="height:130px"></div>'.repeat(3)}</div>`);
  bindSegs();
  try { state.orders = (await api.orders()).items; } catch (e) { view.innerHTML = segs() + `<div class="empty">${esc(errText(e))}</div>`; bindSegs(); return; }
  if (state.tab !== 'rentals' || state.view || (state.invSeg === 'history' ? 'history' : 'gifts') !== seg) return;
  const live = state.orders.filter(o => LIVE.has(o.status) && o.kind !== 'extend');
  if (seg === 'history') {
    view.innerHTML = segs(live.length, state.orders.length) + `<div id="hist"></div>`;
    bindSegs();
    return historyList($('#hist', view));
  }
  const draw = () => {
    const q = state.invQ.trim().toLowerCase().replace(/^#/, '');
    const items = live.filter(o => !q || `${o.nft_name} ${o.id}`.toLowerCase().includes(q));
    const body = $('#inv-body', view);
    body.innerHTML = items.length ? `<div class="grid">${items.map(invCard).join('')}</div>`
      : `<div class="card hero"><div class="hero-art">${art.giftBox}</div><h2>${esc(t('ui.inv_empty'))}</h2>
        <p>${esc(t('gift.how'))}</p><button class="btn mt2" id="browse">${esc(t('rentals.browse'))}</button></div>`;
    body.querySelectorAll('[data-order]').forEach(b => b.onclick = () => openOrder(b.dataset.order));
    $('#browse', body)?.addEventListener('click', () => switchTab('catalog'));
  };
  view.innerHTML = segs(live.length, state.orders.length) + head() + `<div id="inv-body"></div>`;
  bindSegs();
  $('#iq', view).oninput = e => { state.invQ = e.target.value; draw(); };
  $('#inv-filter', view).onclick = () => { state.invSeg = 'history'; renderTopbar(); inventoryView(view); };
  draw();
  const tick = () => view.querySelectorAll('[data-left-until]').forEach(el => {
    if (el.dataset.leftUntil) el.textContent = duration((new Date(el.dataset.leftUntil) - Date.now()) / 1000);
  });
  state.timers.push(setInterval(tick, 30000));
}

// ------------------------------------------------------------------ 👁 how the gift looks on a Telegram profile
function profilePreview(g) {
  const user = state.me?.user || {};
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || 'Siz';
  const other = g.category && g.category !== 'gift';
  const html = `<div class="pv">
      <p class="pv-note">${esc(t('pv.title'))}</p>
      <div class="pv-phone">
        <div class="pv-hero" id="pv-hero"><div class="pv-ava">${avatarHtml(user)}
            ${other ? '' : `<span class="pv-float" id="pv-float"><i class="pv-glow"></i>${giftImage(g.image, g.name)}</span>`}</div>
          <h3>${esc(name)}</h3><span>${esc(t('pv.online'))}</span></div>
        ${other ? `<div class="pv-info"><small>${esc(t(g.category === 'username' ? 'pv.username' : 'pv.number'))}</small><b class="pv-new-txt">${esc(g.name)}</b></div>`
          : `<div class="pv-tabs"><span class="a">${esc(t('pv.gifts'))}</span><span>${esc(t('pv.posts'))}</span><span>${esc(t('pv.media'))}</span></div>
        <div class="pv-grid"><div class="pv-gift new">${giftImage(g.image, g.name)}<em>${esc(t('pv.new'))}</em></div>
          ${'<div class="pv-gift empty"></div>'.repeat(5)}</div>`}
      </div>
      <p class="note center">${esc(t('pv.hint', { days: g.min_days }))}</p>
    </div>`;
  openSheet(html, sheet => { if (!other) wearGift(sheet, g); });
}

// The gift floating next to the profile photo, like Telegram shows pinned gifts: a small picture with a soft glow
// in the gift's backdrop colour, drifting up and down.
function wearGift(sheet, g) {
  const glow = $('.pv-glow', sheet);
  if (!glow) return;
  const paint = colors => {
    const c = Array.isArray(colors) && colors[0] ? colors : guessBackdrop(g.backdrop || g.name);
    glow.style.background = `radial-gradient(circle, ${c[0]} 0%, ${c[1] || c[0]}99 45%, transparent 72%)`;
  };
  paint(null);
  api.traits(g.address).then(r => paint(r.backdrop_colors)).catch(() => {});
}

// ------------------------------------------------------------------ 🛒 rent everything selected in the cart
function cartCheckout(items) {
  // start at the longest minimum among the chosen gifts, so nothing gets silently stretched
  let days = Math.max(1, ...items.map(g => Number(g.min_days) || 1));
  const quick = [...new Set([1, 3, 7, 14, 30, days])].sort((a, b) => a - b);
  const html = `<h3 style="margin:0 0 4px">${esc(t('ck.title', { n: items.length }))}</h3>
    <p class="note" style="margin-top:0">${esc(t('ck.hint'))}</p>
    <div class="chips" id="ck-days"></div>
    <div class="card ck-list" id="ck-list"></div>
    <div class="kv mt"><span>${esc(t('stars.your_balance'))}</span><b id="ck-bal">${money(Number(state.me?.user?.balance_uzs || 0))}</b></div>
    <div class="sticky-cta"><button class="btn" id="ck-go" disabled>…</button></div>`;
  openSheet(html, (sheet, close) => {
    let quotes = [], seq = 0;
    const draw = async () => {
      $('#ck-days', sheet).innerHTML = quick.map(d => `<button class="chip ${d === days ? 'active' : ''}" data-d="${d}">${d} ${esc(t('common.days'))}</button>`).join('');
      sheet.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { days = Number(b.dataset.d); haptic(); draw(); });
      const mine = ++seq;
      $('#ck-go', sheet).disabled = true;
      $('#ck-list', sheet).innerHTML = items.map(() => '<div class="skeleton" style="height:52px;margin:6px 0"></div>').join('');
      quotes = await Promise.all(items.map(async g => {
        const d = Math.max(g.min_days || 1, Math.min(g.max_days || days, days));
        try { const q = await api.quote(g.address, d); return { g, d, amount: q.amount_uzs }; }
        catch (e) { return { g, d, error: errText(e) }; }
      }));
      if (mine !== seq) return;
      const ok = quotes.filter(q => !q.error);
      const total = ok.reduce((s, q) => s + q.amount, 0);
      $('#ck-list', sheet).innerHTML = quotes.map(q => `<div class="ck-row ${q.error ? 'bad' : ''}">
          <div class="thumb">${q.g.category && q.g.category !== 'gift' ? nameTile(q.g) : giftImage(q.g.image, q.g.name)}</div>
          <div class="grow"><b>${esc(q.g.collection || q.g.name)}</b><small>${esc(q.error || `${q.g.number ? `#${q.g.number} · ` : ''}${q.d} ${t('common.days')}${q.d !== days ? ` (${t('ck.adjusted')})` : ''}`)}</small></div>
          <b>${q.error ? '—' : money(q.amount)}</b></div>`).join('')
        + `<div class="ck-total"><span>${esc(t('ck.total'))}</span><b>${money(total)}</b></div>`;
      const go = $('#ck-go', sheet);
      go.textContent = t('ck.pay', { n: ok.length, amount: money(total) });
      go.disabled = !ok.length;
      go.onclick = async () => {
        go.disabled = true;
        const bal = Number((await api.balance().catch(() => null))?.balance_uzs ?? state.me?.user?.balance_uzs ?? 0);
        if (bal < total) {
          haptic('heavy'); close();
          toast(t('wallet.need_more', { amount: money(total - bal) }), true);
          openView('balance', { need: total - bal });
          return;
        }
        let done = 0; const failed = [];
        for (const q of ok) {
          go.textContent = t('ck.progress', { i: done + failed.length + 1, n: ok.length });
          try { const o = await api.createOrder(q.g.address, q.d); await api.payBalance(o.id); done++;
            state.cart = state.cart.filter(x => x.address !== q.g.address); state.cartSel.delete(q.g.address); }
          catch (e) { failed.push(`${q.g.name}: ${errText(e)}`); }
        }
        saveCart(); state.me = await api.me().catch(() => state.me); state.orders = null;
        haptic('medium'); close();
        if (failed.length) toast(t('ck.partial', { done, n: ok.length }) + '\n' + failed.join('\n'), true);
        else toast(t('ck.done', { n: done }));
        state.invSeg = 'gifts'; switchTab('rentals');
      };
    };
    draw();
  });
}

// ------------------------------------------------------------------ cart — Tower "Cart" screen
function cartView(view) {
  const draw = () => {
    const sel = state.cartSel;
    [...sel].forEach(a => { if (!inCart(a)) sel.delete(a); });
    const all = state.cart.length && sel.size === state.cart.length;
    if (!state.cart.length) {
      view.innerHTML = `<div class="card hero"><div class="hero-art">${art.giftBox}</div><h2>${esc(t('ui.cart_empty'))}</h2>
        <button class="btn mt2" id="browse">${esc(t('rentals.browse'))}</button></div>`;
      $('#browse', view).onclick = () => switchTab('catalog');
      return;
    }
    view.innerHTML = `<div class="cart-bar">
        <button class="cart-all" id="c-all"><span class="lbl">${esc(t('ui.select_all'))}</span><em>${state.cart.length}</em><span class="tick ${all ? 'on' : ''}">${icons.check}</span></button>
        <button class="cart-rm" id="c-rm" ${sel.size ? '' : 'disabled'}>${esc(t('ui.remove_selected'))}${flat.trash}</button></div>
      <div class="list">${state.cart.map(g => {
        const price = g.per_day_uzs != null ? Number(g.per_day_uzs).toLocaleString('ru-RU').replace(/,/g, ' ') : '—';
        const other = g.category && g.category !== 'gift';
        return `<div class="cart-row" data-open="${esc(g.address)}">
          <div class="thumb">${other ? nameTile(g) : giftImage(g.image, g.name)}</div>
          <div class="grow"><div class="title">${esc(g.collection || g.name)}</div><div class="sub">${esc(g.number ? `#${g.number}` : t(`cat.${g.category}_one`))}</div>
            <div class="cprice">${esc(price)}<span class="sum-ico">${esc(t('common.sum'))}</span><small>${esc(t('catalog.per_day'))}</small></div></div>
          <button class="tick ${sel.has(g.address) ? 'on' : ''}" data-sel="${esc(g.address)}" aria-label="select">${icons.check}</button></div>`;
      }).join('')}</div>`;
    $('#c-all', view).onclick = () => { haptic(); if (all) sel.clear(); else state.cart.forEach(g => sel.add(g.address)); draw(); };
    $('#c-rm', view).onclick = () => {
      haptic('medium'); state.cart = state.cart.filter(g => !sel.has(g.address)); sel.clear(); saveCart(); renderTopbar(); draw();
    };
    view.querySelectorAll('[data-sel]').forEach(b => b.onclick = e => {
      e.stopPropagation(); haptic(); const a = b.dataset.sel; sel.has(a) ? sel.delete(a) : sel.add(a); draw();
    });
    view.querySelectorAll('[data-open]').forEach(b => b.onclick = () => {
      const g = giftBy(state.cart, b.dataset.open); if (g) giftSheet(g);
    });
    const chosen = state.cart.filter(g => sel.has(g.address));
    view.insertAdjacentHTML('beforeend', `<div class="sticky-cta cart-cta"><button class="btn" id="c-rent" ${chosen.length ? '' : 'disabled'}>${esc(chosen.length ? t('ck.rent_selected', { n: chosen.length }) : t('ck.select_first'))}</button></div>`);
    $('#c-rent', view).onclick = () => { haptic(); cartCheckout(chosen); };
  };
  draw();
}

// ------------------------------------------------------------------ guide
function guideView(view) {
  const steps = [1, 2, 3, 4, 5].map(n => `<div class="guide-step"><div class="n">${n}</div><div><b>${esc(t(`guide.s${n}_t`))}</b><p>${esc(t(`guide.s${n}`))}</p></div></div>`).join('');
  view.innerHTML = `<div class="card hero"><div class="hero-art">${art.giftBox}</div><h2>${esc(t('guide.title'))}</h2><p>${esc(t('gift.how'))}</p></div>
    <div class="card">${steps}</div>
    <div class="card"><div class="guide-step"><div class="n" style="background:linear-gradient(135deg,#1fa55a,#4fd879)">${icons.shield.replace('<svg', '<svg width="18" height="18"')}</div>
      <div><b>${esc(t('guide.safe_t'))}</b><p>${esc(t('guide.safe'))}</p></div></div></div>
    <button class="btn mt2" id="go">${esc(t('rentals.browse'))}</button>`;
  $('#go', view).onclick = () => switchTab('catalog');
}


// ------------------------------------------------------------------ profile
// The bot's developer: a small card at the bottom of the profile for people who want a bot like this one
const DEVELOPER = 'asyusufbe';

function profileView(view) {
  const { user, app, rentals } = state.me;
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || 'User';
  const num = v => Number(v || 0).toLocaleString('ru-RU').replace(/,/g, ' ');
  const sumTag = `<span class="sum-ico">${esc(t('common.sum'))}</span>`;
  // Stat tile: glow icon + value on one line, grey label under it (as in the mockup).
  const tile = (id, shape, color, value, label, key, money_ = false) => `<button class="pf-tile" data-row="${id}">
    <div class="pf-tv">${glow(shape, color, 30)}<b id="pf-${key}">${esc(value)}</b>${money_ ? sumTag : ''}</div><span>${esc(label)}</span></button>`;
  const big = user.photo_url
    ? `<img src="${esc(user.photo_url)}" alt="" referrerpolicy="no-referrer">`
    : `<span>${esc(((user.first_name || user.username || '?')[0] || '?').toUpperCase())}</span>`;
  const row = (id, shape, color, label, value = '') => `<button class="menu-row" data-row="${id}">${glow(shape, color, 30)}
    <span class="label">${esc(label)}</span><span class="value">${esc(value)}</span><span class="chev">${icons.chevronRight}</span></button>`;

  view.innerHTML = `
    <div class="pf-hero">
      <div class="pf-ava">${big}</div>
      <h2>${esc(user.username ? user.username : name)}</h2>
      <p>#${esc(user.id)}</p>
    </div>
    <div class="pf-grid">
      ${tile('activity', 'ticket', 'blue', '…', t('pf.all_orders'), 'orders')}
      ${tile('referral', 'users', 'blue', '…', t('pf.total_refs'), 'refs')}
      ${tile('rentals', 'bag', 'green', num(rentals), t('pf.active_now'), 'active')}
      ${tile('balance', 'wallet', 'green', num(user.balance_uzs), t('pf.balance'), 'bal', true)}
      ${tile('premium', 'bag', 'orange', '…', t('pf.purchases'), 'buys')}
      ${tile('top', 'card', 'orange', num(user.spent_uzs), t('pf.spent'), 'spent', true)}
    </div>
    <div class="pf-invite">
      <h3 id="pf-inv-title">${esc(t('pf.invite_title', { p: '…' }))}</h3>
      <button class="pf-perk" data-row="referral">${glow('wallet', 'green', 34)}<div><b>${esc(t('pf.earn_t'))}</b><small id="pf-earn">…</small></div></button>
      ${state.me?.leaderboard === false ? '' : `<button class="pf-perk" data-row="top">${glow('ticket', 'violet', 34)}<div><b>${esc(t('pf.rank_t'))}</b><small id="pf-rank">…</small></div></button>`}
      <button class="btn mt" data-row="referral">${esc(t('ref.share'))}</button>
    </div>
    <div class="section-title">${esc(t('pf.settings'))}</div>
    <div class="menu">
      ${row('favorites', 'heart', 'red', t('x.favorites'), String((state.me?.favorites || []).length || ''))}
      ${row('notices', 'bell', 'blue', t('x.bell'), state.me?.unread ? String(state.me.unread) : '')}
      ${row('topup', 'card', 'green', t('profile.topup'))}
      ${row('guide', 'book', 'blue', t('profile.guide'))}
      ${row('lang', 'globe', 'blue', t('profile.lang'), t('lang.name'))}
      ${app.support ? row('support', 'chat', 'blue', t('profile.chat')) : ''}
      ${app.channel ? row('channel', 'bell', 'orange', t('profile.channel'), '@' + app.channel) : ''}
      ${app.offer_url ? row('offer', 'doc', 'orange', t('profile.offer')) : ''}
      ${user.is_admin ? row('admin', 'key', 'red', t('nav.admin')) : ''}
    </div>
    <p class="center muted" style="font-size:12px;line-height:1.5;padding:0 10px;margin-top:16px">${esc(t('profile.safe_note'))}</p>
    <button class="dev-card" data-row="developer">${glow('chat', 'violet', 30)}
      <div><b>${esc(t('pf.dev_title'))}</b><small>${esc(t('pf.dev_sub'))}</small></div>
      <span class="dev-go">${esc(t('pf.dev_btn'))} ${icons.chevronRight}</span></button>
    ${SEASON_ART ? `<div class="w-pf-logo"><img src="${SEASON_ART.logo}" alt="RENT GIFTS"></div>` : ''}`;
  const actions = {
    lang: langSheet, support: () => openTg(app.support), channel: () => openTg(app.channel),
    rentals: () => { state.invSeg = 'gifts'; switchTab('rentals'); }, activity: () => { state.invSeg = 'history'; switchTab('rentals'); },
    offer: () => openLink(app.offer_url), balance: () => openView('balance'), topup: () => openView('balance'),
    favorites: () => openView('favorites'), notices: () => openView('notices'),
    referral: () => openView('referral'), top: () => switchTab('top'), guide: () => openView('guide'),
    premium: () => { state.starsSeg = 'premium'; state.category = 'stars'; switchTab('catalog'); },
    admin: () => (app.admin_panel_url ? openLink(app.admin_panel_url) : switchTab('admin')),
    developer: () => openTg(DEVELOPER),
  };
  view.querySelectorAll('[data-row]').forEach(b => b.onclick = () => actions[b.dataset.row]?.());
  const fill = (id, text) => { const el = $(`#${id}`, view); if (el) el.textContent = text; };
  api.orders().then(r => fill('pf-orders', num(r.items.length))).catch(() => fill('pf-orders', '—'));
  api.purchases().then(r => fill('pf-buys', num((r.items || []).length))).catch(() => fill('pf-buys', '—'));
  api.referral().then(r => {
    const p = String(Number(r.percent) || 0);
    fill('pf-refs', num(r.invited));
    fill('pf-inv-title', t('pf.invite_title', { p }));
    fill('pf-earn', t('pf.earn_d', { p, sum: money(r.earned_uzs) }));
  }).catch(() => { fill('pf-refs', '—'); fill('pf-earn', ''); });
  api.leaderboard().then(r => fill('pf-rank', t('pf.rank_d', { rank: r.me?.rank ? `#${r.me.rank}` : t('pf.rank_none') })))
    .catch(() => fill('pf-rank', ''));
}

// ------------------------------------------------------------------ language
function langSheet() {
  let choice = lang;
  const options = [['uz', 'UZ', 'Uzbek', "O'zbek"], ['en', 'GB', 'English', 'English'], ['ru', 'RU', 'Russian', 'Русский']];
  const html = `<div class="hero-art" style="width:110px;height:110px">${art.globe}</div>
    <h3>${esc(t('lang.title'))}</h3><p class="sub">${esc(t('lang.subtitle'))}</p>
    <div id="opts">${options.map(([code, flag, name, native]) => `<button class="radio-row ${code === choice ? 'active' : ''}" data-lang="${code}">
      <span class="radio"></span><div><b><span class="code">${flag}</span>${esc(name)}</b><small>${esc(native)}</small></div></button>`).join('')}</div>
    <button class="btn mt" id="confirm-lang">${esc(t('lang.confirm'))}</button>`;
  openSheet(html, (sheet, close) => {
    sheet.querySelectorAll('[data-lang]').forEach(b => b.onclick = () => {
      choice = b.dataset.lang; haptic();
      sheet.querySelectorAll('[data-lang]').forEach(x => x.classList.toggle('active', x.dataset.lang === choice));
    });
    $('#confirm-lang', sheet).onclick = async () => {
      close();
      if (choice === lang) return;
      await loadLang(choice);
      api.setLang(choice).catch(() => {});
      if (state.me) state.me.user.lang = choice;
      render();
      toast(t('lang.changed'));
    };
  });
}

// ------------------------------------------------------------------ mandatory channels
function subscribeGate(channels) {
  let el = $('#subgate');
  if (!el) { el = document.createElement('div'); el.id = 'subgate'; document.body.append(el); }
  lockScroll();
  const draw = (list, note = '') => {
    el.innerHTML = `<div class="sg-card">
      <img class="sg-logo" src="/static/img/logo.webp" alt="">
      <h2>${esc(t('sub.title'))}</h2><p>${esc(t('sub.text'))}</p>
      <div class="sg-list">${list.map(c => `<button class="sg-ch" data-url="${esc(c.url)}">
        <span class="sg-ico">${icons.telegram}</span><b>${esc(c.title)}</b><span class="sg-join">${esc(t('sub.join'))}</span></button>`).join('')}</div>
      ${note ? `<p class="sg-note">${esc(note)}</p>` : ''}
      <button class="btn" id="sg-check">${esc(t('sub.check'))}</button></div>`;
    el.querySelectorAll('[data-url]').forEach(b => b.onclick = () => {
      haptic(); const url = b.dataset.url;
      if (url && tg?.openTelegramLink && url.startsWith('https://t.me/')) tg.openTelegramLink(url); else if (url) openLink(url);
    });
    $('#sg-check', el).onclick = async e => {
      e.target.disabled = true;
      try {
        const r = await api.subscription();
        if (r.ok) {
          haptic('medium'); el.remove(); unlockScroll(); toast(t('sub.ok'));
          state.me = await api.me(); render();
          return;
        }
        try { tg?.HapticFeedback?.notificationOccurred('error'); } catch { /* noop */ }
        draw(r.channels, t('sub.not_yet'));
      } catch (err) { toast(errText(err), true); e.target.disabled = false; }
    };
  };
  draw(channels);
}
window.addEventListener('need-subscribe', e => { if (e.detail?.length) subscribeGate(e.detail); });

// ------------------------------------------------------------------ channel invite popup (after the intro animation)
const PROMO_KEY = 'gr_promo_';
function channelPromo(c) {
  const until = Number((() => { try { return localStorage.getItem(PROMO_KEY + c.username); } catch { return 0; } })() || 0);
  if (until > Date.now() || $('#subgate')) return;
  const remember = days => { try { localStorage.setItem(PROMO_KEY + c.username, String(Date.now() + days * 86400000)); } catch { /* private mode */ } };
  const avatar = c.photo ? `<img src="${esc(c.photo)}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('img'),{src:'/static/img/logo.webp',className:'logo'}))">`
    : '<img class="logo" src="/static/img/logo.webp" alt="">';
  const verified = '<svg class="cp-ver" viewBox="0 0 24 24"><path d="M12 1.8l2.6 1.9 3.2-.2 1 3.1 2.6 1.9-1 3.1 1 3.1-2.6 1.9-1 3.1-3.2-.2L12 22.2l-2.6-1.9-3.2.2-1-3.1L2.6 15.5l1-3.1-1-3.1 2.6-1.9 1-3.1 3.2.2Z" fill="#2b8cff"/><path d="m7.8 12.2 2.8 2.8 5.6-5.8" stroke="#fff" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const html = `<div class="cp">
      <span class="cp-badge">@${esc(c.username)}</span>
      <div class="cp-brand"><span class="cp-ava">${avatar}</span><b>${verified}${esc(c.title)}</b></div>
      <h3>${esc(t('promo.title'))}</h3><p>${esc(t('promo.text'))}</p>
      <button class="btn cp-join" id="cp-join">${esc(t('promo.join'))}</button></div>`;
  openSheet(html, (sheet, close) => {
    sheet.classList.add('promo-sheet');
    sheet.parentElement.classList.add('gift-ov');
    $('.sheet-close', sheet).addEventListener('click', () => remember(1));        // closed: ask again tomorrow
    sheet.parentElement.addEventListener('click', e => { if (e.target === sheet.parentElement) remember(1); });
    $('#cp-join', sheet).onclick = () => {
      haptic('medium'); remember(30);                                              // joined: don't nag for a month
      if (tg?.openTelegramLink) tg.openTelegramLink(c.url); else openLink(c.url);
      close();
    };
  });
}

// ------------------------------------------------------------------ boot
function hideSplash() {
  const el = $('#splash');
  if (!el) return;
  // wait until the intro animation (js/splash.js) has finished, then fade out
  const go = () => { if (!el.isConnected) return; el.classList.add('hide'); setTimeout(() => el.remove(), 380); };
  if (window.__splashDone) go(); else window.addEventListener('splash:done', go, { once: true });
}

// Telegram safe areas (Bot API 8.0+, fullscreen): expose them to CSS as --tg-top / --tg-bottom.
function syncSafeArea() {
  const sa = tg?.safeAreaInset || {}, csa = tg?.contentSafeAreaInset || {};
  const root = document.documentElement.style;
  root.setProperty('--tg-top', `${(sa.top || 0) + (csa.top || 0)}px`);
  root.setProperty('--tg-bottom', `${(sa.bottom || 0) + (csa.bottom || 0)}px`);
}

async function boot() {
  if (tg) {
    tg.ready(); tg.expand();
    try { tg.setHeaderColor('#0F1115'); tg.setBackgroundColor('#0F1115'); tg.setBottomBarColor?.('#0F1115'); } catch { /* old client */ }
    syncSafeArea();
    try { tg.onEvent('safeAreaChanged', syncSafeArea); tg.onEvent('contentSafeAreaChanged', syncSafeArea); } catch { /* old client */ }
    try { tg.disableVerticalSwipes?.(); } catch { /* old client */ }
    tg.BackButton?.onClick(goBack);
  }
  const params = new URLSearchParams(location.search);
  const startParam = tg?.initDataUnsafe?.start_param || '';
  // ask for the gift list at once, in parallel with the profile, when the app opens on the market
  if (!params.get('tab') && !params.get('order') && !params.get('admin') && !startParam.startsWith('order_')) {
    state.giftsPrefetch = { key: JSON.stringify(filterParams()), page: api.gifts({ ...filterParams(), cursor: null }).catch(() => null) };
  }
  try {
    state.me = await api.me();
  } catch (e) {
    await loadLang(tg?.initDataUnsafe?.user?.language_code || 'uz');
    $('#view').innerHTML = `<div class="card hero mt2"><div class="hero-art">${art.giftBox}</div><h2>RentaGift</h2><p>${esc(errText(e))}</p></div>`;
    hideSplash();
    return;
  }
  await loadLang(state.me.user.lang);
  document.title = state.me.app.name;
  if (params.get('admin') && state.me.user.is_admin) state.tab = 'admin';
  else if (['balance', 'referral'].includes(params.get('tab'))) state.view = { name: params.get('tab') };
  else if (params.get('tab')) state.tab = params.get('tab');
  const orderId = params.get('order') || (startParam.startsWith('order_') ? startParam.slice(6) : '');
  if (orderId && state.tab !== 'admin') state.view = { name: 'order', id: Number(orderId) };
  if (orderId && params.get('extend')) state.autoExtend = Number(orderId);
  if (state.tab === 'admin' && orderId) state.adminFocus = Number(orderId);
  if (state.tab === 'rentals' && params.get('tab') === 'rentals' && !orderId) state.invSeg = 'history';
  await render();
  hideSplash();
  if (state.me.subscribe?.length) subscribeGate(state.me.subscribe);
  else if (state.me.channel_promo) {
    const show = () => setTimeout(() => channelPromo(state.me.channel_promo), 450);
    if (!$('#splash') || window.__splashDone) show(); else window.addEventListener('splash:done', show, { once: true });
  }
  // came back right after getting something (e.g. Android finished the login in the browser and the app closed):
  // the server asks only about what was finished in the last minutes, once
  setTimeout(askReview, 4000);
  const reviewRef = params.get('review') || (startParam.startsWith('review_') ? startParam.slice(7) : '');
  if (/^(order|purchase)_\d+$/.test(reviewRef)) setTimeout(() => openReviews(reviewRef), 600);
  const sharedGift = params.get('g') || (startParam.startsWith('g_') ? startParam.slice(2) : '');
  if (sharedGift) api.gift(sharedGift).then(giftSheet).catch(e => toast(errText(e), true));
}

// Never leave the user stuck on the splash: hide it even if boot fails or hangs.
boot().catch((e) => { console.error(e); hideSplash(); });
setTimeout(hideSplash, 15000);
