import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultDateIn, monthRange } from './dates';
import { money } from './format';
import {
  blankMonth, bookBalance, canClose, canEdit, closePlan, carryInto, derive, deriveMonth, expectedAt, headline, makeNewMonth,
  isBlank, savingsBalance, loanBook, loanName, loanRows, loanSourceLabel, loanTitle, migrate, repaymentFor, reconRows, savingsHeld, streak, tone, type CloseInput, type Month, type State
} from './model';
import { reducer, undoable, type Action } from '@/state/store';

beforeEach(() => {
  vi.useFakeTimers();
  // 2026-09-15 is a Tuesday; its week runs Sat 12 to Fri 18.
  vi.setSystemTime(new Date(2026, 8, 15, 12));
});

afterEach(() => {
  vi.useRealTimers();
});

function september(): Month {
  const m = blankMonth();
  m.incomes = [{ id: 'I', name: 'income-a', amount: 15000, date: '2026-09-01', repeat: true }];
  m.savingsTarget = 2000;
  m.budget.needs = [{ id: 'A', name: 'line-a', amount: 2500, repeat: true }];
  m.budget.wants = [{ id: 'B', name: 'line-b', amount: 1000, repeat: false }];
  m.log = [
    { id: 'e1', date: '2026-09-01', name: 'line-a', cat: 'needs', amount: 1000, lineId: 'A' },
    { id: 'e2', date: '2026-09-15', name: 'entry-2', cat: 'wants', amount: 300, lineId: null },
    { id: 'e3', date: '2026-09-14', name: 'entry-3', cat: 'needs', amount: 200, lineId: null }
  ];
  return m;
}

describe('format', () => {
  it('writes money in Bangla digits', () => {
    expect(money(1234567)).toBe('৳১,২৩৪,৫৬৭');
    expect(money(-500)).toBe('−৳৫০০');
    expect(money(12.6)).toBe('৳১৩');
  });
});

