import { addDaysISO, daysApart, daysInMonth, lastDayOf, nextMonthKey, prevMonthKey, saturdayOf, todayISO, uid } from './dates';
import { dayLabel, money, toBn } from './format';

export type CatKey = 'needs' | 'wants' | 'giving' | 'unexpected';

export interface Line {
  id: string;
  name: string;
  amount: number;
  repeat: boolean;
}

export interface LogEntry {
  id: string;
  date: string;
  name: string;
  cat: string;
  amount: number;
  lineId: string | null;
}

/* A null date means the income is expected but has not arrived yet. */
export interface Income {
  id: string;
  name: string;
  amount: number;
  date: string | null;
  repeat: boolean;
  /* Set when this income is money coming back from a loan. */
  loanId?: string;
}

/* Where the lent money came from: the spendable pool or the month's savings. */
export type LoanSource = 'spend' | 'savings';

export interface Loan {
  id: string;
  date: string;
  name: string;
  amount: number;
  from: LoanSource;
}

/* Savings taken back out: spent directly, or brought into the month's cash. */
export type DrawTo = 'direct' | 'month';

export interface Draw {
  id: string;
  date: string;
  name: string;
  amount: number;
  to: DrawTo;
}

export interface Check {
  id: string;
  date: string;
  amount: number;
}

export interface Month {
  incomes: Income[];
  savingsTarget: number;
  budget: Record<string, Line[]>;
  log: LogEntry[];
  loans: Loan[];
  draws: Draw[];
  reflection: string;
  saved: number | null;
  cashStart: number | null;
  checks: Check[];
  loggedDays: string[];
  locked: boolean;
  /* Set by the month-end close; the next month starts from its counted cash. */
  closed: boolean;
}

export interface State {
  activeMonth: string;
  months: Record<string, Month>;
}

export const CATEGORIES: { key: CatKey; label: string; tint: string }[] = [
  { key: 'needs', label: 'দরকারি', tint: 'var(--cat-needs)' },
  { key: 'wants', label: 'ইচ্ছা', tint: 'var(--cat-wants)' },
  { key: 'giving', label: 'অন্যের জন্য', tint: 'var(--cat-giving)' },
  { key: 'unexpected', label: 'অনাকাঙ্ক্ষিত', tint: 'var(--cat-unexpected)' }
];

export function catLabel(key: string): string {
  const c = CATEGORIES.find((x) => x.key === key);
  return c ? c.label : key;
}

export function makeNewMonth(fromMonth: Month): Month {
  const budget: Record<string, Line[]> = {};
  CATEGORIES.forEach((c) => {
    budget[c.key] = (fromMonth.budget[c.key] || [])
      .filter((l) => l.repeat)
      .map((l) => ({ id: uid(), name: l.name, amount: l.amount, repeat: true }));
  });
  const incomes = (fromMonth.incomes || [])
    .filter((x) => x.repeat)
    .map((x) => ({ id: uid(), name: x.name, amount: x.amount, date: null, repeat: true }));
  return {
    incomes,
    savingsTarget: fromMonth.savingsTarget,
    budget,
    log: [],
    loans: [],
    draws: [],
    reflection: '',
    saved: null,
    cashStart: null,
    checks: [],
    loggedDays: [],
    locked: false,
    closed: false
  };
}

export function blankMonth(): Month {
  const budget: Record<string, Line[]> = {};
  CATEGORIES.forEach((c) => {
    budget[c.key] = [];
  });
  return {
    incomes: [],
    savingsTarget: 0,
    budget,
    log: [],
    loans: [],
    draws: [],
    reflection: '',
    saved: null,
    cashStart: null,
    checks: [],
    loggedDays: [],
    locked: false,
    closed: false
  };
}

export function seed(): State {
  const key = todayISO().slice(0, 7);
  return { activeMonth: key, months: { [key]: blankMonth() } };
}

export function incomeTotal(m: Month): number {
  return (m.incomes || []).reduce((s, x) => s + (x.amount || 0), 0);
}

export function receivedUpto(m: Month, date: string): number {
  return (m.incomes || []).reduce((s, x) => s + (x.date != null && x.date <= date ? (x.amount || 0) : 0), 0);
}

