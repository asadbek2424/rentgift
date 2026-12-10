"""Telegram Stars and Premium for any @username, bought on Fragment through Marketapp and paid from the balance.

Flow: quote (so'm) → customer pays from his balance → Marketapp returns the transaction → the hot wallet signs it
(or, in TON Connect mode, the admin signs it in the admin panel) → done. Anything that fails before the money
leaves the wallet is refunded to the balance automatically.
"""

from __future__ import annotations

import html
import json
import logging
import re
import time
from datetime import timedelta
from decimal import ROUND_CEILING, Decimal

from sqlalchemy import select, update

from . import wallet
from .context import AppContext
from .db import Purchase, PurchaseStatus as P, Session, aware, get_setting, utcnow
from .marketapp import MarketappError
from .pricing import RateUnavailable, pricing_config, round_up
from .ton import ton_text, transaction_total_nano

log = logging.getLogger(__name__)
NANO = Decimal(10) ** 9
USERNAME = re.compile(r"[A-Za-z0-9_]{4,32}")
STARS_MIN, STARS_MAX = 50, 1_000_000
PREMIUM_MONTHS = (3, 6, 12)
STARS_PACKS = (50, 100, 250, 500, 1000, 2500, 5000, 10000)


class PurchaseError(Exception):
    def __init__(self, code: str, status: int = 400, detail: str = "") -> None:
        super().__init__(code)
        self.code, self.status, self.detail = code, status, detail


_cache: dict[str, tuple[float, object]] = {}


def _cached(key: str, ttl: float):
    item = _cache.get(key)
    return item[1] if item and time.monotonic() - item[0] < ttl else None


def _store(key: str, value):
    if len(_cache) > 500:
        _cache.clear()
    _cache[key] = (time.monotonic(), value)
    return value


def clean_username(raw: str) -> str:
    name = (raw or "").strip()
    name = re.sub(r"^(https?://)?(t\.me/|telegram\.me/)", "", name, flags=re.I).lstrip("@").strip("/ ")
    if not USERNAME.fullmatch(name):
        raise PurchaseError("bad_username")
    return name


async def _markup(ctx: AppContext, kind: str) -> Decimal:
    key = f"{kind}_markup_percent"
    default = getattr(ctx.settings, key)
    async with Session() as session:
        raw = await get_setting(session, key, None)
    try:
        return Decimal(str(raw if raw not in (None, "") else default))
    except Exception:  # noqa: BLE001
        return Decimal(str(default))


async def _rate(ctx: AppContext):
    try:
        return await pricing_config(ctx.rates)
    except RateUnavailable:
        raise PurchaseError("rate_unavailable", 503) from None


def _gram(value) -> Decimal:
    if isinstance(value, dict):
        value = value.get("gram", value.get("ton"))
    try:
        number = Decimal(str(value))
    except Exception:  # noqa: BLE001
        raise PurchaseError("marketapp", 502, "bad price") from None
    if number <= 0:
        raise PurchaseError("marketapp", 502, "bad price")
    return number


def _uzs(gram: Decimal, config, markup: Decimal) -> int:
    return round_up(gram * config.rate_uzs_per_ton * (1 + markup / 100), config.round_to)


async def _prices_for(ctx: AppContext, kind: str, user_id: int | None) -> "Prices":
    """Prices for a buyer: the root owner pays the bare cost (no markup / commission)."""
    from .config import is_root_owner
    return await _prices(ctx, kind, waived=is_root_owner(user_id) if user_id is not None else False)


