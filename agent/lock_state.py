from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True)
class LockNotice:
    kind: Literal["manual", "curfew", "daily"]
    reason: str


class MachineLockState:
    """Keep independent lock reasons in sync with the single kiosk."""

    def __init__(self, show, hide, lock_system):
        self._show = show
        self._hide = hide
        self._lock_system = lock_system
        self._manual = None
        self._curfew = None
        self._daily = None
        self._visible = None

    @property
    def is_locked(self):
        return self._visible is not None

    def set_manual(self, locked):
        entered = locked and self._manual is None
        self._manual = LockNotice("manual", "Phụ huynh đã tạm khóa máy tính từ xa") if locked else None
        self._refresh_kiosk()
        if entered:
            self._lock_system()

    def update_usage(self, usage):
        curfew = None
        if usage["is_bedtime"]:
            start, end = usage["bedtime_hour"], usage["wakeup_hour"]
            curfew = LockNotice("curfew", f"Đã đến giờ giới nghiêm nghỉ ngơi ({start} - {end})")
        daily = None
        if usage["remaining_seconds"] <= 0:
            minutes = usage["daily_limit_minutes"]
            daily = LockNotice("daily", f"Đã hết thời gian sử dụng hôm nay ({minutes} phút)")

        entered_curfew = curfew is not None and self._curfew is None
        self._curfew = curfew
        self._daily = daily
        self._refresh_kiosk()
        if entered_curfew:
            self._lock_system()

    def _refresh_kiosk(self):
        notice = self._curfew or self._manual or self._daily
        if notice == self._visible:
            return
        self._visible = notice
        if notice is None:
            self._hide()
        else:
            self._show(notice)