/* Loans: money lent out and paid back later as income. */

export function lentFrom(m: Month, from: LoanSource): number {
  return (m.loans || []).reduce((s, l) => s + (l.from === from ? l.amount : 0), 0);
}

/* Cash that left through loans by `date`, whichever pool it came from. */
function loanedUpto(m: Month, date: string): number {
  return (m.loans || []).reduce((s, l) => s + (l.date <= date ? l.amount : 0), 0);
}

/* The month's savings after loans taken out of them; never below zero. */
export function savingsHeld(m: Month): number {
  return Math.max(0, m.savingsTarget - lentFrom(m, 'savings'));
}

/* Savings draws: money taken back out of savings. */

export function drawnTo(m: Month, to: DrawTo): number {
  return (m.draws || []).reduce((s, x) => s + (x.to === to ? x.amount : 0), 0);
}

/* Savings moved into the month's cash by `date`. Direct draws never touch cash in hand. */
function broughtUpto(m: Month, date: string): number {
  return (m.draws || []).reduce((s, x) => s + (x.to === 'month' && x.date <= date ? x.amount : 0), 0);
}

export const DRAW_TARGETS: { key: DrawTo; label: string }[] = [
  { key: 'direct', label: 'সরাসরি খরচ' },
  { key: 'month', label: 'খরচের টাকায় আনো' }
];

export function drawToLabel(to: DrawTo): string {
  return DRAW_TARGETS.find((t) => t.key === to)!.label;
}

/* The draw's name on its own, with a fallback. */
export function drawName(draw: Draw): string {
  return draw.name || 'সঞ্চয় থেকে';
}

/* Paid back so far: every arrived income linked to the loan, in any month. */
export function loanReturned(state: State, loanId: string): number {
  let total = 0;
  Object.keys(state.months).forEach((k) => {
    (state.months[k].incomes || []).forEach((x) => {
      if (x.loanId === loanId && x.date != null) total += x.amount || 0;
    });
  });
  return total;
}

export interface LoanRow {
  loan: Loan;
  month: string;
  returned: number;
  left: number;
}

/* Every loan across all months, oldest first. */
export function loanRows(state: State): LoanRow[] {
  const rows: LoanRow[] = [];
  Object.keys(state.months).forEach((k) => {
    (state.months[k].loans || []).forEach((loan) => {
      const returned = loanReturned(state, loan.id);
      rows.push({ loan, month: k, returned, left: Math.max(0, loan.amount - returned) });
    });
  });
  return rows.sort((a, b) => (a.loan.date < b.loan.date ? -1 : a.loan.date > b.loan.date ? 1 : 0));
}

export interface LoanBook {
  /* Still owed, oldest first. */
  open: LoanRow[];
  /* Fully repaid, newest first. */
  closed: LoanRow[];
  owed: number;
}

export function loanBook(state: State): LoanBook {
  const rows = loanRows(state);
  const open = rows.filter((r) => r.left > 0);
  return {
    open,
    closed: rows.filter((r) => r.left <= 0).reverse(),
    owed: open.reduce((s, r) => s + r.left, 0)
  };
}

export const LOAN_SOURCES: { key: LoanSource; label: string }[] = [
  { key: 'spend', label: 'খরচের টাকা থেকে' },
  { key: 'savings', label: 'সঞ্চয় থেকে' }
];

export function loanSourceLabel(from: LoanSource): string {
  return LOAN_SOURCES.find((s) => s.key === from)!.label;
}

/* The loan's name on its own, as in the loan list. */
export function loanName(loan: Loan): string {
  return loan.name || 'ধার';
}

/* The loan as one line among spends, marked as a loan. */
export function loanTitle(loan: Loan): string {
  return loan.name ? 'ধার, ' + loan.name : 'ধার';
}

export interface Repayment {
  name: string;
  amount: number;
  loanId: string;
}

/* A repayment starts as everything still owed on the loan. */
export function repaymentFor(row: LoanRow): Repayment {
  return { name: 'ধার ফেরত, ' + loanName(row.loan), amount: row.left, loanId: row.loan.id };
}

