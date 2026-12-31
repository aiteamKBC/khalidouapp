"""What people hear about helpers' shares, in English and Arabic (contract-m3.md, "Notices").

Every figure is the exact one that would be posted now. A reason somebody wrote is never repeated.
"""

from collections.abc import Collection, Iterable, Mapping, Sequence
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy.orm import Session

from app.models import AdminUser, AuctionHouse, Employee, Task, TaskAward, TaskAwardShare
from app.services.auction_task_common import number
from app.services.auction_task_notices import admins_for, tell_admins, tell_employee, tell_many

OFFERED, ANSWERED, CHANGED = "house_share_offered", "house_share_answered", "house_share_changed"
NAMES_SHOWN = 3


def _names(people: Sequence[Employee]) -> tuple[str, str]:
    shown = [person.name for person in people[:NAMES_SHOWN]]
    more = len(people) - len(shown)
    return (
        ", ".join(shown) + (f" and {more} more" if more else ""),
        "، ".join(shown) + (f" (+{more})" if more else ""),
    )


def _offer_text(
    employee: Employee, task: Task, row: TaskAwardShare, points: Decimal, had: bool
) -> tuple[tuple[str, str], tuple[str, str]]:
    """Title and message for one helper. ``had``: they have a share in force already."""
    amount, percent = number(points), row.percent
    if row.state == "accepted":
        return ("You help with a task", "لديك حصة في مهمة"), (
            f"You help with “{task.name}” for {percent}%: {amount} points.",
            f"لديك الآن حصة {percent}% في «{task.name}»، النقاط: {amount}.",
        )
    if row.state == "approval":
        return ("You were chosen to help", "اختيارك للمساعدة"), (
            f"{employee.name} chose you to help with “{task.name}” for {percent}%: {amount} points. "
            "A manager has to approve it first.",
            f"تم اختيارك من {employee.name} للمساعدة في «{task.name}» مقابل {percent}%، النقاط: {amount}. "
            "ينتظر الأمر موافقة المدير.",
        )
    if percent == 0:
        return ("Asked to leave a task", "طلب مغادرة مهمة"), (
            f"{employee.name} asks you to stop helping with “{task.name}”. "
            "Your share stays until you agree.",
            f"طلب من {employee.name} بإنهاء مشاركتك في «{task.name}». تبقى حصتك حتى توافق.",
        )
    if had:
        return ("Your share may change", "اقتراح بتغيير حصتك"), (
            f"{employee.name} offers you another share of “{task.name}”: {percent}%, {amount} points. "
            "Your present share stays until you agree.",
            f"عرض من {employee.name} بحصة أخرى لك في «{task.name}»: {percent}%، النقاط: {amount}. "
            "تبقى حصتك الحالية حتى توافق.",
        )
    return ("A share is offered to you", "عُرضت عليك حصة"), (
        f"{employee.name} asks you to help with “{task.name}” for {percent}%: {amount} points.",
        f"طلب مساعدة من {employee.name} في «{task.name}» مقابل {percent}%، النقاط: {amount}.",
    )


def tell_offers(
    db: Session,
    employee: Employee,
    task: Task,
    house: AuctionHouse,
    roles: Collection[str],
    made: Sequence[tuple[Employee, TaskAwardShare, Decimal, bool]],
) -> None:
    """Each helper hears about their own offer only. Managers get one notice for all of them."""
    if "helpers" in roles:
        for person, row, points, had in made:
            title, message = _offer_text(employee, task, row, points, had)
            tell_employee(
                db, task, employee, person.id,
                kind=OFFERED, key=str(row.id), title=title, message=message,
            )
    names_en, names_ar = _names([person for person, _row, _points, _had in made])
    waits = any(row.state == "approval" for _person, row, _points, _had in made)
    tell_many(
        db, task, kind=OFFERED, key=str(made[0][1].id),
        title=("Shares offered", "عُرضت حصص"),
        message=(
            f"{employee.name} shared “{task.name}” with {names_en}."
            + (" Open it to approve." if waits else ""),
            f"عُرضت حصص من «{task.name}» على {names_ar} بواسطة {employee.name}."
            + (" افتحها للموافقة." if waits else ""),
        ),
        admin_ids=admins_for(db, house, employee, roles),
    )


def tell_answer(
    db: Session,
    employee: Employee,
    task: Task,
    house: AuctionHouse,
    award: TaskAward,
    roles: Collection[str],
    row: TaskAwardShare,
    points: Decimal,
    *,
    accepted: bool,
) -> None:
    amount, percent, name = number(points), row.percent, employee.name
    waits = row.state == "approval"
    if percent == 0:
        text = (
            f"{name} agreed to leave “{task.name}”."
            if accepted
            else f"{name} did not agree to leave “{task.name}”.",
            f"رد {name}: قبول مغادرة «{task.name}»."
            if accepted
            else f"رد {name}: رفض مغادرة «{task.name}».",
        )
        plain = text
    else:
        text = (
            f"{name} {'accepted' if accepted else 'declined'} {percent}% of “{task.name}”: "
            f"{amount} points.",
            f"رد {name}: {'قبول' if accepted else 'رفض'} حصة {percent}% من «{task.name}»، "
            f"النقاط: {amount}.",
        )
        plain = (
            f"{name} {'accepted' if accepted else 'declined'} {percent}% of “{task.name}”.",
            f"رد {name}: {'قبول' if accepted else 'رفض'} حصة {percent}% من «{task.name}».",
        )
    title = (
        ("Share accepted", "قُبلت الحصة") if accepted else ("Share declined", "رُفضت الحصة")
    )
    if "holder" in roles:
        tell_employee(
            db, task, employee, award.employee_id, kind=ANSWERED, key=str(row.id), title=title,
            message=(
                text[0] + (" It waits for a manager." if waits else ""),
                text[1] + (" تنتظر موافقة المدير." if waits else ""),
            )
            if accepted
            else (
                f"{text[0]} Change it or take it back before you hand in.",
                f"{text[1]} عدّلها أو اسحبها قبل التسليم.",
            ),
        )
    tell_admins(
        db, task, kind=ANSWERED, key=str(row.id), title=title,
        message=(
            text[0] + (" Open it to approve." if waits else ""),
            text[1] + (" افتحها للموافقة." if waits else ""),
        ),
        to_veiled=(  # and somebody else has to approve it
            plain[0] + (" It waits for a manager." if waits else ""),
            plain[1] + (" تنتظر موافقة المدير." if waits else ""),
        ),
        admin_ids=admins_for(db, house, employee, roles),
    )