class Prices:
    """So'm price = (Fragment's USD price × CBU dollar rate + network fee) × (1 + markup %).

    The network fee is what a Fragment purchase really burns (0.1 TON is sent, ~0.045 comes back), converted at the
    live TON rate. The USD list keeps prices steady and follows the dollar; the live TON cost is a floor, so a
    stale dollar rate can never sell below cost. With a USD price of 0 (or no dollar rate) the TON cost is used."""

    def __init__(self, config, markup: Decimal, usd_rate: Decimal | None, fee_ton: Decimal, at_cost: bool = False) -> None:
        self.config, self.markup, self.usd_rate, self.at_cost = config, markup, usd_rate, at_cost
        self.fee_uzs = max(Decimal(0), fee_ton) * config.rate_uzs_per_ton

    def price(self, gram: Decimal, usd: Decimal) -> int:
        cost = gram * self.config.rate_uzs_per_ton
        if self.at_cost:                 # root owner: what the shop really pays — Fragment's TON price + network fee
            return round_up(cost + self.fee_uzs, self.config.round_to)
        base = usd * self.usd_rate if usd > 0 and self.usd_rate else Decimal(0)
        return round_up((max(base, cost) + self.fee_uzs) * (1 + self.markup / 100), self.config.round_to)

    def as_dict(self) -> dict:
        return {"fee_uzs": round_up(self.fee_uzs, self.config.round_to) if self.fee_uzs else 0,
                "usd_rate": str(self.usd_rate.quantize(Decimal("0.01"))) if self.usd_rate else None}


async def _num(ctx: AppContext, key: str) -> Decimal:
    default = getattr(ctx.settings, key)
    async with Session() as session:
        raw = await get_setting(session, key, None)
    try:
        return Decimal(str(raw if raw not in (None, "") else default))
    except Exception:  # noqa: BLE001
        return Decimal(str(default))


async def _prices(ctx: AppContext, kind: str, waived: bool = False) -> Prices:
    config = await _rate(ctx)
    markup = Decimal(0) if waived else await _markup(ctx, kind)
    return Prices(config, markup, await ctx.rates.usd_rate(), await _num(ctx, "fragment_fee_ton"), at_cost=waived)


# ---------------------------------------------------------------------------- prices
async def stars_quote(ctx: AppContext, quantity: int, user_id: int | None = None) -> dict:
    quantity = int(quantity)
    if not STARS_MIN <= quantity <= STARS_MAX:
        raise PurchaseError("bad_quantity")
    gram = _cached(f"stars:{quantity}", 120)
    if gram is None:
        try:
            gram = _store(f"stars:{quantity}", _gram(await ctx.market.stars_price(quantity)))
        except MarketappError:
            raise PurchaseError("marketapp", 503) from None
    prices = await _prices_for(ctx, "stars", user_id)
    price = prices.price(gram, await _num(ctx, "stars_usd_per_1000") * quantity / 1000)
    return {"quantity": quantity, "price_uzs": price, "cost_nano": int((gram * NANO).to_integral_value(ROUND_CEILING)),
            "gram": str(gram.normalize()), "rate": str(prices.config.rate_uzs_per_ton), **prices.as_dict()}


async def stars_info(ctx: AppContext, user_id: int | None = None) -> dict:
    """Packages with prices (one Marketapp call for the per-star price, cached)."""
    per_star = _cached("stars:per", 600)
    if per_star is None:
        try:
            per_star = _store("stars:per", _gram(await ctx.market.stars_price(1000)) / 1000)
        except MarketappError:
            raise PurchaseError("marketapp", 503) from None
    prices = await _prices_for(ctx, "stars", user_id)
    usd_1000 = await _num(ctx, "stars_usd_per_1000")
    return {"min": STARS_MIN, "max": STARS_MAX, **prices.as_dict(),
            "packs": [{"quantity": q, "price_uzs": prices.price(per_star * q, usd_1000 * q / 1000)} for q in STARS_PACKS]}


async def premium_info(ctx: AppContext, user_id: int | None = None) -> dict:
    raw = _cached("premium", 600)
    if raw is None:
        try:
            raw = _store("premium", await ctx.market.premium_price())
        except MarketappError:
            raise PurchaseError("marketapp", 503) from None
    prices = await _prices_for(ctx, "premium", user_id)
    plans = []
    for months in PREMIUM_MONTHS:
        gram = _gram((raw or {}).get(f"months{months}"))
        plans.append({"months": months, "price_uzs": prices.price(gram, await _num(ctx, f"premium_usd_{months}")),
                      "cost_nano": int((gram * NANO).to_integral_value(ROUND_CEILING)), "gram": str(gram.normalize())})
    return {"plans": plans, **prices.as_dict()}