/* Brings an older month (key `k`) up to the current Month shape by filling every missing field with its default. */
export function migrateMonth(k: string, m: any): Month {
  if (!m.budget) m.budget = {};
  /* The old learning category was dropped; its spending counts as a want. */
  if (Array.isArray(m.budget.culture)) {
    m.budget.wants = (m.budget.wants || []).concat(m.budget.culture);
    delete m.budget.culture;
  }
  CATEGORIES.forEach((c) => {
    if (!Array.isArray(m.budget[c.key])) m.budget[c.key] = [];
  });
  if (!Array.isArray(m.log)) m.log = [];
  if (!Array.isArray(m.loans)) m.loans = [];
  if (!Array.isArray(m.draws)) m.draws = [];
  if (typeof m.reflection !== 'string') m.reflection = '';
  if (typeof m.saved !== 'number') m.saved = null;
  if (typeof m.cashStart !== 'number') m.cashStart = null;
  if (!Array.isArray(m.checks)) m.checks = [];
  if (!Array.isArray(m.loggedDays)) m.loggedDays = [];
  if (typeof m.locked !== 'boolean') m.locked = false;
  if (typeof m.closed !== 'boolean') m.closed = false;
  /* A single income number becomes one income that arrived on the 1st, as it was assumed before. */
  if (!Array.isArray(m.incomes)) {
    const amount = typeof m.income === 'number' ? m.income : 0;
    m.incomes = amount > 0 ? [{ id: 'income-' + k, name: 'আয়', amount, date: k + '-01', repeat: true }] : [];
  }
  delete m.income;
  m.log.forEach((e: LogEntry) => {
    if (e.lineId === undefined) e.lineId = null;
    if (e.cat === 'culture') e.cat = 'wants';
    if (m.loggedDays.indexOf(e.date) < 0) m.loggedDays.push(e.date);
  });
  return m as Month;
}

/* Brings an older save up to the current shape, month by month. */
export function migrate(s: any): State {
  Object.keys(s.months).forEach((k) => migrateMonth(k, s.months[k]));
  return s as State;
}

/* The one way outside state (a save or a backup) enters the app. Null when it is not a Hishab state. */
export function ingestState(raw: unknown): State | null {
  const s = raw as any;
  if (!s || typeof s !== 'object' || !s.months || typeof s.months !== 'object' || typeof s.activeMonth !== 'string') return null;
  return migrate(s);
}

/* Reconcile: checks the ledger against counted cash. */

/* Cash out by `date`: spending plus everything lent. */
function spentUpto(m: Month, date: string): number {
  return (m.log || []).reduce((s, e) => s + (e.date <= date ? (e.amount || 0) : 0), 0) + loanedUpto(m, date);
}

/* Counts income and savings brought in from the day they arrived; assumes `saved` has already left. */
export function expectedAt(m: Month, date: string): number | null {
  if (m.cashStart == null) return null;
  return m.cashStart + receivedUpto(m, date) + broughtUpto(m, date) - spentUpto(m, date) - (m.saved || 0);
}

export interface ReconRow {
  check: Check;
  expected: number | null;
  gap: number | null;
}

export function reconRows(m: Month): ReconRow[] {
  return (m.checks || []).slice()
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .map((c) => {
      const exp = expectedAt(m, c.date);
      return { check: c, expected: exp, gap: exp == null ? null : exp - c.amount };
    });
}

export function suggestedCashStart(state: State, monthKey: string): number | null {
  const pm = state.months[prevMonthKey(monthKey)];
  if (!pm || !pm.checks || !pm.checks.length) return null;
  const last = pm.checks.slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .pop()!;
  return last.amount;
}

export function savedTotal(state: State): number {
  return Object.keys(state.months).reduce((s, k) => s + (state.months[k].saved || 0), 0);
}

/* What savings holds now: each month's saved amount (or, until it is closed, the savings it
   holds), up to the current month, minus every draw in every month. */
export function savingsBalance(state: State): number {
  const now = todayISO().slice(0, 7);
  return Object.keys(state.months).reduce((s, k) => {
    const m = state.months[k];
    const put = m.saved ?? (k <= now ? savingsHeld(m) : 0);
    return s + put - drawnTo(m, 'direct') - drawnTo(m, 'month');
  }, 0);
}

/* Derived figures for a month. */