describe('dates', () => {
  it('defaults an entry to today inside the current month, else the first day', () => {
    expect(defaultDateIn('2026-09')).toBe('2026-09-15');
    expect(defaultDateIn('2026-08')).toBe('2026-08-01');
    expect(defaultDateIn('2026-10')).toBe('2026-10-01');
  });

  it('gives the date range of a month', () => {
    expect(monthRange('2026-02')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
  });
});

describe('derive', () => {
  it('computes the current month', () => {
    const d = derive(september(), '2026-09');
    expect(d.spendable).toBe(13000);
    expect(d.planned).toBe(3500);
    expect(d.repeating).toBe(2500);
    expect(d.buffer).toBe(9500);
    expect(d.actual).toBe(1500);
    expect(d.remaining).toBe(11500);
    expect(d.committedLeft).toBe(1500);
    expect(d.safeRemaining).toBe(10000);
    expect(d.perCategory.needs).toEqual({ planned: 2500, repeating: 2500, actual: 1200, committed: 1500, unlinked: 200, left: 1300 });
    expect(d.perCategory.wants).toEqual({ planned: 1000, repeating: 0, actual: 300, committed: 0, unlinked: 300, left: 700 });
    expect(d.daysLeft).toBe(16);
    expect(d.expectedByNow).toBe(6500);
    expect(d.week).toEqual({
      start: '2026-09-12',
      end: '2026-09-18',
      days: ['2026-09-12', '2026-09-13', '2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18'],
      // Fixed on Saturday: (13000 - 1000 spent - 1500 still owed) / 19 days * 7.
      budget: 3868,
      spent: 500,
      left: 3368,
      perDay: 553
    });
    expect(d.perDay).toBe(553);
    expect(d.todaySpent).toBe(300);
    expect(d.isCurrent).toBe(true);
    expect(tone(d)).toBe('good');
    expect(headline(d)).toBe('ঠিক পথে আছো।');
  });

  it('flags committed money that eats everything left', () => {
    const m = blankMonth();
    m.incomes = [{ id: 'I', name: '', amount: 3000, date: '2026-09-01', repeat: false }];
    m.budget.needs = [{ id: 'A', name: 'line-c', amount: 2500, repeat: true }];
    m.log = [{ id: 'e', date: '2026-09-02', name: '', cat: 'wants', amount: 1000, lineId: null }];
    const d = derive(m, '2026-09');
    expect(d.safeRemaining).toBe(-500);
    expect(d.week!.budget).toBe(0);
    expect(tone(d)).toBe('warn');
    expect(headline(d)).toBe('যা বাকি আছে পুরোটাই বাঁধা খরচে ধরা। নতুন কিছু কিনলে কোনো একটা বিল আটকে যাবে।');
  });

  it('keeps the week share fixed while spending inside the week', () => {
    const m = september();
    const before = derive(m, '2026-09').week!.budget;
    m.log.push({ id: 'e4', date: '2026-09-15', name: '', cat: 'wants', amount: 2000, lineId: null });
    const d = derive(m, '2026-09');
    expect(d.week!.budget).toBe(before);
    expect(d.week!.left).toBe(before - 2500);
  });

  it('cuts the week at the month start', () => {
    vi.setSystemTime(new Date(2026, 9, 2, 12));
    const m = blankMonth();
    m.incomes = [{ id: 'I', name: '', amount: 3100, date: '2026-10-01', repeat: false }];
    const week = derive(m, '2026-10').week!;
    expect(week.days).toEqual(['2026-10-01', '2026-10-02']);
    expect(week.budget).toBe(200);
    expect(week.perDay).toBe(100);
  });

  it('flags a week that went over its share', () => {
    const m = september();
    m.log.push({ id: 'e4', date: '2026-09-13', name: '', cat: 'wants', amount: 3500, lineId: null });
    expect(headline(derive(m, '2026-09'))).toBe('এই সপ্তাহের ভাগ থেকে ৳১৩২ বেশি গেছে।');
  });

  it('treats a future month as not started', () => {
    const d = derive(blankMonth(), '2026-10');
    expect(d.isFuture).toBe(true);
    expect(d.daysLeft).toBe(31);
    expect(headline(d)).toBe('মাস এখনো শুরু হয়নি।');
  });
});

describe('review figures', () => {
  function month(): Month {
    const m = september();
    m.incomes.push({ id: 'X', name: 'expected', amount: 4000, date: null, repeat: false });
    m.loans = [
      { id: 'L1', date: '2026-09-10', name: 'a', amount: 500, from: 'spend' },
      { id: 'L2', date: '2026-09-11', name: 'b', amount: 300, from: 'savings' }
    ];
    return m;
  }

  it('splits income into received and expected', () => {
    const d = derive(month(), '2026-09');
    expect(d.received).toBe(15000);
    expect(d.expected).toBe(4000);
  });

  it('holds the savings target minus savings loans until saved is written', () => {
    const m = month();
    expect(derive(m, '2026-09')).toMatchObject({ savingsHeld: 1700, savedOrHeld: 1700 });
    m.saved = 1000;
    expect(derive(m, '2026-09')).toMatchObject({ savingsHeld: 1700, savedOrHeld: 1000 });
  });

  it('counts only received income in what was left after saving', () => {
    const m = month();
    // 15000 received - 1700 held - 1500 spent - 800 lent.
    expect(derive(m, '2026-09').leftAfterSaved).toBe(11000);
    m.saved = 2000;
    expect(derive(m, '2026-09').leftAfterSaved).toBe(10700);
  });

  it('matches the close book balance for an ended month', () => {
    const m = month();
    m.saved = 2000;
    const state: State = { activeMonth: '2026-08', months: { '2026-08': m } };
    const aug: Month = JSON.parse(JSON.stringify(m).split('2026-09').join('2026-08'));
    state.months = { '2026-08': aug };
    expect(deriveMonth(state, '2026-08').leftAfterSaved).toBe(bookBalance(state, '2026-08', 2000));
  });
});

describe('carry', () => {
  it('carries a past deficit one level into the next month', () => {
    const aug = blankMonth();
    aug.incomes = [{ id: 'I', name: '', amount: 1000, date: '2026-08-01', repeat: false }];
    aug.log = [{ id: 'x', date: '2026-08-10', name: '', cat: 'needs', amount: 1200, lineId: null }];
    const state: State = { activeMonth: '2026-09', months: { '2026-08': aug, '2026-09': september() } };

    const past = derive(aug, '2026-08');
    expect(past.daysLeft).toBe(1);
    expect(tone(past)).toBe('bad');
    expect(headline(past)).toBe('মাস শেষ। ৳২০০ বেশি গেছে।');

    expect(carryInto(state, '2026-09')).toBe(-200);
    expect(deriveMonth(state, '2026-09').spendable).toBe(12800);
    // September is still running, so nothing carries into October yet.
    state.months['2026-10'] = blankMonth();
    expect(carryInto(state, '2026-10')).toBe(0);
  });

  it('uses cash in hand at the start instead of the carry when written', () => {
    const aug = blankMonth();
    aug.incomes = [{ id: 'I', name: '', amount: 5000, date: '2026-08-01', repeat: false }];
    const state: State = { activeMonth: '2026-09', months: { '2026-08': aug, '2026-09': september() } };
    expect(deriveMonth(state, '2026-09').carry).toBe(5000);

    state.months['2026-09'].cashStart = 2000;
    expect(deriveMonth(state, '2026-09').carry).toBe(2000);
    expect(deriveMonth(state, '2026-09').spendable).toBe(15000);

    state.months['2026-09'].cashStart = 0;
    expect(deriveMonth(state, '2026-09').carry).toBe(0);
  });
});

describe('reconcile', () => {
  it('compares cash in hand with the ledger', () => {
    const m = september();
    expect(reconRows({ ...m, checks: [{ id: 'c', date: '2026-09-10', amount: 1 }] })[0].expected).toBeNull();

    m.cashStart = 500;
    m.saved = 2000;
    m.checks = [
      { id: 'c1', date: '2026-09-10', amount: 12000 },
      { id: 'c2', date: '2026-09-15', amount: 12000 }
    ];
    const rows = reconRows(m);
    expect(rows.map((r) => r.check.id)).toEqual(['c2', 'c1']);
    expect(rows[1]).toMatchObject({ expected: 12500, gap: 500 });
    expect(rows[0]).toMatchObject({ expected: 12000, gap: 0 });
  });

  it('counts income only from the day it arrived', () => {
    const m = september();
    m.cashStart = 0;
    m.incomes.push({ id: 'J', name: 'income-b', amount: 4000, date: '2026-09-12', repeat: false });
    m.incomes.push({ id: 'K', name: 'income-c', amount: 9000, date: null, repeat: false });
    expect(expectedAt(m, '2026-09-11')).toBe(15000 - 1000);
    expect(expectedAt(m, '2026-09-12')).toBe(19000 - 1000);
    expect(derive(m, '2026-09').income).toBe(28000);
    expect(derive(m, '2026-09').received).toBe(19000);
  });

  it('fills a gap as one unexpected entry', () => {
    const m = september();
    m.cashStart = 500;
    m.saved = 2000;
    m.checks = [{ id: 'c1', date: '2026-09-10', amount: 12000 }];
    const next = reducer({ activeMonth: '2026-09', months: { '2026-09': m } }, { type: 'fillGap', checkId: 'c1' });
    const added = next.months['2026-09'].log.at(-1)!;
    expect(added).toMatchObject({ date: '2026-09-10', name: 'অজানা খরচ', cat: 'unexpected', amount: 500, lineId: null });
    expect(next.months['2026-09'].loggedDays).toContain('2026-09-10');
  });
});

describe('months', () => {
  it('opens a new month with only repeating lines', () => {
    const n = makeNewMonth(september());
    expect(n.incomes).toMatchObject([{ name: 'income-a', amount: 15000, date: null, repeat: true }]);
    expect(n.savingsTarget).toBe(2000);
    expect(n.budget.needs.map((l) => l.name)).toEqual(['line-a']);
    expect(n.budget.needs[0].id).not.toBe('A');
    expect(n.budget.wants).toEqual([]);
    expect(n.log).toEqual([]);
  });

  it('drops the plan link when a spend lands in another month', () => {
    const state: State = { activeMonth: '2026-09', months: { '2026-08': blankMonth(), '2026-09': september() } };
    const next = reducer(state, { type: 'addSpend', date: '2026-08-20', cat: 'needs', amount: 50, pick: 'A', name: '' });
    expect(next.months['2026-08'].log[0]).toMatchObject({ name: 'line-a', lineId: null });
  });

  it('adds a repeat spend on the same day to the existing entry', () => {
    const state: State = { activeMonth: '2026-09', months: { '2026-09': september() } };
    const next = reducer(state, { type: 'addSpend', date: '2026-09-15', cat: 'wants', amount: 20, pick: '', name: ' Entry-2 ' });
    expect(next.months['2026-09'].log).toHaveLength(3);
    expect(next.months['2026-09'].log[1]).toMatchObject({ id: 'e2', name: 'entry-2', amount: 320 });
  });

  it('keeps a same-named spend separate on another day or category', () => {
    let next: State = { activeMonth: '2026-09', months: { '2026-09': september() } };
    next = reducer(next, { type: 'addSpend', date: '2026-09-16', cat: 'wants', amount: 20, pick: '', name: 'entry-2' });
    next = reducer(next, { type: 'addSpend', date: '2026-09-15', cat: 'needs', amount: 20, pick: '', name: 'entry-2' });
    expect(next.months['2026-09'].log).toHaveLength(5);
  });

  it('folds the old learning category into wants', () => {
    const s = migrate({
      activeMonth: '2026-09',
      months: { '2026-09': {
        income: 1, savingsTarget: 0,
        budget: { wants: [{ id: 'B', name: 'line-b', amount: 10, repeat: false }], culture: [{ id: 'C', name: 'line-c', amount: 20, repeat: true }] },
        log: [{ id: 'a', date: '2026-09-03', cat: 'culture', amount: 5, lineId: 'C' }]
      } }
    });
    const m = s.months['2026-09'];
    expect(m.budget.wants.map((l) => l.id)).toEqual(['B', 'C']);
    expect(m.budget.culture).toBeUndefined();
    expect(m.log[0].cat).toBe('wants');
  });

  it('migrates old saves', () => {
    const s = migrate({
      activeMonth: '2026-09',
      months: { '2026-09': { income: 1, savingsTarget: 0, log: [{ id: 'a', date: '2026-09-03', cat: 'needs', amount: 5 }] } }
    });
    const m = s.months['2026-09'];
    expect(m.incomes).toEqual([{ id: 'income-2026-09', name: 'আয়', amount: 1, date: '2026-09-01', repeat: true }]);
    expect('income' in m).toBe(false);
    expect(m.closed).toBe(false);
    expect(m.log[0].lineId).toBeNull();
    expect(m.loggedDays).toEqual(['2026-09-03']);
    expect(m.budget.giving).toEqual([]);
    expect(m.saved).toBeNull();
    expect(m.cashStart).toBeNull();
    expect(m.reflection).toBe('');
    expect(m.locked).toBe(false);
  });
});

describe('lock', () => {
  function locked(): State {
    const m = september();
    m.locked = true;
    return { activeMonth: '2026-09', months: { '2026-09': m } };
  }

  it('refuses plan edits while locked', () => {
    const state = locked();
    expect(reducer(state, { type: 'updateLine', cat: 'needs', id: 'A', amount: 9999 })).toBe(state);
    expect(reducer(state, { type: 'setSavingsTarget', value: 1 })).toBe(state);
  });

  it('still takes spending while locked', () => {
    const next = reducer(locked(), { type: 'addSpend', date: '2026-09-16', cat: 'wants', amount: 50, pick: '', name: 'entry-4' });
    expect(next.months['2026-09'].log.at(-1)!).toMatchObject({ name: 'entry-4', amount: 50 });
  });

  it('takes plan edits again once unlocked', () => {
    const open = reducer(locked(), { type: 'setLocked', value: false });
    expect(open.months['2026-09'].locked).toBe(false);
    expect(reducer(open, { type: 'setSavingsTarget', value: 1 }).months['2026-09'].savingsTarget).toBe(1);
  });

  it('opens a new month unlocked', () => {
    const m = september();
    m.locked = true;
    expect(makeNewMonth(m).locked).toBe(false);
  });
});

describe('month policy', () => {
  function locked(): State {
    const m = september();
    m.locked = true;
    m.incomes.push({ id: 'J', name: 'income-b', amount: 500, date: null, repeat: false });
    return { activeMonth: '2026-09', months: { '2026-09': m } };
  }

  it('allows nothing on a missing month', () => {
    expect(canEdit(undefined, 'plan')).toBe(false);
    expect(canEdit(undefined, 'fact')).toBe(false);
  });

  it('allows plan edits only on an unlocked month', () => {
    const m = september();
    expect(canEdit(m, 'plan')).toBe(true);
    m.locked = true;
    expect(canEdit(m, 'plan')).toBe(false);
    expect(canEdit(m, 'fact')).toBe(true);
  });

  it('refuses every plan edit on a locked month', () => {
    const state = locked();
    const edits: Action[] = [
      { type: 'updateIncome', id: 'I', amount: 1 },
      { type: 'toggleIncomeRepeat', id: 'I' },
      { type: 'deleteIncome', id: 'I' },
      { type: 'setSavingsTarget', value: 1 },
      { type: 'addLine', cat: 'needs', id: 'Z' },
      { type: 'updateLine', cat: 'needs', id: 'A', amount: 1 },
      { type: 'deleteLine', cat: 'needs', id: 'A' },
      { type: 'toggleRepeat', cat: 'needs', id: 'A' },
      { type: 'addIncome', name: 'income-c', amount: 100, date: '2026-09-15', repeat: false, toSavings: 0 },
      { type: 'addIncome', name: 'income-c', amount: 100, date: null, repeat: false, toSavings: 0 }
    ];
    for (const a of edits) expect(reducer(state, a), a.type).toBe(state);
  });

  it('takes every fact on a locked month', () => {
    const state = locked();
    const facts: Action[] = [
      { type: 'addSpend', date: '2026-09-16', cat: 'wants', amount: 50, pick: '', name: 'entry-4' },
      { type: 'addLoan', loan: { id: 'L', name: 'person-a', amount: 100, date: '2026-09-10', from: 'spend' } },
      { type: 'receiveIncome', id: 'J', date: '2026-09-10' },
      { type: 'addCheck', date: '2026-09-15', amount: 100 },
      { type: 'setCashStart', value: 300 }
    ];
    for (const a of facts) expect(reducer(state, a), a.type).not.toBe(state);
    expect(reducer(state, { type: 'setCashStart', value: 300 }).months['2026-09'].cashStart).toBe(300);
  });

  it('refuses an income dated into a locked month while the active month is open', () => {
    const aug = blankMonth();
    aug.locked = true;
    const state: State = { activeMonth: '2026-09', months: { '2026-08': aug, '2026-09': september() } };
    expect(reducer(state, {
      type: 'addIncome', name: 'income-c', amount: 100, date: '2026-08-20', repeat: false, toSavings: 0
    })).toBe(state);
  });

  it('takes an income dated into an open month while the active month is locked', () => {
    const state = locked();
    state.months['2026-08'] = blankMonth();
    const next = reducer(state, {
      type: 'addIncome', name: 'income-c', amount: 100, date: '2026-08-20', repeat: false, toSavings: 0
    });
    expect(next.months['2026-08'].incomes.at(-1)).toMatchObject({ name: 'income-c' });
  });

  it('reopens a closed month and keeps its lock, savings, cash check and next start', () => {
    const aug = blankMonth();
    aug.incomes = [{ id: 'I', name: 'income-a', amount: 10000, date: '2026-08-01', repeat: true }];
    aug.savingsTarget = 2000;
    aug.log = [{ id: 'x', date: '2026-08-10', name: '', cat: 'needs', amount: 7000, lineId: null }];
    const start: State = { activeMonth: '2026-08', months: { '2026-08': aug } };
    const input: CloseInput = { saved: 2000, cash: 900, fill: false, extra: 0, nextSavingsTarget: 2000 };
    const closed = reducer(start, { type: 'closeMonth', month: '2026-08', input, reflection: '' });
    const before = closed.months['2026-08'];
    expect(canClose(closed, '2026-08')).toBe(false);

    let next = reducer(closed, { type: 'selectMonth', key: '2026-08' });
    next = reducer(next, { type: 'reopenMonth' });
    const m = next.months['2026-08'];
    expect(m.closed).toBe(false);
    expect(m.locked).toBe(true);
    expect(m.saved).toBe(before.saved);
    expect(m.checks).toEqual(before.checks);
    expect(m.checks.some((c) => c.date === '2026-08-31' && c.amount === 900)).toBe(true);
    expect(next.months['2026-09'].cashStart).toBe(900);
    expect(canClose(next, '2026-08')).toBe(true);
  });
});

describe('income', () => {
  it('adds a mid-month income and moves part of it to savings', () => {
    const state: State = { activeMonth: '2026-09', months: { '2026-09': september() } };
    const next = reducer(state, {
      type: 'addIncome', name: 'income-b', amount: 5000, date: '2026-09-15', repeat: false, toSavings: 2000
    });
    const m = next.months['2026-09'];
    expect(m.incomes.at(-1)).toMatchObject({ name: 'income-b', amount: 5000, date: '2026-09-15' });
    expect(m.savingsTarget).toBe(4000);
    expect(derive(m, '2026-09').spendable).toBe(16000);
  });

  it('refuses income changes while the plan is locked', () => {
    const m = september();
    m.locked = true;
    const state: State = { activeMonth: '2026-09', months: { '2026-09': m } };
    expect(reducer(state, {
      type: 'addIncome', name: '', amount: 100, date: '2026-09-15', repeat: false, toSavings: 0
    })).toBe(state);
    expect(reducer(state, { type: 'updateIncome', id: 'I', amount: 1 })).toBe(state);
    expect(reducer(state, { type: 'deleteIncome', id: 'I' })).toBe(state);
  });

  it('still marks an income as arrived while locked', () => {
    const m = september();
    m.locked = true;
    m.incomes[0].date = null;
    const next = reducer({ activeMonth: '2026-09', months: { '2026-09': m } }, { type: 'receiveIncome', id: 'I', date: '2026-09-05' });
    expect(next.months['2026-09'].incomes[0].date).toBe('2026-09-05');
  });

  it('marks an expected income as arrived', () => {
    const m = september();
    m.incomes[0].date = null;
    const next = reducer({ activeMonth: '2026-09', months: { '2026-09': m } }, { type: 'receiveIncome', id: 'I', date: '2026-09-05' });
    expect(next.months['2026-09'].incomes[0].date).toBe('2026-09-05');
  });
});

describe('close', () => {
  function withAugust(): State {
    const aug = blankMonth();
    aug.incomes = [{ id: 'I', name: 'income-a', amount: 10000, date: '2026-08-01', repeat: true }];
    aug.savingsTarget = 2000;
    aug.cashStart = 500;
    aug.log = [{ id: 'x', date: '2026-08-10', name: '', cat: 'needs', amount: 7000, lineId: null }];
    return { activeMonth: '2026-08', months: { '2026-08': aug } };
  }

  it('knows when a month can be closed', () => {
    const state = withAugust();
    state.months['2026-09'] = september();
    expect(canClose(state, '2026-08')).toBe(true);
    expect(canClose(state, '2026-09')).toBe(false);
    vi.setSystemTime(new Date(2026, 8, 28, 12));
    expect(canClose(state, '2026-09')).toBe(true);
    state.months['2026-08'].closed = true;
    expect(canClose(state, '2026-08')).toBe(false);
  });

  const input = (over: Partial<CloseInput> = {}): CloseInput => ({
    saved: 2000, cash: null, fill: true, extra: 0, nextSavingsTarget: 2500, ...over
  });

  it('plans a close from the counted cash', () => {
    const plan = closePlan(withAugust(), '2026-08', input({ cash: 1200 }));
    expect(plan).toMatchObject({
      at: '2026-08-31', book: 1500, gap: 300, fillGap: 300, extraSaved: 0, saved: 2000, forward: 1200, spent: 7300
    });
  });

  it('carries the book balance when cash is not counted', () => {
    const plan = closePlan(withAugust(), '2026-08', input());
    expect(plan).toMatchObject({ gap: 0, fillGap: 0, forward: 1500 });
  });

  it('leaves the gap unwritten when asked', () => {
    expect(closePlan(withAugust(), '2026-08', input({ cash: 1200, fill: false })).fillGap).toBe(0);
  });

  it('moves part of the counted cash to savings, never more than was counted', () => {
    expect(closePlan(withAugust(), '2026-08', input({ cash: 1200, extra: 400 }))).toMatchObject({
      extraSaved: 400, saved: 2400, forward: 800
    });
    expect(closePlan(withAugust(), '2026-08', input({ cash: 1200, extra: 5000 })).forward).toBe(0);
    expect(closePlan(withAugust(), '2026-08', input({ extra: 400 })).extraSaved).toBe(0);
  });

  it('previews the next month from its repeating plan', () => {
    const state = withAugust();
    state.months['2026-08'].budget.needs = [
      { id: 'A', name: 'a', amount: 3000, repeat: true },
      { id: 'B', name: 'b', amount: 900, repeat: false }
    ];
    expect(closePlan(state, '2026-08', input()).next).toEqual({
      key: '2026-09', income: 10000, committed: 3000, savingsTarget: 2500, spendable: 9000
    });
    const sep = september();
    sep.locked = true;
    state.months['2026-09'] = sep;
    expect(closePlan(state, '2026-08', input()).next).toEqual({
      key: '2026-09', income: 15000, committed: 2500, savingsTarget: 2000, spendable: 14500
    });
  });

  it('lists the categories that went over plan', () => {
    const state = withAugust();
    state.months['2026-08'].budget.needs = [{ id: 'A', name: 'a', amount: 6000, repeat: false }];
    state.months['2026-08'].log.push({ id: 'y', date: '2026-08-11', name: '', cat: 'wants', amount: 100, lineId: null });
    expect(closePlan(state, '2026-08', input()).overs).toEqual([{ key: 'needs', over: 1000 }]);
  });

  it('closes a month and starts the next from the counted cash', () => {
    const state = withAugust();
    expect(bookBalance(state, '2026-08', 2000)).toBe(1500);
    const next = reducer(state, { type: 'closeMonth', month: '2026-08', input: input({ cash: 1200 }), reflection: 'note' });
    const aug = next.months['2026-08'];
    expect(aug).toMatchObject({ saved: 2000, reflection: 'note', closed: true, locked: true });
    expect(aug.log.at(-1)).toMatchObject({ date: '2026-08-31', name: 'অজানা খরচ', amount: 300 });
    expect(aug.checks).toMatchObject([{ date: '2026-08-31', amount: 1200 }]);
    expect(expectedAt(aug, '2026-08-31')).toBe(1200);
    expect(next.activeMonth).toBe('2026-09');
    expect(next.months['2026-09']).toMatchObject({ cashStart: 1200, savingsTarget: 2500, closed: false });
    expect(next.months['2026-09'].incomes).toMatchObject([{ name: 'income-a', date: null }]);
  });

  it('records extra savings and counts the cash left after them', () => {
    const next = reducer(withAugust(), { type: 'closeMonth', month: '2026-08', input: input({ cash: 1500, extra: 500 }), reflection: '' });
    expect(next.months['2026-08'].saved).toBe(2500);
    expect(next.months['2026-08'].checks).toMatchObject([{ amount: 1000 }]);
    expect(next.months['2026-09'].cashStart).toBe(1000);
  });

  it('keeps a locked next month plan and carries the ledger figure when cash is not counted', () => {
    const state = withAugust();
    const sep = september();
    sep.locked = true;
    state.months['2026-09'] = sep;
    const next = reducer(state, { type: 'closeMonth', month: '2026-08', input: input({ nextSavingsTarget: 9 }), reflection: '' });
    expect(next.months['2026-09'].savingsTarget).toBe(2000);
    expect(next.months['2026-09'].cashStart).toBe(1500);
    expect(next.months['2026-08'].checks).toEqual([]);
  });
});

describe('undo', () => {
  function state(): State {
    const m = september();
    m.checks = [
      { id: 'c1', date: '2026-09-05', amount: 5000 },
      { id: 'c2', date: '2026-09-10', amount: 4000 }
    ];
    m.incomes.push({ id: 'X', name: 'income-x', amount: 300, date: null, repeat: false });
    m.loans = [{ id: 'L1', date: '2026-09-10', name: 'person-a', amount: 500, from: 'spend' }];
    m.draws = [{ id: 'D1', date: '2026-09-09', name: 'item-b', amount: 100, to: 'direct' }];
    m.incomes.push({ id: 'R1', name: 'x', amount: 100, date: '2026-09-12', repeat: false, loanId: 'L1' });
    const aug = blankMonth();
    aug.incomes = [{ id: 'R0', name: 'x', amount: 50, date: '2026-08-30', repeat: false, loanId: 'L1' }];
    return { activeMonth: '2026-09', months: { '2026-09': m, '2026-08': aug } };
  }

  /* Runs the action through the undo path, then its undo. */
  function roundTrip(before: State, action: Action) {
    const plan = undoable(before, action);
    if (!plan) throw new Error('action changed nothing');
    expect(plan.after).not.toEqual(before);
    return { plan, back: reducer(plan.after, plan.undo) };
  }

  const cases: [string, Action][] = [
    ['deleteLog', { type: 'deleteLog', id: 'e2' }],
    ['deleteLoan', { type: 'deleteLoan', id: 'L1' }],
    ['deleteLine', { type: 'deleteLine', cat: 'needs', id: 'A' }],
    ['deleteIncome', { type: 'deleteIncome', id: 'I' }],
    ['deleteCheck', { type: 'deleteCheck', id: 'c1' }],
    ['deleteMonth', { type: 'deleteMonth' }],
    ['addSpend', { type: 'addSpend', date: '2026-09-16', cat: 'wants', amount: 20, pick: '', name: 'entry-9' }],
    ['addSpend merged', { type: 'addSpend', date: '2026-09-15', cat: 'wants', amount: 20, pick: '', name: 'entry-2' }],
    ['addIncome', { type: 'addIncome', name: 'income-n', amount: 500, date: '2026-09-15', repeat: false, toSavings: 300 }],
    ['receiveIncome', { type: 'receiveIncome', id: 'X', date: '2026-09-15' }],
    ['addLoan', { type: 'addLoan', loan: { id: 'L2', date: '2026-09-11', name: 'person-b', amount: 200, from: 'savings' } }],
    ['addDraw', { type: 'addDraw', draw: { id: 'D2', date: '2026-09-11', name: 'item-a', amount: 200, to: 'month' } }],
    ['deleteDraw', { type: 'deleteDraw', id: 'D1' }]
  ];

  it.each(cases)('takes back %s exactly', (_name, action) => {
    const before = state();
    expect(roundTrip(before, action).back).toEqual(before);
  });

  it('puts a deleted entry back in place', () => {
    const { back } = roundTrip(state(), { type: 'deleteLog', id: 'e2' });
    expect(back.months['2026-09'].log.map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);
  });

  it('brings a deleted month back and opens it', () => {
    const { plan, back } = roundTrip(state(), { type: 'deleteMonth' });
    expect(plan.after.activeMonth).toBe('2026-08');
    expect(back.activeMonth).toBe('2026-09');
  });

  it('restores into the original month after switching months', () => {
    const before = state();
    const { plan } = roundTrip(before, { type: 'deleteLog', id: 'e1' });
    const moved = reducer(plan.after, { type: 'selectMonth', key: '2026-08' });
    const back = reducer(moved, plan.undo);
    expect(back.months['2026-09'].log).toEqual(before.months['2026-09'].log);
    expect(back.months['2026-08'].log).toEqual([]);
    expect(back.activeMonth).toBe('2026-08');
  });

  it('does nothing when the month is gone', () => {
    const { plan } = roundTrip(state(), { type: 'deleteLog', id: 'e1' });
    const gone = reducer(plan.after, { type: 'deleteMonth' });
    expect(reducer(gone, plan.undo)).toBe(gone);
  });

  it('keeps edits made after the action', () => {
    const { plan } = roundTrip(state(), { type: 'deleteLog', id: 'e2' });
    const edited = reducer(plan.after, { type: 'addCheck', date: '2026-09-14', amount: 100 });
    const back = reducer(edited, plan.undo);
    expect(back.months['2026-09'].log.map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);
    expect(back.months['2026-09'].checks.some((c) => c.date === '2026-09-14')).toBe(true);
  });

  it('undoes an add that merged into an existing entry', () => {
    const before = state();
    const { plan, back } = roundTrip(before, { type: 'addSpend', date: '2026-09-15', cat: 'wants', amount: 20, pick: '', name: 'entry-2' });
    expect(plan.after.months['2026-09'].log).toHaveLength(3);
    expect(plan.after.months['2026-09'].log[1].amount).toBe(320);
    expect(back.months['2026-09'].log).toEqual(before.months['2026-09'].log);
  });

  it('undoes an income add, including its share to savings', () => {
    const { plan, back } = roundTrip(state(), {
      type: 'addIncome', name: 'x', amount: 500, date: '2026-09-15', repeat: false, toSavings: 300
    });
    expect(plan.after.months['2026-09'].savingsTarget).toBe(2300);
    expect(back.months['2026-09'].incomes.map((x) => x.id)).toEqual(['I', 'X', 'R1']);
    expect(back.months['2026-09'].savingsTarget).toBe(2000);
  });

  it('brings back a deleted loan with its repayments in every month', () => {
    const before = state();
    const { plan, back } = roundTrip(before, { type: 'deleteLoan', id: 'L1' });
    expect(plan.after.months['2026-08'].incomes).toEqual([]);
    expect(plan.after.months['2026-09'].incomes.some((x) => x.loanId)).toBe(false);
    expect(back.months['2026-09'].loans).toEqual(before.months['2026-09'].loans);
    expect(back.months['2026-09'].incomes).toEqual(before.months['2026-09'].incomes);
    expect(back.months['2026-08'].incomes).toEqual(before.months['2026-08'].incomes);
  });

  it('is not refused by a lock', () => {
    const before = state();
    const { plan } = roundTrip(before, { type: 'deleteLine', cat: 'needs', id: 'A' });
    const locked = reducer(plan.after, { type: 'setLocked', value: true });
    const back = reducer(locked, plan.undo);
    expect(back.months['2026-09'].budget.needs).toEqual(before.months['2026-09'].budget.needs);
  });

  it('offers no undo for a refused action', () => {
    expect(undoable(state(), { type: 'deleteLog', id: 'missing' })).toBeNull();
  });
});

describe('streak', () => {
  it('warns after more than two blank days', () => {
    const m = blankMonth();
    m.loggedDays = ['2026-09-11'];
    expect(streak({ activeMonth: '2026-09', months: { '2026-09': m } })).toEqual({
      text: 'শেষ লেখা ৪ দিন আগে · ১১ সেপ্টেম্বর',
      warn: true
    });
  });
});

describe('week', () => {
  it('counts small spends on a repeating line inside the week', () => {
    const m = september();
    m.log.push({ id: 'e4', date: '2026-09-13', name: 'line-a', cat: 'needs', amount: 100, lineId: 'A' });
    expect(derive(m, '2026-09').week!.spent).toBe(600);
  });
});

describe('isBlank', () => {
  it('is true only for a month with nothing in it', () => {
    expect(isBlank(blankMonth())).toBe(true);
    expect(isBlank(september())).toBe(false);
  });
});

describe('updateLog', () => {
  const state = (): State => ({ activeMonth: '2026-09', months: { '2026-08': blankMonth(), '2026-09': september() } });

  it('changes an entry in place', () => {
    const next = reducer(state(), { type: 'updateLog', id: 'e2', date: '2026-09-14', cat: 'needs', amount: 450, pick: 'A', name: '' });
    expect(next.months['2026-09'].log.find((e) => e.id === 'e2')).toEqual({
      id: 'e2', date: '2026-09-14', name: 'line-a', cat: 'needs', amount: 450, lineId: 'A'
    });
  });

  it('moves an entry to another month and drops its line link', () => {
    const next = reducer(state(), { type: 'updateLog', id: 'e1', date: '2026-08-31', cat: 'needs', amount: 1000, pick: 'A', name: '' });
    expect(next.months['2026-09'].log.some((e) => e.id === 'e1')).toBe(false);
    expect(next.months['2026-08'].log).toEqual([{ id: 'e1', date: '2026-08-31', name: 'line-a', cat: 'needs', amount: 1000, lineId: null }]);
    expect(next.months['2026-08'].loggedDays).toEqual(['2026-08-31']);
  });

  it('refuses a zero amount', () => {
    const s = state();
    expect(reducer(s, { type: 'updateLog', id: 'e2', date: '2026-09-15', cat: 'wants', amount: 0, pick: '', name: '' })).toBe(s);
  });
});

describe('loans', () => {
  const lend = (from: 'spend' | 'savings', amount = 500) => ({
    id: 'L1', date: '2026-09-10', name: 'person-a', amount, from
  });
  const stateWith = (m: Month): State => ({ activeMonth: '2026-09', months: { '2026-09': m } });

  it('takes a spend loan out of the spendable pool only', () => {
    const base = derive(september(), '2026-09');
    const state = reducer(stateWith(september()), { type: 'addLoan', loan: lend('spend') });
    const m = state.months['2026-09'];
    const d = derive(m, '2026-09');
    expect(d.remaining).toBe(base.remaining - 500);
    expect(d.actual).toBe(base.actual);
    expect(d.perCategory.needs.actual).toBe(base.perCategory.needs.actual);
    expect(d.lentNames).toEqual(['person-a']);
    expect(d.lentSavings).toBe(0);
    expect(savingsHeld(m)).toBe(2000);
  });

  it('takes a savings loan out of savings only', () => {
    const base = derive(september(), '2026-09');
    const state = reducer(stateWith(september()), { type: 'addLoan', loan: lend('savings') });
    const m = state.months['2026-09'];
    const d = derive(m, '2026-09');
    expect(d.remaining).toBe(base.remaining);
    expect(d.spendable).toBe(base.spendable);
    expect(savingsHeld(m)).toBe(1500);
  });

  it('counts both kinds as cash that left', () => {
    const m = september();
    m.cashStart = 0;
    const before = expectedAt(m, '2026-09-15')!;
    const early = expectedAt(m, '2026-09-09');
    m.loans = [lend('spend', 300), { ...lend('savings', 200), id: 'L2' }];
    expect(expectedAt(m, '2026-09-15')).toBe(before - 500);
    expect(expectedAt(m, '2026-09-09')).toBe(early);
  });

  it('clears a loan when an income is linked to it, and reopens it when that income goes', () => {
    let state = reducer(stateWith(september()), { type: 'addLoan', loan: lend('spend') });
    state = reducer(state, {
      type: 'addIncome', id: 'R1', name: 'x', amount: 200, date: '2026-09-15', repeat: false, toSavings: 0, loanId: 'L1'
    });
    expect(loanRows(state)[0]).toMatchObject({ returned: 200, left: 300 });
    state = reducer(state, {
      type: 'addIncome', id: 'R2', name: 'x', amount: 300, date: '2026-09-15', repeat: false, toSavings: 0, loanId: 'L1'
    });
    expect(loanRows(state)[0].left).toBe(0);
    state = reducer(state, { type: 'deleteIncome', id: 'R2' });
    expect(loanRows(state)[0].left).toBe(300);
  });

  it('ignores an expected income that has not arrived', () => {
    const m = september();
    m.loans = [lend('spend')];
    m.incomes.push({ id: 'R', name: 'x', amount: 500, date: null, repeat: false, loanId: 'L1' });
    expect(loanRows(stateWith(m))[0].left).toBe(500);
  });

  it('lets a later month pay back an earlier loan', () => {
    const m = september();
    m.loans = [lend('spend')];
    const oct = blankMonth();
    oct.incomes = [{ id: 'R', name: 'x', amount: 500, date: '2026-10-03', repeat: false, loanId: 'L1' }];
    const rows = loanRows({ activeMonth: '2026-10', months: { '2026-09': m, '2026-10': oct } });
    expect(rows[0]).toMatchObject({ month: '2026-09', left: 0 });
  });

  it('adds a payback to spendable, or to savings when asked', () => {
    const state = reducer(stateWith(september()), { type: 'addLoan', loan: lend('savings') });
    const base = derive(state.months['2026-09'], '2026-09');
    const toSpend = reducer(state, {
      type: 'addIncome', name: 'x', amount: 500, date: '2026-09-15', repeat: false, toSavings: 0, loanId: 'L1'
    }).months['2026-09'];
    expect(derive(toSpend, '2026-09').spendable).toBe(base.spendable + 500);
    expect(toSpend.savingsTarget).toBe(2000);
    const toSave = reducer(state, {
      type: 'addIncome', name: 'x', amount: 500, date: '2026-09-15', repeat: false, toSavings: 500, loanId: 'L1'
    }).months['2026-09'];
    expect(derive(toSave, '2026-09').spendable).toBe(base.spendable);
    expect(toSave.savingsTarget).toBe(2500);
  });

  it('takes a loan while the plan is locked but still refuses income', () => {
    const m = september();
    m.locked = true;
    const state = reducer(stateWith(m), { type: 'addLoan', loan: lend('spend') });
    expect(state.months['2026-09'].loans).toHaveLength(1);
    const add = { type: 'addIncome', name: '', amount: 100, date: '2026-09-15', repeat: false, toSavings: 0, loanId: 'L1' } as const;
    expect(reducer(state, add)).toBe(state);
  });

  it('deletes a loan together with its repayments in every month', () => {
    const m = september();
    m.loans = [lend('spend')];
    m.incomes.push({ id: 'R1', name: 'x', amount: 100, date: '2026-09-12', repeat: false, loanId: 'L1' });
    const oct = blankMonth();
    oct.locked = true;
    oct.incomes = [
      { id: 'R2', name: 'x', amount: 200, date: '2026-10-03', repeat: false, loanId: 'L1' },
      { id: 'O', name: 'other', amount: 50, date: '2026-10-03', repeat: false }
    ];
    const state: State = { activeMonth: '2026-10', months: { '2026-09': m, '2026-10': oct } };
    const next = reducer(state, { type: 'deleteLoan', id: 'L1' });
    expect(next.months['2026-09'].loans).toEqual([]);
    expect(next.months['2026-09'].incomes.map((x) => x.id)).toEqual(['I']);
    expect(next.months['2026-10'].incomes.map((x) => x.id)).toEqual(['O']);
  });

  it('never repeats a repayment', () => {
    const state = reducer(stateWith(september()), { type: 'addLoan', loan: lend('spend') });
    const next = reducer(state, {
      type: 'addIncome', id: 'R', name: 'x', amount: 100, date: '2026-09-15', repeat: true, toSavings: 0, loanId: 'L1'
    });
    expect(next.months['2026-09'].incomes.at(-1)!.repeat).toBe(false);
  });

  it('splits loans into open and closed with what is still owed', () => {
    const m = september();
    m.loans = [lend('spend'), { ...lend('savings', 300), id: 'L2', date: '2026-09-11' }, { ...lend('spend', 100), id: 'L3', date: '2026-09-12' }];
    m.incomes.push({ id: 'R', name: 'x', amount: 300, date: '2026-09-13', repeat: false, loanId: 'L2' });
    m.incomes.push({ id: 'R3', name: 'x', amount: 100, date: '2026-09-13', repeat: false, loanId: 'L3' });
    const book = loanBook(stateWith(m));
    expect(book.open.map((r) => r.loan.id)).toEqual(['L1']);
    expect(book.closed.map((r) => r.loan.id)).toEqual(['L3', 'L2']);
    expect(book.owed).toBe(500);
  });

  it('labels loans the same way everywhere', () => {
    expect(loanSourceLabel('spend')).toBe('খরচের টাকা থেকে');
    expect(loanSourceLabel('savings')).toBe('সঞ্চয় থেকে');
    expect(loanName({ ...lend('spend'), name: '' })).toBe('ধার');
    expect(loanTitle(lend('spend'))).toBe('ধার, person-a');
    expect(loanTitle({ ...lend('spend'), name: '' })).toBe('ধার');
  });

  it('starts a repayment at what is still owed', () => {
    const m = september();
    m.loans = [lend('spend')];
    m.incomes.push({ id: 'R', name: 'x', amount: 200, date: '2026-09-13', repeat: false, loanId: 'L1' });
    expect(repaymentFor(loanRows(stateWith(m))[0])).toEqual({ name: 'ধার ফেরত, person-a', amount: 300, loanId: 'L1' });
  });

  it('refuses an empty loan', () => {
    const state = stateWith(september());
    expect(reducer(state, { type: 'addLoan', loan: lend('spend', 0) })).toBe(state);
  });

  it('adds an empty loan list to old saves and keeps it out of the next month', () => {
    const old: any = { activeMonth: '2026-09', months: { '2026-09': september() } };
    delete old.months['2026-09'].loans;
    expect(migrate(old).months['2026-09'].loans).toEqual([]);
    const m = september();
    m.loans = [lend('spend')];
    expect(makeNewMonth(m).loans).toEqual([]);
  });

  it('lowers the week budget for a loan lent before the week', () => {
    const m = september();
    const base = derive(m, '2026-09').week!.budget;
    m.loans = [{ ...lend('spend', 1000), date: '2026-09-10' }];
    expect(derive(m, '2026-09').week!.budget).toBeLessThan(base);
  });
});

describe('savings draws', () => {
  const stateWith = (m: Month): State => ({ activeMonth: '2026-09', months: { '2026-09': m } });
  const draw = (to: 'direct' | 'month', amount = 500) => ({ id: 'D1', date: '2026-09-10', name: 'item-a', amount, to });

  it('brings savings into the month: spendable and cash in hand go up', () => {
    const m = september();
    m.cashStart = 1000;
    const base = derive(m, '2026-09', 1000);
    const before = expectedAt(m, '2026-09-15');
    m.draws = [draw('month')];
    const d = derive(m, '2026-09', 1000);
    expect(d.spendable).toBe(base.spendable + 500);
    expect(d.remaining).toBe(base.remaining + 500);
    expect(d.leftAfterSaved).toBe(base.leftAfterSaved + 500);
    expect(d.fromSavings).toBe(500);
    expect(expectedAt(m, '2026-09-15')).toBe(before! + 500);
    expect(expectedAt(m, '2026-09-09')).toBe(expectedAt({ ...m, draws: [] }, '2026-09-09'));
  });

  it('spends savings directly: no month figure moves', () => {
    const m = september();
    m.cashStart = 1000;
    const base = derive(m, '2026-09', 1000);
    const before = expectedAt(m, '2026-09-15');
    m.draws = [draw('direct')];
    const d = derive(m, '2026-09', 1000);
    expect(d.spendable).toBe(base.spendable);
    expect(d.remaining).toBe(base.remaining);
    expect(d.leftAfterSaved).toBe(base.leftAfterSaved);
    expect(d.savingsSpent).toBe(500);
    expect(expectedAt(m, '2026-09-15')).toBe(before);
  });

  it('counts a brought-in draw in the book balance', () => {
    const state = stateWith(september());
    const base = bookBalance(state, '2026-09', 0);
    state.months['2026-09'].draws = [draw('month'), { ...draw('direct'), id: 'D2' }];
    expect(bookBalance(state, '2026-09', 0)).toBe(base + 500);
  });

  it('subtracts every draw in every month from what was saved', () => {
    const aug = blankMonth();
    aug.saved = 3000;
    aug.draws = [{ ...draw('direct', 400), date: '2026-08-20' }];
    const sep = september();
    sep.saved = 2000;
    sep.draws = [draw('month', 600)];
    expect(savingsBalance({ activeMonth: '2026-09', months: { '2026-08': aug, '2026-09': sep } })).toBe(4000);
  });

  it('takes a draw on a locked month, in the month of its date', () => {
    const m = september();
    m.locked = true;
    const aug = blankMonth();
    const state: State = { activeMonth: '2026-09', months: { '2026-09': m, '2026-08': aug } };
    const next = reducer(state, { type: 'addDraw', draw: { ...draw('direct'), date: '2026-08-20' } });
    expect(next.months['2026-08'].draws).toHaveLength(1);
    expect(next.months['2026-09'].draws).toHaveLength(0);
    const own = reducer(state, { type: 'addDraw', draw: draw('month') });
    expect(own.months['2026-09'].draws).toHaveLength(1);
  });

  it('refuses a draw bigger than the savings balance', () => {
    const m = september();
    const state = stateWith(m);
    expect(savingsBalance(state)).toBe(2000);
    expect(reducer(state, { type: 'addDraw', draw: draw('direct', 2001) })).toBe(state);
    expect(reducer(state, { type: 'addDraw', draw: draw('direct', 2000) }).months['2026-09'].draws).toHaveLength(1);
  });

  it('counts the savings a month holds until it is closed, and not a future month', () => {
    const aug = blankMonth();
    aug.savingsTarget = 1000;
    const oct = blankMonth();
    oct.savingsTarget = 5000;
    const state: State = { activeMonth: '2026-09', months: { '2026-08': aug, '2026-09': september(), '2026-10': oct } };
    expect(savingsBalance(state)).toBe(3000);
  });

  it('ignores an empty amount and an unknown month', () => {
    const state = stateWith(september());
    expect(reducer(state, { type: 'addDraw', draw: draw('direct', 0) })).toBe(state);
    expect(reducer(state, { type: 'addDraw', draw: { ...draw('direct'), date: '2026-05-01' } })).toBe(state);
  });

  it('deletes a draw from any month', () => {
    const m = september();
    m.draws = [draw('month')];
    const next = reducer(stateWith(m), { type: 'deleteDraw', id: 'D1' });
    expect(next.months['2026-09'].draws).toEqual([]);
  });

  it('adds an empty draw list to old saves and keeps it out of the next month', () => {
    const old: any = { activeMonth: '2026-09', months: { '2026-09': september() } };
    delete old.months['2026-09'].draws;
    expect(migrate(old).months['2026-09'].draws).toEqual([]);
    const m = september();
    m.draws = [draw('month')];
    expect(makeNewMonth(m).draws).toEqual([]);
  });
});
