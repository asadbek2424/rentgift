"""Weekly leaderboard: every paid so'm (rentals, extensions, Stars/Premium/gifts) is one point.

A week runs Monday 00:00 → next Monday 00:00, Tashkent time. When a week ends the worker stores its winners
(``LbWeek``), tells the admins and the winners; the admin pays each prize to the winner's balance from the panel.
Prizes per place are a runtime setting (``lb_prizes``: «50000,30000,10000» → 1st, 2nd, 3rd)."""

from __future__ import annotations

import html
import json
import logging
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import func, select

from .db import (LbWeek, Order, OrderStatus as S, Purchase, PurchaseStatus as P, Session, Spend, User, aware,
                 get_setting, set_setting, utcnow)

log = logging.getLogger(__name__)
TZ = ZoneInfo("Asia/Tashkent")
CONFIG_KEY = "lb_config"
NEXT_KEY = "lb_next"
DEFAULT_FUND = 50000
DEFAULT_MIN = 100000                  # nobody under this many points gets a prize
DEFAULT_SPLIT = (50, 30, 20)          # 25 000 / 15 000 / 10 000 so'm
LIST_SIZE = 50
UNDONE_ORDERS = (S.CANCELLED, S.REFUNDED)       # money went back: the points go too
UNDONE_BUYS = (P.REFUNDED,)


class LeaderboardError(Exception):
    def __init__(self, code: str, status: int = 400) -> None:
        super().__init__(code)
        self.code = code
        self.status = status