export interface CategoryTotals {
  planned: number;
  repeating: number;
  actual: number;
  committed: number;
  unlinked: number;
  /* Planned minus actual; below zero when the category went over. */
  left: number;
}

export interface Week {
  start: string;
  end: string;
  /* Dates of the week that fall inside this month. */
  days: string[];
  budget: number;
  spent: number;
  left: number;
  perDay: number;
}

export interface Derived {
  carry: number;
  income: number;
  received: number;
  /* Income written down but not arrived yet. */
  expected: number;
  spendable: number;
  planned: number;
  buffer: number;
  repeating: number;
  perCategory: Record<string, CategoryTotals>;
  lineActual: Record<string, number>;
  actual: number;
  /* Lent out of the spendable pool; savings loans are not here. */
  lent: number;
  /* Lent out of savings. */
  lentSavings: number;
  /* Savings brought into this month's cash. */
  fromSavings: number;
  /* Savings spent directly; no budget figure moves. */
  savingsSpent: number;
  /* Who borrowed from the spendable pool this month. */
  lentNames: string[];
  remaining: number;
  savingsHeld: number;
  /* What was saved once written at the close, the savings held before that. */
  savedOrHeld: number;
  /* Carry plus received income, minus savings, spending and everything lent. */
  leftAfterSaved: number;
  committedLeft: number;
  safeRemaining: number;
  expectedByNow: number;
  week: Week | null;
  perDay: number;
  todaySpent: number;
  byDay: Record<string, number>;
  dim: number;
  elapsedDays: number;
  daysLeft: number;
  isCurrent: boolean;
  isFuture: boolean;
}

/* Money still owed to repeating lines, given what each had received by then. */
function committedFrom(m: Month, lineSpent: Record<string, number>): number {
  let total = 0;
  CATEGORIES.forEach((c) => {
    (m.budget[c.key] || []).forEach((l) => {
      if (l.repeat) total += Math.max(0, l.amount - (lineSpent[l.id] || 0));
    });
  });
  return total;
}

/* The week's share is fixed on its first day, so spending inside the week never moves the target. */
function weekOf(m: Month, monthKey: string, spendable: number, todayStr: string): Week {
  const dim = daysInMonth(monthKey);
  const first = monthKey + '-01';
  const last = lastDayOf(monthKey);
  const sat = saturdayOf(todayStr);
  const fri = addDaysISO(sat, 6);
  const start = sat < first ? first : sat;
  const end = fri > last ? last : fri;

  const before: Record<string, number> = {};
  let spentBefore = 0;
  let spent = 0;
  (m.loans || []).forEach((l) => {
    if (l.from !== 'spend') return;
    if (l.date < start) spentBefore += l.amount;
    else if (l.date <= end) spent += l.amount;
  });
  (m.log || []).forEach((e) => {
    if (e.date < start) {
      spentBefore += e.amount || 0;
      if (e.lineId) before[e.lineId] = (before[e.lineId] || 0) + (e.amount || 0);
    } else if (e.date <= end) {
      spent += e.amount || 0;
    }
  });

  const days: string[] = [];
  for (let dt = start; dt <= end; dt = addDaysISO(dt, 1)) days.push(dt);
  const safeAtStart = spendable - spentBefore - committedFrom(m, before);
  const daysLeftAtStart = dim - Number(start.slice(8, 10)) + 1;
  const budget = safeAtStart <= 0 ? 0 : Math.round(safeAtStart / daysLeftAtStart * days.length);
  return { start, end, days, budget, spent, left: budget - spent, perDay: Math.round(budget / days.length) };
}