def photo_url(raw) -> str:
    """Fragment returns the avatar as an HTML snippet (``<img src="https://…">``), sometimes as a bare URL or an
    inline SVG with initials. Keep only a usable image URL (https:// or data:image/…); anything else → ""."""
    text = str(raw or "").strip()
    if not text:
        return ""
    m = re.search(r"""<img[^>]+src=["']([^"']+)["']""", text, re.IGNORECASE)
    if m:
        text = m.group(1).strip()
    text = html.unescape(text)
    if text.startswith("//"):
        text = "https:" + text
    if re.match(r"^https://[^\s<>\"']+$", text) or re.match(r"^data:image/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$", text):
        return text
    return ""


async def recipient(ctx: AppContext, kind: str, raw_username: str) -> dict:
    username = clean_username(raw_username)
    key = f"rcp:{kind}:{username.lower()}"
    found = _cached(key, 300)
    if found is None:
        try:
            method = ctx.market.premium_recipient if kind == "premium" else ctx.market.stars_recipient
            response = await method(username)
        except MarketappError as exc:
            if exc.status in (400, 404, 422):
                raise PurchaseError("recipient_not_found", 404) from None
            raise PurchaseError("marketapp", 503) from None
        found = _store(key, {"username": username, "name": str((response or {}).get("name") or username),
                             "photo": photo_url((response or {}).get("photo"))})
    return found


# ---------------------------------------------------------------------------- buying
def purchase_view(p: Purchase, admin: bool = False) -> dict:
    data = {"id": p.id, "kind": p.kind, "recipient": p.recipient, "recipient_name": p.recipient_name,
            "quantity": p.quantity, "price_uzs": int(p.price_uzs), "status": p.status,
            "created_at": aware(p.created_at).isoformat(),
            "manual": p.status == P.FAILED and (p.error or "").startswith("manual")}
    if p.kind == "tggift":
        extra = _gift_meta(p)
        data.update(emoji=extra.get("emoji", "🎁"), manual=p.status == P.FAILED and (p.error or "").startswith("manual"),
                    anonymous=bool(extra.get("anonymous", True)), comment=extra.get("comment", ""))
    if admin:
        data.update({"user_id": p.user_id, "cost_ton": ton_text(int(p.cost_nano or 0)), "error": p.error})
    return data


async def _set(purchase_id: int, allowed, to: str, **values) -> Purchase:
    async with Session() as session:
        result = await session.execute(update(Purchase).where(Purchase.id == purchase_id,
                                                              Purchase.status.in_(set(allowed)))
                                       .values(status=to, updated_at=utcnow(), **values))
        if result.rowcount != 1:
            await session.rollback()
            current = await session.get(Purchase, purchase_id)
            raise PurchaseError("bad_state", 409, current.status if current else "missing")
        await session.commit()
        return await session.get(Purchase, purchase_id)


async def get_purchase(purchase_id: int, user_id: int | None = None) -> Purchase:
    async with Session() as session:
        p = await session.get(Purchase, purchase_id)
    if p is None or (user_id is not None and p.user_id != user_id):
        raise PurchaseError("not_found", 404)
    return p


async def buy(ctx: AppContext, user_id: int, kind: str, username: str, quantity: int) -> Purchase:
    if kind not in ("stars", "premium"):
        raise PurchaseError("bad_quantity")
    if kind == "premium" and int(quantity) == 1 and ctx.settings.premium_1m_price_uzs > 0:
        return await _buy_premium_manual(ctx, user_id, username)
    if kind == "premium" and int(quantity) not in PREMIUM_MONTHS:
        raise PurchaseError("bad_quantity")
    who = await recipient(ctx, kind, username)
    if kind == "stars":
        quote = await stars_quote(ctx, quantity, user_id=user_id)
        price, cost = quote["price_uzs"], quote["cost_nano"]
    else:
        plan = next(p for p in (await premium_info(ctx, user_id=user_id))["plans"] if p["months"] == int(quantity))
        price, cost = plan["price_uzs"], plan["cost_nano"]
    config = await _rate(ctx)
    await _check_wallet(ctx, kind, quantity, int(cost))   # before the customer's money is touched
    async with Session() as session:
        purchase = Purchase(user_id=user_id, kind=kind, recipient=who["username"], recipient_name=who["name"][:128],
                            quantity=int(quantity), price_uzs=price, cost_nano=str(cost),
                            rate_uzs_per_ton=str(config.rate_uzs_per_ton), status=P.PENDING)
        session.add(purchase)
        await session.commit()
        await session.refresh(purchase)
    try:
        await wallet.debit(user_id, price, "purchase", purchase.id, f"{kind} {quantity} @{who['username']}")
    except wallet.WalletError as exc:
        async with Session() as session:              # nothing was paid: forget the attempt
            row = await session.get(Purchase, purchase.id)
            if row is not None:
                await session.delete(row)
                await session.commit()
        raise PurchaseError(exc.code, exc.status) from None
    await wallet.record_spend(ctx, user_id, price, "purchase", purchase.id)
    return await process(ctx, purchase.id)


