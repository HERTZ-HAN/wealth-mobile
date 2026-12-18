"""Financing observations shared by the historical replay and the guide."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Week:
    close: float
    ma200: float
    ma200_prior: float
    vol: float
    can_open: bool
    can_keep: bool


@dataclass(frozen=True)
class Decision:
    target: float
    reason: str
    paused: bool


class Candidate:
    """Decide the financing target using completed US weeks and actual prior tier."""

    def __init__(self, cap, defense=None, buffer=False):
        self.cap = cap
        self.defense = defense
        self.buffer = buffer
        self.paused = False
        self.weak_weeks = 0
        self.used_buffer = False
        self.last_week = None

    def observe(self, week_key, week: Week):
        """Advance the regime on a confirmed week, including weeks with no local trade."""
        if week_key == self.last_week:
            return False, False
        self.last_week = week_key
        rising = week.ma200 >= week.ma200_prior
        above_open_line = week.close >= week.ma200 * 1.02
        can_reopen = above_open_line and week.vol < 0.30
        if self.defense:
            weak = week.close < week.ma200 * 0.98
            self.weak_weeks = self.weak_weeks + 1 if weak else 0
            pause = self.weak_weeks >= 2 if self.defense == "confirmed" else week.close < week.ma200
            if pause and not rising:
                self.paused = True
        if week.vol < 0.30 or self.paused:
            self.used_buffer = False
        resumed = self.paused and can_reopen
        if resumed:
            self.paused = False
        return True, resumed

    def step(self, week_key, week: Week, current, *, ordinary=None):
        fresh, resumed = self.observe(week_key, week)
        if self.paused:
            return Decision(0.0, "trend_pause", True)
        ordinary = week if ordinary is None else ordinary
        v2_on = ordinary.can_keep if current else ordinary.can_open
        ordinary_open = ordinary.close >= ordinary.ma200 * 1.02 and ordinary.vol < 0.30
        if v2_on:
            if self.buffer and 0 < current < self.cap and not ordinary_open:
                return Decision(current, "waiting_full_tier", False)
            return Decision(self.cap, "trend_resume" if resumed else "v2", False)
        if self.buffer and current and permits_buffer(week) and permits_buffer(ordinary):
            if self.used_buffer:
                if fresh:
                    return Decision(0.0, "buffer_expired", False)
                return Decision(min(current, 0.50), "volatility_buffer", False)
            if fresh:
                self.used_buffer = True
                return Decision(0.50, "volatility_buffer", False)
        return Decision(0.0, "v2", False)


def permits_buffer(week: Week):
    return (week.close >= week.ma200 * 1.02 and week.ma200 >= week.ma200_prior
            and 0.30 <= week.vol < 0.35)