export function derive(m: Month, monthKey: string, carry = 0): Derived {
  const log = m.log || [];

  const lineActual: Record<string, number> = {};
  log.forEach((e) => {
    if (e.lineId) lineActual[e.lineId] = (lineActual[e.lineId] || 0) + (e.amount || 0);
  });

  const income = incomeTotal(m);
  const fromSavings = drawnTo(m, 'month');
  const spendable = income - m.savingsTarget + carry + fromSavings;
  let planned = 0;
  let repeating = 0;
  const perCategory: Record<string, CategoryTotals> = {};

  CATEGORIES.forEach((c) => {
    const lines = m.budget[c.key] || [];
    let catPlanned = 0;
    let catRepeating = 0;
    let catCommitted = 0;
    let catLinked = 0;
    lines.forEach((l) => {
      catPlanned += l.amount;
      catLinked += lineActual[l.id] || 0;
      if (l.repeat) {
        catRepeating += l.amount;
        catCommitted += Math.max(0, l.amount - (lineActual[l.id] || 0));
      }
    });
    const catActual = log.reduce((s, e) => s + (e.cat === c.key ? (e.amount || 0) : 0), 0);
    perCategory[c.key] = {
      planned: catPlanned,
      repeating: catRepeating,
      actual: catActual,
      committed: catCommitted,
      unlinked: catActual - catLinked,
      left: catPlanned - catActual
    };
    planned += catPlanned;
    repeating += catRepeating;
  });

  const committedLeft = committedFrom(m, lineActual);
  const buffer = spendable - planned;
  const actual = log.reduce((s, e) => s + (e.amount || 0), 0);
  const lent = lentFrom(m, 'spend');
  const lentSavings = lentFrom(m, 'savings');
  const savingsSpent = drawnTo(m, 'direct');
  const remaining = spendable - actual - lent;
  const received = (m.incomes || []).reduce((s, x) => s + (x.date != null ? (x.amount || 0) : 0), 0);
  const held = savingsHeld(m);
  const savedOrHeld = m.saved ?? held;
  const safeRemaining = remaining - committedLeft;

  const todayStr = todayISO();
  const todayMonthKey = todayStr.slice(0, 7);
  const isCurrent = monthKey === todayMonthKey;
  const dim = daysInMonth(monthKey);
  let elapsedDays: number;
  if (monthKey > todayMonthKey) {
    elapsedDays = 0;
  } else if (monthKey < todayMonthKey) {
    elapsedDays = dim;
  } else {
    elapsedDays = Number(todayStr.slice(8, 10));
  }
  const daysLeft = Math.max(1, dim - Math.max(1, elapsedDays) + 1);
  const expectedByNow = spendable * elapsedDays / dim;

  const byDay: Record<string, number> = {};
  log.forEach((e) => {
    byDay[e.date] = (byDay[e.date] || 0) + (e.amount || 0);
  });

  const week = isCurrent ? weekOf(m, monthKey, spendable, todayStr) : null;
  const perDay = week ? week.perDay : Math.round(Math.max(0, spendable) / dim);

  return {
    carry,
    income,
    received,
    expected: income - received,
    spendable,
    planned,
    buffer,
    repeating,
    perCategory,
    lineActual,
    actual,
    lent,
    lentSavings,
    fromSavings,
    savingsSpent,
    lentNames: (m.loans || []).filter((l) => l.from === 'spend').map(loanName),
    remaining,
    savingsHeld: held,
    savedOrHeld,
    leftAfterSaved: carry + received + fromSavings - savedOrHeld - actual - lent - lentSavings,
    committedLeft,
    safeRemaining,
    expectedByNow,
    week,
    perDay,
    todaySpent: isCurrent ? (byDay[todayStr] || 0) : 0,
    byDay,
    dim,
    elapsedDays,
    daysLeft,
    isCurrent,
    isFuture: monthKey > todayMonthKey
  };
}

/* One level deep and computed live, never frozen: editing an old entry updates
   what carried forward. Chaining would drag every past mistake along forever. */
export function carryInto(state: State, monthKey: string): number {
  const prevKey = prevMonthKey(monthKey);
  const pm = state.months[prevKey];
  if (!pm) return 0;
  if (prevKey >= todayISO().slice(0, 7)) return 0;
  return derive(pm, prevKey, 0).remaining;
}

/* Cash actually in hand at the start wins over the computed carry: part of the
   leftover may have been saved. 0 is a real answer, only null falls back. */
export function deriveMonth(state: State, monthKey: string): Derived {
  const m = state.months[monthKey];
  return derive(m, monthKey, m.cashStart ?? carryInto(state, monthKey));
}

/* Month-end close. */

/* The day the close is counted on: the month's last day, or today if it has not ended. */
export function closeDate(monthKey: string): string {
  const last = lastDayOf(monthKey);
  const today = todayISO();
  return today < last ? today : last;
}

