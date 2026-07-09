/**
 * Tests for timeslot matching logic extracted from push-notifications.ts.
 * timeslotMatchesNow is not exported, so we test the observable behaviour
 * through a thin re-implementation that mirrors the production code exactly.
 * This lets us run pure-function tests without touching Firebase.
 */
import { describe, it, expect } from "vitest";
import type { NotificationTimeslot } from "./types";

// ── Mirror of timeslotMatchesNow from push-notifications.ts ──────────────────
// Keep in sync whenever the production function changes.
function timeslotMatchesNow(
  slot: NotificationTimeslot,
  { dayOfWeek, minutes }: { dayOfWeek: number; minutes: number }
): boolean {
  const yesterday = (dayOfWeek - 1 + 7) % 7;

  if (slot.endMinutes <= 1440) {
    return (
      slot.days.includes(dayOfWeek) &&
      minutes >= slot.startMinutes &&
      minutes <= slot.endMinutes
    );
  } else {
    return (
      (slot.days.includes(dayOfWeek) && minutes >= slot.startMinutes) ||
      (slot.days.includes(yesterday) && minutes <= slot.endMinutes - 1440)
    );
  }
}

// Convenience: build a slot with sensible defaults
function slot(
  overrides: Partial<NotificationTimeslot> & {
    days: number[];
    startMinutes: number;
    endMinutes: number;
  }
): NotificationTimeslot {
  return {
    boardingStationId: "brossard",
    alightingStationId: "gare-centrale",
    ...overrides,
  };
}

// ── Normal (no midnight crossing) slots ──────────────────────────────────────

describe("timeslotMatchesNow — normal slots", () => {
  const s = slot({ days: [1, 2, 3, 4, 5], startMinutes: 480, endMinutes: 540 }); // Mon–Fri 08:00–09:00

  it("matches at the exact start boundary", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 1, minutes: 480 })).toBe(true);
  });

  it("matches at the exact end boundary", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 1, minutes: 540 })).toBe(true);
  });

  it("matches inside the window", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 3, minutes: 510 })).toBe(true);
  });

  it("does not match one minute before start", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 1, minutes: 479 })).toBe(false);
  });

  it("does not match one minute after end", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 1, minutes: 541 })).toBe(false);
  });

  it("does not match on a day not in the slot (Saturday = 6)", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 6, minutes: 510 })).toBe(false);
  });

  it("does not match on Sunday (= 0)", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 0, minutes: 510 })).toBe(false);
  });
});

// ── Midnight-crossing slots ───────────────────────────────────────────────────

describe("timeslotMatchesNow — midnight-crossing slots", () => {
  // Friday 23:00 (1380 min) → Saturday 01:00 (60 min) → endMinutes = 1440 + 60 = 1500
  const s = slot({ days: [5], startMinutes: 1380, endMinutes: 1500 });

  it("matches on Friday at 23:00 (start of slot)", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 5, minutes: 1380 })).toBe(true);
  });

  it("matches on Friday at 23:59", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 5, minutes: 1439 })).toBe(true);
  });

  it("matches on Saturday at 00:00 (yesterday = Friday)", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 6, minutes: 0 })).toBe(true);
  });

  it("matches on Saturday at 01:00 (end boundary: endMinutes - 1440 = 60)", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 6, minutes: 60 })).toBe(true);
  });

  it("does not match on Saturday at 01:01 (past the end)", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 6, minutes: 61 })).toBe(false);
  });

  it("does not match on Friday before start (22:59)", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 5, minutes: 1379 })).toBe(false);
  });

  it("does not match on Sunday (not Friday's yesterday)", () => {
    // Sunday dayOfWeek = 0; yesterday would be Saturday (6) which is not in slot.days
    expect(timeslotMatchesNow(s, { dayOfWeek: 0, minutes: 30 })).toBe(false);
  });
});

// ── Sunday midnight-crossing edge case ───────────────────────────────────────

describe("timeslotMatchesNow — Sunday midnight-crossing (yesterday wraps to 6)", () => {
  // Saturday 23:30 → Sunday 00:30; yesterday of Sunday (0) = Saturday (6)
  const s = slot({ days: [6], startMinutes: 1410, endMinutes: 1470 }); // 23:30–00:30 next day

  it("matches on Saturday at 23:30", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 6, minutes: 1410 })).toBe(true);
  });

  it("matches on Sunday at 00:00 (yesterday = Saturday = 6)", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 0, minutes: 0 })).toBe(true);
  });

  it("matches on Sunday at 00:30 (endMinutes - 1440 = 30)", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 0, minutes: 30 })).toBe(true);
  });

  it("does not match on Sunday at 00:31", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 0, minutes: 31 })).toBe(false);
  });
});

// ── yesterday computation correctness ────────────────────────────────────────

describe("timeslotMatchesNow — yesterday wraps correctly for Sunday → Saturday", () => {
  // Slot on Saturday (6) crossing midnight
  const s = slot({ days: [6], startMinutes: 1380, endMinutes: 1500 });

  it("Sunday (dayOfWeek=0) sees yesterday=6 (Saturday) and matches within window", () => {
    // endMinutes - 1440 = 60 → matches Sunday 00:30
    expect(timeslotMatchesNow(s, { dayOfWeek: 0, minutes: 30 })).toBe(true);
  });

  it("Monday (dayOfWeek=1) does not match, yesterday=0 (Sunday) not in slot.days", () => {
    expect(timeslotMatchesNow(s, { dayOfWeek: 1, minutes: 30 })).toBe(false);
  });
});