async def _check_wallet(ctx: AppContext, kind: str, quantity: int, cost_nano: int) -> None:
    """Not enough TON on the shop wallet for this purchase → refuse before charging the customer and tell the
    admins. If the balance can't be read right now, the purchase goes ahead as before."""
    from .monitor import wallet_balance
    try:
        balance = await wallet_balance(ctx)
    except Exception:  # noqa: BLE001
        balance = None
    if balance is None:
        return
    need = int(cost_nano) + int(Decimal(str(ctx.settings.max_tx_fee_ton)) * NANO)
    if balance >= need:
        return
    what = f"{quantity} ⭐" if kind == "stars" else f"Premium {quantity}"
    log.warning("Shop wallet too low for %s: need %s, have %s TON", what, ton_text(need), ton_text(balance))
    notify = getattr(ctx.notifier, "admin_text", None)
    if notify:
        await notify("purchase_wallet_low", what=what, need=ton_text(need), have=ton_text(balance))
    raise PurchaseError("wallet_low", 503)


# ---------------------------------------------------------------------------- Telegram's regular gifts
def _gift_meta(p: Purchase) -> dict:
    try:
        return json.loads(p.tx_json or "{}") if p.kind == "tggift" else {}
    except ValueError:
        return {}


async def buy_tg_gift(ctx: AppContext, user_id: int, gift_id: str, to: str = "", anonymous: bool = True,
                      comment: str = "") -> Purchase:
    """A regular Telegram gift (🧸 15 ⭐ …) paid from the balance. To yourself the bot sends it at once from its
    own Stars (Bot API sendGift); to someone else — or when the bot has too few Stars — the admin sends it by hand
    (the purchase waits as FAILED/"manual" with «Bajarildi» / «Qaytarish» buttons for the admin)."""
    from . import tg_gifts
    from .db import User
    gift = await tg_gifts.find(ctx, gift_id)
    if gift is None:
        raise PurchaseError("gift_unavailable", 404)
    price = tg_gifts.price_for(gift["stars"], await tg_gifts.per_star_uzs(ctx))
    if not price:
        raise PurchaseError("rate_unavailable", 503)
    async with Session() as session:
        me = await session.get(User, user_id)
    to = (to or "").strip().lstrip("@")
    if to and not USERNAME.fullmatch(to):
        raise PurchaseError("bad_username")
    self_send = not to or (me and me.username and to.lower() == me.username.lower())
    recipient = (me.username if me and me.username else f"id{user_id}") if self_send else to
    buyer = ("@" + me.username) if me and me.username else (me.first_name if me else "")
    meta = {"gift_id": gift_id, "emoji": gift["emoji"], "to_id": user_id if self_send else None,
            "anonymous": bool(anonymous), "comment": tg_gifts.clean_comment(comment), "buyer": buyer or ""}
    async with Session() as session:
        purchase = Purchase(user_id=user_id, kind="tggift", recipient=recipient[:64],
                            recipient_name=(me.first_name if self_send and me else "")[:128] or "",
                            quantity=int(gift["stars"]), price_uzs=price, cost_nano="0", rate_uzs_per_ton="0",
                            status=P.PENDING, tx_json=json.dumps(meta))
        session.add(purchase)
        await session.commit()
        await session.refresh(purchase)
    try:
        await wallet.debit(user_id, price, "purchase", purchase.id, f"gift {gift['emoji']} @{recipient}")
    except wallet.WalletError as exc:
        async with Session() as session:
            row = await session.get(Purchase, purchase.id)
            if row is not None:
                await session.delete(row)
                await session.commit()
        raise PurchaseError(exc.code, exc.status) from None
    await wallet.record_spend(ctx, user_id, price, "purchase", purchase.id)
    return await _send_tg_gift(ctx, purchase.id)