/* Cash the ledger says should be left once `saved` has gone to savings. */
export function bookBalance(state: State, monthKey: string, saved: number): number {
  const m = state.months[monthKey];
  const at = closeDate(monthKey);
  return deriveMonth(state, monthKey).carry + receivedUpto(m, at) + broughtUpto(m, at) - spentUpto(m, at) - saved;
}

/* Sum of the plan lines that repeat each month. */
export function repeatingPlanned(m: Month): number {
  return CATEGORIES.reduce((s, c) => s + (m.budget[c.key] || []).reduce((t, l) => t + (l.repeat ? l.amount : 0), 0), 0);
}

/* What the person answers in the close dialog. */
export interface CloseInput {
  /* Moved to savings during the month. */
  saved: number;
  /* Cash counted on the close date, after `saved` left; null when not counted. */
  cash: number | null;
  /* Write a positive gap down as one unexpected spend. */
  fill: boolean;
  /* Part of the counted cash moved to savings at the close. */
  extra: number;
  /* Used only when the next month's plan is not locked. */
  nextSavingsTarget: number;
}

export interface ClosePlan {
  at: string;
  book: number;
  gap: number;
  fillGap: number;
  extraSaved: number;
  /* Everything saved this month, the extra included. */
  saved: number;
  forward: number;
  /* Spending including the filled gap. */
  spent: number;
  overs: { key: CatKey; over: number }[];
  next: { key: string; income: number; committed: number; savingsTarget: number; spendable: number };
}

/* Every figure of a month-end close, from the person's answers. */
export function closePlan(state: State, monthKey: string, input: CloseInput): ClosePlan {
  const m = state.months[monthKey];
  const d = deriveMonth(state, monthKey);
  const book = bookBalance(state, monthKey, input.saved);
  const counted = input.cash != null;
  const gap = counted ? book - input.cash! : 0;
  const fillGap = counted && gap > 0 && input.fill ? gap : 0;
  const extraSaved = counted ? Math.max(0, Math.min(input.extra, input.cash!)) : 0;
  const forward = counted ? input.cash! - extraSaved : book;

  const nextKey = nextMonthKey(monthKey);
  const existing = state.months[nextKey];
  const next = existing ?? makeNewMonth(m);
  const savingsTarget = existing && existing.locked ? existing.savingsTarget : input.nextSavingsTarget;
  const income = incomeTotal(next);

  return {
    at: closeDate(monthKey),
    book,
    gap,
    fillGap,
    extraSaved,
    saved: input.saved + extraSaved,
    forward,
    spent: d.actual + fillGap,
    overs: CATEGORIES
      .map((c) => ({ key: c.key, over: -d.perCategory[c.key].left, planned: d.perCategory[c.key].planned }))
      .filter((x) => x.planned > 0 && x.over > 0)
      .map(({ key, over }) => ({ key, over })),
    next: { key: nextKey, income, committed: repeatingPlanned(next), savingsTarget, spendable: income + forward - savingsTarget }
  };
}

/* Where the close dialog's answers start. */
export function closeDefaults(state: State, monthKey: string): { saved: number; nextSavingsTarget: number } {
  const m = state.months[monthKey];
  const next = state.months[nextMonthKey(monthKey)];
  return { saved: m.saved ?? savingsHeld(m), nextSavingsTarget: next ? next.savingsTarget : m.savingsTarget };
}

/* A month can be closed once it has ended, or in its last three days. */
export function canClose(state: State, monthKey: string): boolean {
  const m = state.months[monthKey];
  if (!m || m.closed) return false;
  const today = todayISO();
  const current = today.slice(0, 7);
  if (monthKey < current) return true;
  return monthKey === current && daysInMonth(monthKey) - Number(today.slice(8, 10)) < 3;
}

/* A plan edit changes what the month promised; a fact records what happened. */
export type EditKind = 'plan' | 'fact';

/* A lock fixes the plan only, so facts still go into a locked month. */
export function canEdit(m: Month | undefined, kind: EditKind): boolean {
  if (!m) return false;
  return kind === 'fact' || !m.locked;
}

