"""What people hear about a strike, a ban and a ban that was lifted.

Only the person's own notice carries the reason. Managers and admins read it on the strikes page,
which knows who may.
"""

from collections.abc import Collection
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AdminUser, AuctionHouse, BiddingBan, Employee, HouseStrike
from app.services.auction_task_notices import Say, admins_for, named
from app.services.task_workflow import create_notification

REASON_SHOWN = 500  # a notice holds 1000 characters; the page shows the whole reason


def with_reason(message: Say, reason: str | None) -> Say:
    if not reason:
        return message
    short = reason if len(reason) <= REASON_SHOWN else f"{reason[: REASON_SHOWN - 1]}…"
    return (f"{message[0]} Reason: {short}", f"{message[1]} السبب: {short}")


def _send(
    db: Session,
    person: Employee,
    roles: Collection[str],
    admin_ids: Collection[UUID],
    *,
    kind: str,
    key: UUID,
    task_id: UUID | None,
    title: Say,
    to_person: Say,
    to_admins: Say,
) -> None:
    """``admin_ids`` are already without the account that acted."""

    def send(message: Say, who: str, **to: UUID) -> None:
        create_notification(
            db,
            company_id=person.company_id,
            notification_type=kind,
            title=title[0],
            message=message[0],
            title_ar=title[1],
            message_ar=message[1],
            dedupe_key=f"{kind}:{key}:{who}",
            task_id=task_id,
            **to,
        )

    if "holder" in roles:
        send(to_person, f"employee:{person.id}", employee_id=person.id)
    # Somebody who also has a dashboard account reads their own notice, not the one about them.
    own = set(
        db.scalars(
            select(AdminUser.id).where(
                AdminUser.company_id == person.company_id, AdminUser.employee_id == person.id
            )
        )
    )
    for admin_id in set(admin_ids) - own:
        send(to_admins, f"admin:{admin_id}", admin_user_id=admin_id)


def tell_strike(
    db: Session,
    admin: AdminUser,
    house: AuctionHouse,
    person: Employee,
    strike: HouseStrike,
    ban: BiddingBan | None,
    *,
    count: int,
    ban_at: int,
    roles: Collection[str],
) -> None:
    """One notice, also when the strike brings the ban."""
    house_en, house_ar = named(house)
    if ban is not None:
        title = ("Banned from bidding", "حظر من تقديم العروض")
        to_person = (
            f"You received a strike in {house_en}, strike {count}, so you cannot bid in any house "
            "until an admin lifts the ban. You keep the work you hold.",
            f"تلقيت إنذارًا في {house_ar}، وهو الإنذار رقم {count}، لذلك لا يمكنك تقديم العروض في أي "
            "دار حتى يرفع أحد المسؤولين الحظر. يبقى العمل الذي لديك كما هو.",
        )
        to_admins = (
            f"{person.name} received strike {count} in {house_en} and is banned from bidding.",
            f"تلقى {person.name} الإنذار رقم {count} في {house_ar}، وحُظر من تقديم العروض.",
        )
    else:
        title = ("Strike given", "إنذار جديد")
        to_person = (
            f"You received a strike in {house_en}. You have {count} of {ban_at}.",
            f"تلقيت إنذارًا في {house_ar}. لديك {count} من {ban_at}.",
        )
        to_admins = (
            f"{admin.name} gave {person.name} a strike in {house_en}: {count} of {ban_at}.",
            f"أُعطي {person.name} إنذارًا في {house_ar} بواسطة {admin.name}: {count} من {ban_at}.",
        )
    _send(
        db, person, roles, admins_for(db, house, admin, roles),
        kind="house_ban" if ban is not None else "house_strike",
        key=strike.id,
        task_id=strike.task_id,
        title=title,
        to_person=with_reason(to_person, strike.reason),
        to_admins=to_admins,
    )


def tell_lifted(
    db: Session,
    admin: AdminUser,
    houses: Collection[AuctionHouse],
    person: Employee,
    ban: BiddingBan,
    roles: Collection[str],
) -> None:
    """``houses`` gave the strikes behind the ban: their managers are the ones who hear."""
    admin_ids: set[UUID] = set()
    for at, house in enumerate(houses):
        # Admins are the same for every house.
        admin_ids |= admins_for(db, house, admin, set(roles) if at == 0 else {"managers"} & set(roles))
    message = (
        "You can bid in every house again. Your strikes were reset to zero.",
        "يمكنك تقديم العروض في كل الدور من جديد. أُعيدت إنذاراتك إلى صفر.",
    )
    if ban.lift_note:
        note = ban.lift_note[:REASON_SHOWN]
        message = (f"{message[0]} Note: {note}", f"{message[1]} ملاحظة: {note}")
    _send(
        db, person, roles, admin_ids,
        kind="house_ban_lifted",
        key=ban.id,
        task_id=None,
        title=("Ban lifted", "رُفع الحظر"),
        to_person=message,
        to_admins=(
            f"{admin.name} lifted the ban on {person.name}. The strikes were reset to zero.",
            f"رُفع الحظر عن {person.name} بواسطة {admin.name}، وأُعيدت الإنذارات إلى صفر.",
        ),
    )