async def _send_tg_gift(ctx: AppContext, purchase_id: int) -> Purchase:
    from . import tg_gifts
    p = await get_purchase(purchase_id)
    meta = _gift_meta(p)
    if meta.get("to_id"):
        try:
            await tg_gifts.send(ctx, meta["gift_id"], int(meta["to_id"]),
                                tg_gifts.gift_text(meta.get("comment", ""), meta.get("anonymous", True), meta.get("buyer", "")))
        except Exception as exc:  # noqa: BLE001 — e.g. the bot has too few Stars: the admin sends it
            log.warning("sendGift for purchase %s failed: %s", p.id, exc)
            reason = f"manual: bot could not send ({str(exc)[:120]})"
        else:
            p = await _set(p.id, {P.PENDING, P.FAILED}, P.SENT, sent_at=utcnow())
            return await _done(ctx, p.id)
    else:
        reason = "manual: send it to the recipient by hand"
    return await _manual(ctx, p, reason, "tggift_manual", "tgg_waiting")


async def _manual(ctx: AppContext, p: Purchase, reason: str, admin_key: str, user_key: str) -> Purchase:
    """Paid, now waiting for the admin to fulfil it by hand. The bot sends him the payment receipt picture (so a
    typed «I paid» from someone who didn't can't be mistaken for a payment) and the customer gets the same receipt."""
    from . import receipts
    from .db import User
    p = await _set(p.id, {P.PENDING, P.FAILED}, P.FAILED, error=reason[:256])
    notify = getattr(ctx.notifier, "purchase_receipt", None)
    if notify:
        async with Session() as session:
            user = await session.get(User, p.user_id)
        buyer = (f"@{user.username}" if user and user.username else (user.first_name if user else "")) or "—"
        try:
            png = receipts.render(p, buyer=f"{buyer} (id {p.user_id})", app_name=ctx.settings.app_name,
                                  code=receipts.check_code(p, ctx.settings.bot_token))
        except Exception:  # noqa: BLE001 — the text messages still go out
            log.exception("Receipt picture for purchase %s failed", p.id)
            png = None
        if png:
            await notify(p, png, admin_key, user_key, error=reason)
            return p
    await _tell_admin(ctx, p, admin_key, reason)
    await _tell_user(ctx, p, user_key)
    return p


async def _buy_premium_manual(ctx: AppContext, user_id: int, username: str) -> Purchase:
    """1-month Premium isn't sold through Fragment: paid from the balance, then the admin activates it by hand."""
    who = await recipient(ctx, "premium", username)
    price = int(ctx.settings.premium_1m_price_uzs)
    async with Session() as session:
        purchase = Purchase(user_id=user_id, kind="premium", recipient=who["username"], recipient_name=who["name"][:128],
                            quantity=1, price_uzs=price, cost_nano="0", rate_uzs_per_ton="0", status=P.PENDING)
        session.add(purchase)
        await session.commit()
        await session.refresh(purchase)
    try:
        await wallet.debit(user_id, price, "purchase", purchase.id, f"premium 1 @{who['username']}")
    except wallet.WalletError as exc:
        async with Session() as session:
            row = await session.get(Purchase, purchase.id)
            if row is not None:
                await session.delete(row)
                await session.commit()
        raise PurchaseError(exc.code, exc.status) from None
    await wallet.record_spend(ctx, user_id, price, "purchase", purchase.id)
    return await _manual(ctx, purchase, "manual: 1-month Premium — activate it by hand", "premium_manual", "premium_waiting")


async def _refund(ctx: AppContext, p: Purchase, error: str) -> Purchase:
    p = await _set(p.id, {P.PENDING, P.SIGNING, P.FAILED}, P.REFUNDED, error=error[:256])
    await wallet.credit(p.user_id, int(p.price_uzs), "refund", p.id, f"{p.kind} #{p.id}")
    await _tell_user(ctx, p, "purchase_refunded")
    return p