export type Tone = 'good' | 'warn' | 'bad';

/* Nothing planned and nothing written: the month still needs setting up. */
export function isBlank(m: Month): boolean {
  return incomeTotal(m) === 0 && (m.log || []).length === 0 && (m.loans || []).length === 0 && (m.draws || []).length === 0 &&
    CATEGORIES.every((c) => (m.budget[c.key] || []).every((l) => !l.amount));
}

export function tone(d: Derived): Tone {
  if (d.remaining <= 0) return 'bad';
  if (d.safeRemaining <= 0 || d.actual > d.expectedByNow || (d.week && d.week.left < 0)) return 'warn';
  return 'good';
}

export function headline(d: Derived): string {
  if (d.isFuture) return 'মাস এখনো শুরু হয়নি।';
  if (!d.isCurrent) {
    return 'মাস শেষ। ' + money(Math.abs(d.remaining)) + (d.remaining < 0 ? ' বেশি গেছে।' : ' বেঁচেছিল।');
  }
  if (d.remaining <= 0) return 'বাজেট শেষ। এখন খরচ করলে সেভিংসে হাত পড়বে।';
  if (d.safeRemaining <= 0) return 'যা বাকি আছে পুরোটাই বাঁধা খরচে ধরা। নতুন কিছু কিনলে কোনো একটা বিল আটকে যাবে।';
  if (d.week && d.week.left < 0) return 'এই সপ্তাহের ভাগ থেকে ' + money(-d.week.left) + ' বেশি গেছে।';
  if (d.actual > d.expectedByNow) return 'মাসের গতির চেয়ে খরচ একটু বেশি হচ্ছে।';
  return 'ঠিক পথে আছো।';
}

/* Logging streak: a blank day must not read as a zero-spend day. */

export function lastLoggedDate(state: State): string {
  let best = '';
  Object.keys(state.months).forEach((k) => {
    (state.months[k].loggedDays || []).forEach((dt) => {
      if (dt > best) best = dt;
    });
  });
  return best;
}

export function streak(state: State): { text: string; warn: boolean } {
  const last = lastLoggedDate(state);
  if (!last) return { text: 'এখনো কিছু লেখা হয়নি।', warn: true };
  const gap = daysApart(last, todayISO());
  if (gap <= 0) return { text: 'আজকের হিসাব লেখা হয়েছে।', warn: false };
  return { text: 'শেষ লেখা ' + toBn(gap) + ' দিন আগে · ' + dayLabel(last), warn: gap > 2 };
}

/* Lists inside a month that undo works on; a plan line list is `budget:<cat>`. */
export type ListKey = 'log' | 'checks' | 'incomes' | 'loans' | 'draws' | `budget:${string}`;

type Item = { id: string };

/* One item-level step that takes an edit back. Steps never carry a whole month,
   except to bring back a deleted one. */
export type UndoStep =
  | { op: 'insert'; month: string; list: ListKey; index: number; item: Item }
  | { op: 'remove'; month: string; list: ListKey; id: string }
  | { op: 'patch'; month: string; list: ListKey; id: string; fields: Record<string, unknown> }
  | { op: 'unmark'; month: string; date: string }
  | { op: 'savings'; month: string; by: number }
  | { op: 'field'; month: string; key: string; value: unknown }
  | { op: 'month'; key: string; value: Month };

function listKeys(m: Month): ListKey[] {
  return ['log', 'checks', 'incomes', 'loans', 'draws', ...Object.keys(m.budget).map((c) => `budget:${c}` as ListKey)];
}

function listOf(m: Month, list: ListKey): Item[] {
  if (list.startsWith('budget:')) {
    const cat = list.slice(7);
    if (!m.budget[cat]) m.budget[cat] = [];
    return m.budget[cat];
  }
  const key = list as 'log' | 'checks' | 'incomes' | 'loans' | 'draws';
  if (!m[key]) m[key] = [];
  return m[key];
}