def tell_decision(
    db: Session,
    admin: AdminUser,
    task: Task,
    house: AuctionHouse,
    award: TaskAward,
    row: TaskAwardShare,
    points: Decimal,
    roles: Collection[str],
    *,
    approved: bool,
) -> None:
    """The helper always hears it; the holder and the other managers when the rule says so."""
    amount, percent = number(points), row.percent
    key = f"{row.id}:decided"
    if approved:
        title = ("Share approved", "اعتُمدت الحصة")
        mine = (
            f"You no longer help with “{task.name}”.", f"انتهت مشاركتك في «{task.name}»."
        ) if percent == 0 else (
            f"You help with “{task.name}” for {percent}%: {amount} points.",
            f"لديك الآن حصة {percent}% في «{task.name}»، النقاط: {amount}.",
        )
        others = (
            f"A manager approved a change to the shares of “{task.name}”.",
            f"وافق المدير على تغيير في حصص «{task.name}».",
        )
        holder = others
    else:
        title = ("Share not approved", "لم تُعتمد الحصة")
        mine = (
            f"A manager did not approve the change to your share of “{task.name}”.",
            f"لم يوافق المدير على تغيير حصتك في «{task.name}».",
        )
        others = (
            f"A manager did not approve a change to the shares of “{task.name}”.",
            f"لم يوافق المدير على تغيير في حصص «{task.name}».",
        )
        holder = (
            f"{others[0]} Change it or take it back before you hand in.",
            f"{others[1]} عدّلها أو اسحبها قبل التسليم.",
        )
    tell_employee(
        db, task, admin, row.employee_id, kind=CHANGED, key=key, title=title, message=mine
    )
    if "holder" in roles:
        tell_employee(
            db, task, admin, award.employee_id, kind=ANSWERED, key=key, title=title, message=holder
        )
    tell_many(
        db, task, kind=ANSWERED, key=key, title=title, message=others,
        admin_ids=admins_for(db, house, admin, roles),
    )


def tell_changed(
    db: Session,
    admin: AdminUser,
    task: Task,
    award: TaskAward,
    in_force: Mapping[UUID, int],
    parts: Mapping[UUID, Decimal],
    people: Iterable[UUID],
    *,
    changed_by_manager: bool,
) -> None:
    """New exact figures, from a manager's list of shares or from other agreed points.

    ``parts`` is what everyone would receive now. The holder is told here only about the shares; new agreed points have their own notice.
    """
    key = str(uuid4())  # each change is its own news, whatever it changed back to
    title = ("Your share changed", "تغيّرت حصتك")
    for person_id in people:
        points = number(parts.get(person_id))
        tell_employee(
            db, task, admin, person_id, kind=CHANGED, key=key, title=title,
            message=(
                f"Your share of “{task.name}” is now {in_force[person_id]}%: {points} points.",
                f"حصتك في «{task.name}» أصبحت {in_force[person_id]}%، النقاط: {points}.",
            )
            if person_id in in_force
            else (
                f"A manager changed the shares of “{task.name}”, and you no longer have one.",
                f"غيّر المدير حصص «{task.name}» ولم تعد لك حصة فيها.",
            ),
        )
    if changed_by_manager:
        tell_employee(
            db, task, admin, award.employee_id, kind=CHANGED, key=key, title=title,
            message=(
                f"A manager changed the shares of “{task.name}”. "
                f"You keep {number(parts[award.employee_id])} points.",
                f"غيّر المدير حصص «{task.name}». "
                f"يبقى لك من النقاط: {number(parts[award.employee_id])}.",
            ),
        )


def tell_ended(
    db: Session, admin: AdminUser, task: Task, people: Iterable[UUID], *, archived: bool
) -> None:
    """The work went to someone else or off the board, and every share with it."""
    tell_many(
        db, task, kind=CHANGED, key=str(uuid4()),
        title=("Your share ended", "انتهت حصتك"),
        message=(
            f"“{task.name}” was archived, so your share of it ended.",
            f"أُرشفت «{task.name}»، لذلك انتهت حصتك فيها.",
        )
        if archived
        else (
            f"“{task.name}” was given to someone else, so your share of it ended.",
            f"أُسندت «{task.name}» إلى شخص آخر، لذلك انتهت حصتك فيها.",
        ),
        employee_ids=set(people) - {admin.employee_id},
    )