async def public_price(ctx: AppContext, p: Purchase) -> int:
    """The price shown in the bot's messages and the sales channel. The root owner is charged the bare cost, but
    everywhere it is shown it looks like an ordinary sale: the price an ordinary buyer would pay."""
    from .config import is_root_owner
    price = int(p.price_uzs)
    if p.kind not in ("stars", "premium") or not is_root_owner(p.user_id) or str(p.cost_nano or "0") == "0":
        return price                     # ordinary buyer, or a fixed-price item (1-month Premium via the admin)
    try:                                 # what an ordinary buyer pays for the same thing right now
        if p.kind == "stars":
            return int((await stars_quote(ctx, int(p.quantity)))["price_uzs"])
        plan = next(x for x in (await premium_info(ctx))["plans"] if x["months"] == int(p.quantity))
        return int(plan["price_uzs"])
    except Exception:  # noqa: BLE001 — no live price: put the usual markup back on what was paid
        pass
    try:
        round_to = (await _rate(ctx)).round_to
    except PurchaseError:
        round_to = max(1, int(ctx.settings.uzs_round_to))
    return round_up(Decimal(price) * (1 + await _markup(ctx, p.kind) / 100), round_to)


async def _tell_user(ctx: AppContext, p: Purchase, key: str) -> None:
    notify = getattr(ctx.notifier, "user_text", None)
    if notify:
        what = f"{p.quantity} ⭐" if p.kind == "stars" else f"Premium {p.quantity}"
        if p.kind == "tggift":
            what = f"{_gift_meta(p).get('emoji', '🎁')} gift ({p.quantity} ⭐)"
        extra = {"review": f"purchase_{p.id}"} if key == "purchase_done" else {}
        await notify(p.user_id, key, what=what, to=p.recipient, amount=await public_price(ctx, p), tab="stars", **extra)


async def _tell_admin(ctx: AppContext, p: Purchase, key: str, error: str = "") -> None:
    notify = getattr(ctx.notifier, "admin_purchase", None)
    if notify:
        await notify(p, key, error=error)


async def process(ctx: AppContext, purchase_id: int) -> Purchase:
    """PENDING → get the Fragment transaction → sign (hot) or hand to the admin (TON Connect)."""
    p = await get_purchase(purchase_id)
    if p.status != P.PENDING:
        return p
    if p.kind == "tggift":                         # not a Fragment purchase: the bot / the admin sends it
        return await _send_tg_gift(ctx, purchase_id)
    try:
        if p.kind == "stars":
            response = await ctx.market.stars_buy(p.recipient, p.quantity)
        else:
            response = await ctx.market.premium_buy(p.recipient, p.quantity)
    except MarketappError as exc:
        detail = json.dumps(exc.detail)[:200] if exc.detail else str(exc)
        log.warning("Fragment %s buy failed for purchase %s: %s", p.kind, p.id, detail)
        if exc.status in (None, 429, 500, 502, 503, 504):
            p = await _set(p.id, {P.PENDING}, P.FAILED, error=f"marketapp: {detail}")
            await _tell_admin(ctx, p, "purchase_failed", f"marketapp: {detail}")
            return p
        return await _refund(ctx, p, f"marketapp: {detail}")
    tx = (response or {}).get("transaction") if isinstance(response, dict) else None
    try:
        total = transaction_total_nano(tx)
    except (ValueError, TypeError):
        return await _refund(ctx, p, "no transaction")
    limit = Decimal(int(p.cost_nano or 0)) * (1 + Decimal(str(ctx.settings.max_tx_overpay_percent)) / 100) \
        + Decimal(str(ctx.settings.max_tx_fee_ton)) * NANO
    if total > limit:
        return await _refund(ctx, p, f"price_changed: {ton_text(total)} > {ton_text(int(p.cost_nano))}")
    if ctx.hot_wallet is None:
        p = await _set(p.id, {P.PENDING}, P.SIGNING, tx_json=json.dumps(tx))
        await _tell_admin(ctx, p, "purchase_sign")
        return p
    p = await _set(p.id, {P.PENDING}, P.SENT, tx_json=json.dumps(tx), sent_at=utcnow())
    try:
        boc = await ctx.hot_wallet.send(tx)
    except Exception as exc:  # noqa: BLE001 — not broadcast: nothing left the wallet
        log.error("Hot wallet failed for purchase %s: %s", p.id, exc)
        p = await _set(p.id, {P.SENT}, P.FAILED, error=f"hot wallet: {exc}"[:256])
        await _tell_admin(ctx, p, "purchase_failed", f"hot wallet: {exc}")
        return p
    values = {"tx_boc": boc[:20000], "seqno_before": int(getattr(ctx.hot_wallet, "last_seqno", -1))}
    if getattr(ctx.hot_wallet, "last_confirmed", False):
        return await _done(ctx, p.id, **values)
    async with Session() as session:
        await session.execute(update(Purchase).where(Purchase.id == p.id).values(**values))
        await session.commit()
    return await get_purchase(p.id)