function readList(m: Month, list: ListKey): Item[] {
  if (list.startsWith('budget:')) return m.budget[list.slice(7)] || [];
  return m[list as 'log' | 'checks' | 'incomes' | 'loans' | 'draws'] || [];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function diffList(month: string, list: ListKey, before: Item[], after: Item[]): UndoStep[] {
  const removes: UndoStep[] = [];
  const patches: UndoStep[] = [];
  const inserts: UndoStep[] = [];
  const was = new Map(before.map((x) => [x.id, x]));
  const now = new Map(after.map((x) => [x.id, x]));
  for (const x of after) {
    const old = was.get(x.id);
    if (!old) {
      removes.push({ op: 'remove', month, list, id: x.id });
      continue;
    }
    const fields: Record<string, unknown> = {};
    const keys = new Set([...Object.keys(old), ...Object.keys(x)]);
    for (const k of keys) {
      const a = (old as Record<string, unknown>)[k];
      if (!same(a, (x as Record<string, unknown>)[k])) fields[k] = a;
    }
    if (Object.keys(fields).length) patches.push({ op: 'patch', month, list, id: x.id, fields });
  }
  before.forEach((x, index) => {
    if (!now.has(x.id)) inserts.push({ op: 'insert', month, list, index, item: x });
  });
  return [...removes, ...patches, ...inserts];
}

const LIST_FIELDS = new Set(['log', 'checks', 'incomes', 'loans', 'draws', 'budget', 'loggedDays', 'savingsTarget']);

function diffMonth(key: string, before: Month, after: Month): UndoStep[] {
  const steps: UndoStep[] = [];
  const lists = new Set([...listKeys(before), ...listKeys(after)]);
  for (const list of lists) {
    steps.push(...diffList(key, list, readList(before, list), readList(after, list)));
  }
  const had = new Set(before.loggedDays || []);
  for (const date of after.loggedDays || []) if (!had.has(date)) steps.push({ op: 'unmark', month: key, date });
  /* A shift, not a set, so a target edit made after the action survives the undo. */
  if (before.savingsTarget !== after.savingsTarget) {
    steps.push({ op: 'savings', month: key, by: before.savingsTarget - after.savingsTarget });
  }
  for (const k of Object.keys(before) as (keyof Month)[]) {
    if (LIST_FIELDS.has(k)) continue;
    if (!same(before[k], after[k])) steps.push({ op: 'field', month: key, key: k, value: before[k] });
  }
  return steps;
}

/* The steps that take `after` back to `before`, built item by item. */
export function inverseOf(before: State, after: State): UndoStep[] {
  const steps: UndoStep[] = [];
  for (const key of Object.keys(before.months)) {
    const a = after.months[key];
    if (!a) steps.push({ op: 'month', key, value: before.months[key] });
    else if (a !== before.months[key]) steps.push(...diffMonth(key, before.months[key], a));
  }
  return steps;
}

/* Applies an inverse. If a month it needs is gone, nothing changes and the same state comes back. */
export function applyInverse(prev: State, steps: UndoStep[]): State {
  if (steps.some((s) => s.op !== 'month' && !prev.months[s.month])) return prev;
  const state: State = structuredClone(prev);
  for (const s of steps) {
    if (s.op === 'month') {
      state.months[s.key] = structuredClone(s.value);
      state.activeMonth = s.key;
      continue;
    }
    const m = state.months[s.month];
    switch (s.op) {
      case 'insert': {
        const list = listOf(m, s.list);
        if (!list.some((x) => x.id === s.item.id)) list.splice(s.index, 0, structuredClone(s.item));
        break;
      }
      case 'remove': {
        const list = listOf(m, s.list);
        const i = list.findIndex((x) => x.id === s.id);
        if (i >= 0) list.splice(i, 1);
        break;
      }
      case 'patch': {
        const item = listOf(m, s.list).find((x) => x.id === s.id) as Record<string, unknown> | undefined;
        if (!item) break;
        for (const [k, v] of Object.entries(s.fields)) {
          if (v === undefined) delete item[k];
          else item[k] = structuredClone(v);
        }
        break;
      }
      case 'unmark':
        m.loggedDays = (m.loggedDays || []).filter((d) => d !== s.date);
        break;
      case 'savings':
        m.savingsTarget = Math.max(0, m.savingsTarget + s.by);
        break;
      case 'field':
        (m as unknown as Record<string, unknown>)[s.key] = structuredClone(s.value);
        break;
    }
  }
  return state;
}