def week_start(now: datetime | None = None) -> datetime:
    """Monday 00:00 Tashkent of the week ``now`` is in (as an aware datetime)."""
    local = (now or utcnow()).astimezone(TZ)
    monday = (local - timedelta(days=local.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    return monday.astimezone(timezone.utc)     # in UTC: SQLite keeps the clock digits only, never the offset


def _mask(first: str, username: str) -> str:
    name = (first or username or "User").strip()
    if len(name) <= 2:
        return name + "***"
    return name[:2] + "***" + name[-2:] if len(name) > 4 else name[:2] + "***"


def _parse(raw: str | None) -> dict:
    try:
        data = json.loads(raw) if raw else {}
        fund = max(0, int(data.get("fund", DEFAULT_FUND)))
        split = [int(x) for x in data.get("split", DEFAULT_SPLIT) if int(x) > 0][:20]
        enabled = bool(data.get("enabled", True))
        min_points = max(0, int(data.get("min_points", DEFAULT_MIN)))
    except Exception:  # noqa: BLE001
        fund, split, enabled, min_points = DEFAULT_FUND, list(DEFAULT_SPLIT), True, DEFAULT_MIN
    out = {"fund": fund, "split": split, "enabled": enabled, "min_points": min_points}
    if raw and "week_start" in (json.loads(raw) if raw else {}):
        out["week_start"] = json.loads(raw)["week_start"]
    return out


async def _raw(key: str) -> str | None:
    async with Session() as session:
        return await get_setting(session, key, None)


async def config(week: datetime | None = None) -> dict:
    """{fund, split, enabled} of the week starting ``week`` (default: this week).
    The weekly prize pool and how it is shared between places in percent (50/30/20 → 1st/2nd/3rd).
    A plan saved for next week (``lb_next``) takes over once that week begins."""
    week = week or week_start()
    nxt = await _raw(NEXT_KEY)
    if nxt:
        plan = _parse(nxt)
        if plan.get("week_start") and datetime.fromisoformat(plan["week_start"]) <= week:
            plan.pop("week_start", None)
            return plan
    cfg = _parse(await _raw(CONFIG_KEY))
    cfg.pop("week_start", None)
    return cfg


def _check(fund: int, split: list[int]) -> list[int]:
    split = [int(x) for x in split if int(x) > 0][:20]
    if int(fund) < 0 or sum(split) > 100:
        raise LeaderboardError("bad_split")
    return split


async def set_config(fund: int, split: list[int], enabled: bool = True, min_points: int = DEFAULT_MIN) -> dict:
    """Change this week's prizes right now. Nobody under ``min_points`` gets a prize."""
    split = _check(fund, split)
    async with Session() as session:
        await set_setting(session, CONFIG_KEY, json.dumps({"fund": int(fund), "split": split, "enabled": bool(enabled),
                                                           "min_points": max(0, int(min_points))}))
        await session.commit()
    await _promote()
    return await config()


async def set_next(fund: int | None, split: list[int] | None, enabled: bool = True,
                   min_points: int = DEFAULT_MIN) -> dict | None:
    """Plan next week (from next Monday 00:00); ``fund=None`` drops the plan (next week = same as this one)."""
    async with Session() as session:
        if fund is None:
            await set_setting(session, NEXT_KEY, "")
        else:
            clean = _check(fund, split or [])
            start = week_start() + timedelta(days=7)
            await set_setting(session, NEXT_KEY, json.dumps({"fund": int(fund), "split": clean, "enabled": bool(enabled),
                                                             "min_points": max(0, int(min_points)),
                                                             "week_start": start.isoformat()}))
        await session.commit()
    return await next_plan()


async def next_plan() -> dict | None:
    raw = await _raw(NEXT_KEY)
    if not raw:
        return None
    plan = _parse(raw)
    plan["prizes"] = _amounts(plan["fund"], plan["split"])
    return plan


async def _promote() -> None:
    """Once the planned week has begun, the plan becomes the normal setting."""
    raw = await _raw(NEXT_KEY)
    if not raw:
        return
    plan = _parse(raw)
    if plan.get("week_start") and datetime.fromisoformat(plan["week_start"]) <= week_start():
        async with Session() as session:
            await set_setting(session, CONFIG_KEY, json.dumps({k: plan[k] for k in ("fund", "split", "enabled", "min_points")}))
            await set_setting(session, NEXT_KEY, "")
            await session.commit()


def _amounts(fund: int, split: list[int]) -> list[int]:
    return [fund * p // 100 for p in split if fund * p // 100 > 0]


async def prizes(week: datetime | None = None) -> list[int]:
    """Prize of each place in so'm (1st first); none while the leaderboard is switched off."""
    cfg = await config(week)
    return _amounts(cfg["fund"], cfg["split"]) if cfg["enabled"] else []


async def min_points(week: datetime | None = None) -> int:
    return (await config(week))["min_points"]


async def enabled() -> bool:
    return (await config())["enabled"]


async def standings(start: datetime) -> list[dict]:
    """[{user_id, points, last}] for the week from ``start``, best first; refunded payments do not count."""
    end = start + timedelta(days=7)
    async with Session() as session:
        rows = (await session.execute(select(Spend).where(Spend.created_at >= start, Spend.created_at < end))).scalars().all()
        order_ids = {r.ref_id for r in rows if r.kind == "order" and r.ref_id}
        buy_ids = {r.ref_id for r in rows if r.kind == "purchase" and r.ref_id}
        undone_o = set((await session.execute(select(Order.id).where(Order.id.in_(order_ids),
                                                                     Order.status.in_(UNDONE_ORDERS)))).scalars()) if order_ids else set()
        undone_p = set((await session.execute(select(Purchase.id).where(Purchase.id.in_(buy_ids),
                                                                        Purchase.status.in_(UNDONE_BUYS)))).scalars()) if buy_ids else set()
    total: dict[int, list] = {}
    for r in rows:
        if (r.kind == "order" and r.ref_id in undone_o) or (r.kind == "purchase" and r.ref_id in undone_p):
            continue
        slot = total.setdefault(r.user_id, [0, aware(r.created_at)])
        slot[0] += int(r.amount_uzs)
        slot[1] = max(slot[1], aware(r.created_at))
    # more points first; on a tie whoever got there earlier
    ranked = sorted(((uid, pts, last) for uid, (pts, last) in total.items() if pts > 0), key=lambda x: (-x[1], x[2], x[0]))
    return [{"user_id": uid, "points": pts, "last": last} for uid, pts, last in ranked]


async def _users(ids) -> dict[int, User]:
    if not ids:
        return {}
    async with Session() as session:
        return {u.id: u for u in (await session.execute(select(User).where(User.id.in_(list(ids))))).scalars()}


async def board(user_id: int) -> dict:
    """What the Mini App shows: this week's top, the viewer's own place and last week's winners."""
    now = utcnow()
    start = week_start(now)
    rows = await standings(start)
    prize_list = await prizes()
    need = await min_points()
    top = rows[:LIST_SIZE]
    users = await _users([r["user_id"] for r in top] + [user_id])
    items = []
    for i, r in enumerate(top):
        u = users.get(r["user_id"])
        items.append({"rank": i + 1, "name": _mask(u.first_name if u else "", u.username if u else ""),
                      "photo": (u.photo_url if u else "") or "", "points": r["points"],
                      "prize": prize_list[i] if i < len(prize_list) and r["points"] >= need else 0,
                      "me": r["user_id"] == user_id})
    mine = next((i for i, r in enumerate(rows) if r["user_id"] == user_id), None)
    me_user = users.get(user_id)
    if mine:                                    # points to pass the one above
        behind = rows[mine - 1]["points"] - rows[mine]["points"] + 1
    elif mine is None:                          # points to get into the prize places
        behind = rows[len(prize_list) - 1]["points"] + 1 if prize_list and len(rows) >= len(prize_list) else 1
    else:
        behind = 0
    my_points = rows[mine]["points"] if mine is not None else 0
    me = {"rank": mine + 1 if mine is not None else None, "points": my_points,
          "prize": prize_list[mine] if mine is not None and mine < len(prize_list) and my_points >= need else 0,
          "photo": (me_user.photo_url if me_user else "") or "", "behind": behind,
          "to_min": max(0, need - my_points)}       # points still missing to be allowed a prize at all
    last = await last_week()
    return {"week_start": start.isoformat(), "ends_at": (start + timedelta(days=7)).isoformat(),
            "enabled": await enabled(), "prizes": prize_list, "min_points": need, "players": len(rows), "items": items, "me": me,
            "last": [{k: w[k] for k in ("rank", "name", "points", "prize", "photo")} | {"me": w["user_id"] == user_id}
                     for w in (last or {}).get("winners", [])]}


def _week_view(row: LbWeek) -> dict:
    return {"id": row.id, "week_start": aware(row.week_start).isoformat(),
            "ends_at": (aware(row.week_start) + timedelta(days=7)).isoformat(), "winners": json.loads(row.winners or "[]")}


async def last_week() -> dict | None:
    async with Session() as session:
        row = (await session.execute(select(LbWeek).order_by(LbWeek.week_start.desc()).limit(1))).scalar_one_or_none()
    return _week_view(row) if row else None


async def history(limit: int = 12) -> list[dict]:
    async with Session() as session:
        rows = (await session.execute(select(LbWeek).order_by(LbWeek.week_start.desc()).limit(limit))).scalars().all()
    return [_week_view(r) for r in rows]


async def panel_current() -> dict:
    """The admin's live view of this week (real names, ids)."""
    start = week_start()
    rows = (await standings(start))[:LIST_SIZE]
    users = await _users([r["user_id"] for r in rows])
    prize_list = await prizes()
    cfg_min = await min_points()
    return {"week_start": start.isoformat(), "ends_at": (start + timedelta(days=7)).isoformat(), "prizes": prize_list,
            "config": await config(), "next": await next_plan(), "items": [{"rank": i + 1, "user_id": r["user_id"], "points": r["points"],
                       "name": ((users[r["user_id"]].first_name or "") if r["user_id"] in users else "").strip(),
                       "username": users[r["user_id"]].username if r["user_id"] in users else "",
                       "prize": prize_list[i] if i < len(prize_list) and r["points"] >= cfg_min else 0}
                      for i, r in enumerate(rows)]}


async def settle(ctx, now: datetime | None = None) -> dict | None:
    """Close the week that just ended (once): store its winners and tell the admins and the winners.
    Then a plan saved for the new week becomes the normal setting."""
    try:
        return await _settle(ctx, now)
    finally:
        await _promote()


async def _settle(ctx, now: datetime | None) -> dict | None:
    prev = week_start(now) - timedelta(days=7)
    async with Session() as session:
        if (await session.execute(select(func.count(LbWeek.id)).where(LbWeek.week_start == prev))).scalar_one():
            return None
        first_spend = (await session.execute(select(func.min(Spend.created_at)))).scalar_one_or_none()
    if first_spend is None or aware(first_spend) >= prev + timedelta(days=7):
        # the leaderboard started this week: nothing to close yet — remember the empty week so we never look again
        async with Session() as session:
            session.add(LbWeek(week_start=prev, winners="[]"))
            await session.commit()
        return None
    prize_list = await prizes(prev)          # the prizes of the week that ended, not of a plan for the new one
    need = await min_points(prev)
    rows = [r for r in await standings(prev) if r["points"] >= need][:len(prize_list)]   # below the minimum: no prize
    users = await _users([r["user_id"] for r in rows])
    winners = []
    for i, r in enumerate(rows):
        u = users.get(r["user_id"])
        winners.append({"rank": i + 1, "user_id": r["user_id"], "points": r["points"], "prize": prize_list[i],
                        "name": _mask(u.first_name if u else "", u.username if u else ""),
                        "full_name": ((u.first_name or "") if u else "").strip(), "username": (u.username if u else "") or "",
                        "photo": (u.photo_url if u else "") or "", "paid_at": None})
    async with Session() as session:
        session.add(LbWeek(week_start=prev, winners=json.dumps(winners, ensure_ascii=False)))
        try:
            await session.commit()
        except Exception:   # noqa: BLE001 — another worker closed it at the same moment
            return None
    notifier = getattr(ctx, "notifier", None)
    if notifier and prize_list and not winners:
        try:
            await notifier.admin_text("lb_no_winners", min=f"{need:,}".replace(",", " "))
        except Exception as exc:  # noqa: BLE001
            log.warning("leaderboard admin notice failed: %s", exc)
    if notifier and winners:
        lines = "\n".join(f"{w['rank']}. {html.escape(w['full_name'] or w['name'])}"
                          f"{' @' + html.escape(w['username']) if w['username'] else ''} (id <code>{w['user_id']}</code>) — "
                          f"{w['points']:,} ball → {w['prize']:,} so'm".replace(",", " ") for w in winners)
        try:
            await notifier.admin_text("lb_winners", lines=lines)
        except Exception as exc:  # noqa: BLE001
            log.warning("leaderboard admin notice failed: %s", exc)
        for w in winners:
            try:
                await notifier.user_text(w["user_id"], "lb_won", tab="top", rank=w["rank"], amount=w["prize"])
            except Exception as exc:  # noqa: BLE001
                log.warning("leaderboard winner notice failed: %s", exc)
    log.info("Leaderboard week %s closed: %d winners", prev.date(), len(winners))
    return {"week_start": prev.isoformat(), "winners": winners}


async def pay(ctx, week_id: int, rank: int, admin_id: int) -> dict:
    """Admin pays one winner's prize to their balance (once)."""
    from . import wallet
    async with Session() as session:
        row = await session.get(LbWeek, week_id)
        if row is None:
            raise LeaderboardError("not_found", 404)
        winners = json.loads(row.winners or "[]")
        w = next((x for x in winners if x["rank"] == rank), None)
        if w is None:
            raise LeaderboardError("not_found", 404)
        if w.get("paid_at"):
            raise LeaderboardError("already_paid", 409)
        w["paid_at"] = utcnow().isoformat()
        row.winners = json.dumps(winners, ensure_ascii=False)
        await session.commit()      # mark first: a double click never pays twice
    try:
        balance = await wallet.credit(w["user_id"], int(w["prize"]), "prize", week_id, f"leaderboard #{rank} by {admin_id}")
    except Exception:
        async with Session() as session:
            row = await session.get(LbWeek, week_id)
            winners = json.loads(row.winners or "[]")
            for x in winners:
                if x["rank"] == rank:
                    x["paid_at"] = None
            row.winners = json.dumps(winners, ensure_ascii=False)
            await session.commit()
        raise
    notifier = getattr(ctx, "notifier", None)
    if notifier:
        try:
            await notifier.user_text(w["user_id"], "lb_paid", tab="balance", rank=rank, amount=int(w["prize"]), balance=balance)
        except Exception as exc:  # noqa: BLE001
            log.warning("leaderboard paid notice failed: %s", exc)
    async with Session() as session:
        return _week_view(await session.get(LbWeek, week_id))


async def backfill() -> int:
    """First start with the leaderboard: count this week's payments made before the points were recorded."""
    async with Session() as session:
        if (await session.execute(select(func.count(Spend.id)))).scalar_one():
            return 0
        start = week_start()
        paid = (S.PAID, S.RENTING, S.AWAITING_LINK, S.CONNECTING, S.CONNECT_SIGNING, S.ACTIVE, S.EXPIRED, S.EXTENDED)
        orders = (await session.execute(select(Order).where(Order.created_at >= start, Order.status.in_(paid)))).scalars().all()
        buys = (await session.execute(select(Purchase).where(Purchase.created_at >= start, Purchase.status == P.DONE))).scalars().all()
        for o in orders:
            session.add(Spend(user_id=o.user_id, amount_uzs=int(o.amount_uzs), kind="order", ref_id=o.id, created_at=o.created_at))
        for b in buys:
            session.add(Spend(user_id=b.user_id, amount_uzs=int(b.price_uzs), kind="purchase", ref_id=b.id, created_at=b.created_at))
        await session.commit()
    return len(orders) + len(buys)