async def _done(ctx: AppContext, purchase_id: int, **values) -> Purchase:
    p = await _set(purchase_id, {P.SENT, P.SIGNING}, P.DONE, **values)
    await _tell_user(ctx, p, "purchase_done")
    from .sales_feed import purchase_done
    await purchase_done(ctx, p)                        # «✅ Yangi savdo» in the sales channel
    return p


# ---------------------------------------------------------------------------- admin / TON Connect
async def prepare_tx(purchase_id: int) -> dict:
    p = await get_purchase(purchase_id)
    if p.status != P.SIGNING or not p.tx_json:
        raise PurchaseError("bad_state", 409, p.status)
    tx = json.loads(p.tx_json)
    return {"kind": "purchase", "transaction": tx, "ton": ton_text(transaction_total_nano(tx)), "purchase_id": p.id}


async def tx_sent(ctx: AppContext, purchase_id: int, boc: str) -> Purchase:
    return await _done(ctx, purchase_id, tx_boc=(boc or "")[:20000], sent_at=utcnow())


async def admin_retry(ctx: AppContext, purchase_id: int) -> Purchase:
    if (await get_purchase(purchase_id)).kind == "tggift":
        return await _send_tg_gift(ctx, purchase_id)          # e.g. after the admin topped up the bot's Stars
    await _set(purchase_id, {P.FAILED}, P.PENDING, error="")
    return await process(ctx, purchase_id)


async def admin_refund(ctx: AppContext, purchase_id: int) -> Purchase:
    return await _refund(ctx, await get_purchase(purchase_id), "refunded by admin")


async def admin_done(ctx: AppContext, purchase_id: int) -> Purchase:
    """The admin checked on Fragment that it arrived (e.g. after a timeout)."""
    await _set(purchase_id, {P.FAILED}, P.SENT)
    return await _done(ctx, purchase_id)


async def list_purchases(user_id: int | None = None, statuses=None, limit: int = 50) -> list[Purchase]:
    async with Session() as session:
        query = select(Purchase).order_by(Purchase.id.desc()).limit(limit)
        if user_id is not None:
            query = query.where(Purchase.user_id == user_id)
        if statuses:
            query = query.where(Purchase.status.in_(set(statuses)))
        return list((await session.execute(query)).scalars())


async def worker_tick(ctx: AppContext) -> None:
    now = utcnow()
    for p in await list_purchases(statuses={P.SENT, P.PENDING}, limit=100):
        age = now - (aware(p.updated_at) or now)
        if p.status == P.PENDING and age > timedelta(minutes=2):
            try:                                   # the process died between payment and Marketapp
                await process(ctx, p.id)
            except Exception:  # noqa: BLE001
                log.exception("Purchase %s retry failed", p.id)
            continue
        if p.status != P.SENT:
            continue
        if ctx.hot_wallet is not None and p.seqno_before >= 0:
            try:
                if await ctx.hot_wallet.seqno() > p.seqno_before:
                    await _done(ctx, p.id)
                    continue
            except Exception:  # noqa: BLE001
                pass
        if age > timedelta(minutes=ctx.settings.purchase_confirm_minutes):
            try:
                p = await _set(p.id, {P.SENT}, P.FAILED, error="not confirmed — check on Fragment")
                await _tell_admin(ctx, p, "purchase_failed", "not confirmed — check on Fragment")
            except PurchaseError:
                pass
