"""Customer reviews: a 1–5 star rating and a short comment for a finished rental or purchase.

Only real customers write them — one review per paid thing (``ref`` = ``order_<id>`` / ``purchase_<id>``).
Admins can hide a review in the panel; hidden ones leave the list and the average."""

from __future__ import annotations

import math
from datetime import timedelta

from sqlalchemy import func, select, update

from .db import Order, OrderStatus as S, Purchase, PurchaseStatus as P, Review, Session, User, aware, utcnow

TEXT_MAX = 300
REPLY_MAX = 600
DONE_ORDERS = (S.ACTIVE, S.EXPIRED)          # the gift reached the customer
ASK_WITHIN = timedelta(minutes=15)           # the pop-up asks only about what was finished just now


class ReviewError(Exception):
    def __init__(self, code: str, status: int = 400) -> None:
        super().__init__(code)
        self.code = code
        self.status = status


def _order_item(o: Order) -> str:
    return f"{o.nft_name} · {o.days} kun" if o.days else o.nft_name


def _purchase_item(p: Purchase) -> str:
    if p.kind == "stars":
        return f"{p.quantity} ⭐"
    if p.kind == "premium":
        return f"Premium · {p.quantity} oy"
    return f"Sovg'a ({p.quantity} ⭐)"


async def can_review(user_id: int, limit: int = 6) -> list[dict]:
    """The customer's latest finished rentals/purchases that have no review yet (newest first)."""
    async with Session() as session:
        done = set((await session.execute(select(Review.ref).where(Review.user_id == user_id))).scalars())
        orders = (await session.execute(
            select(Order).where(Order.user_id == user_id, Order.kind == "rent", Order.status.in_(DONE_ORDERS))
            .order_by(Order.id.desc()).limit(20))).scalars().all()
        buys = (await session.execute(
            select(Purchase).where(Purchase.user_id == user_id, Purchase.status == P.DONE)
            .order_by(Purchase.id.desc()).limit(20))).scalars().all()
    items = [(aware(o.connected_at or o.updated_at or o.created_at), f"order_{o.id}", _order_item(o)) for o in orders] + \
            [(aware(p.updated_at or p.created_at), f"purchase_{p.id}", _purchase_item(p)) for p in buys]
    items.sort(key=lambda x: x[0], reverse=True)
    return [{"ref": ref, "item": item, "at": at} for at, ref, item in items if ref not in done][:limit]


async def to_ask(user_id: int) -> dict | None:
    """The newest thing finished in the last minutes that has no review and was not offered in the pop-up yet.
    Marks it as asked, so the pop-up comes once per rental/purchase."""
    async with Session() as session:
        asked = set(((await session.execute(select(User.rv_asked).where(User.id == user_id))).scalar_one_or_none()
                     or "").split(","))
    since = utcnow() - ASK_WITHIN
    for item in await can_review(user_id, limit=10):
        if item["ref"] in asked or not item["at"] or item["at"] < since:
            continue
        kept = [r for r in asked if r][-30:] + [item["ref"]]
        async with Session() as session:
            await session.execute(update(User).where(User.id == user_id).values(rv_asked=",".join(kept)))
            await session.commit()
        return {"ref": item["ref"], "item": item["item"]}
    return None


async def add(user_id: int, ref: str, rating: int, text: str) -> dict:
    if not 1 <= int(rating) <= 5:
        raise ReviewError("review_rating")
    allowed = {x["ref"]: x["item"] for x in await can_review(user_id, limit=40)}
    if ref not in allowed:
        raise ReviewError("review_not_allowed", 409)
    text = " ".join((text or "").split())[:TEXT_MAX]
    async with Session() as session:
        user = await session.get(User, user_id)
        name = ((user.first_name if user else "") or "Mijoz").strip()[:64]
        review = Review(user_id=user_id, ref=ref, item=allowed[ref][:128], name=name, rating=int(rating), text=text)
        session.add(review)
        await session.commit()
        await session.refresh(review)
    return view(review)


def view(r: Review, admin: bool = False) -> dict:
    data = {"id": r.id, "name": r.name, "rating": r.rating, "text": r.text, "item": r.item,
            "created_at": aware(r.created_at).isoformat() if r.created_at else None,
            "reply": r.reply or "", "reply_at": aware(r.reply_at).isoformat() if r.reply_at else None}
    if admin:
        data.update(user_id=r.user_id, ref=r.ref, hidden=bool(r.hidden))
    return data


async def summary() -> dict:
    async with Session() as session:
        count, avg = (await session.execute(
            select(func.count(Review.id), func.avg(Review.rating)).where(Review.hidden.is_(False)))).one()
        latest = (await session.execute(
            select(Review).where(Review.hidden.is_(False), Review.text != "")
            .order_by(Review.id.desc()).limit(1))).scalar_one_or_none()
    return {"count": int(count or 0), "avg": math.floor(float(avg or 0) * 10 + 1e-9) / 10,   # 4.96 shows 4.9: one low star is never hidden as 5.0
            "latest": {"name": latest.name, "text": latest.text} if latest else None}


async def page(offset: int = 0, limit: int = 20, *, admin: bool = False) -> list[dict]:
    query = select(Review).order_by(Review.id.desc()).offset(max(0, offset)).limit(min(limit, 50))
    if not admin:
        query = query.where(Review.hidden.is_(False))
    async with Session() as session:
        rows = (await session.execute(query)).scalars().all()
    return [view(r, admin) for r in rows]


async def set_hidden(review_id: int, hidden: bool) -> dict:
    async with Session() as session:
        review = await session.get(Review, review_id)
        if not review:
            raise ReviewError("not_found", 404)
        review.hidden = bool(hidden)
        await session.commit()
        await session.refresh(review)
    return view(review, admin=True)


async def set_reply(review_id: int, text: str) -> tuple[dict, bool]:
    """The shop's public answer under a review (empty text removes it). Returns (review, is_new_answer)."""
    text = (text or "").strip()[:REPLY_MAX]
    async with Session() as session:
        review = await session.get(Review, review_id)
        if not review:
            raise ReviewError("not_found", 404)
        first = bool(text) and not review.reply
        review.reply = text
        review.reply_at = utcnow() if text else None
        await session.commit()
        await session.refresh(review)
    return view(review, admin=True), first


async def delete(review_id: int) -> None:
    async with Session() as session:
        review = await session.get(Review, review_id)
        if review:
            await session.delete(review)
            await session.commit()
