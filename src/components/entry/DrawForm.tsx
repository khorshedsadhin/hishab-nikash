import { useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { uid } from '@/lib/dates';
import { money } from '@/lib/format';
import { DRAW_TARGETS, savingsBalance, type Derived, type DrawTo } from '@/lib/model';
import { cn } from '@/lib/utils';
import { useStore, useUndoable } from '@/state/store';
import { AmountInput, chip, chipOff, chipOn, DatePick, entryDate, useEntryDates } from './fields';

/* Taking money out of savings: spend it directly, or bring it into the month's cash. */
export function DrawForm({ d, onDone }: { d: Derived; onDone?: () => void }) {
  const { state } = useStore();
  const run = useUndoable();
  const range = useEntryDates();
  const [amount, setAmount] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [to, setTo] = useState<DrawTo>('direct');
  const [date, setDate] = useState(range.initial);
  const amountRef = useRef<HTMLInputElement>(null);
  const amt = amount ?? 0;
  const balance = savingsBalance(state);

  function submit(e: FormEvent) {
    e.preventDefault();
    const when = entryDate(state, amt, date, 'কত টাকা সঞ্চয় থেকে নিলে লেখো।', amountRef);
    if (!when) return;
    if (amt > balance) {
      toast.error('সঞ্চয়ে আছে মাত্র ' + money(balance) + '। এর বেশি নেওয়া যাবে না।');
      amountRef.current?.focus();
      return;
    }
    run({ type: 'addDraw', draw: { id: uid(), date: when, name, amount: amt, to } }, money(amt) + ' সঞ্চয় থেকে নেওয়া হয়েছে।');
    setAmount(null);
    setName('');
    if (onDone) onDone();
    else amountRef.current?.focus();
  }

  return (
    <form onSubmit={submit} className="grid gap-4" style={{ '--tint': 'var(--primary)' } as CSSProperties}>
      <AmountInput value={amount} onChange={setAmount} inputRef={amountRef} label="কত টাকা সঞ্চয় থেকে নিলে" />
      <Input
        placeholder="কীসের জন্য (না লিখলেও চলবে)"
        aria-label="কীসের জন্য"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="h-11 rounded-xl"
      />
      <fieldset>
        <legend className="mb-2 text-sm text-muted-foreground">টাকা কোথায় যাবে?</legend>
        <div className="flex flex-wrap gap-2">
          {DRAW_TARGETS.map((o) => (
            <button
              key={o.key}
              type="button"
              aria-pressed={to === o.key}
              onClick={() => setTo(o.key)}
              className={cn(chip, to === o.key ? chipOn : chipOff)}
            >
              {o.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {amt > 0 && amt <= balance
            ? 'সঞ্চয়ে থাকবে ' + money(balance - amt) + (to === 'month'
              ? '। খরচের টাকা হবে ' + money(d.remaining + amt) + '।'
              : '। মাসের খরচের টাকা একই থাকবে।')
            : 'এখন সঞ্চয়ে আছে ' + money(balance) + '।'}
        </p>
        {amt > balance && (
          <p className="mt-1 text-xs text-danger">সঞ্চয়ে এত টাকা নেই।</p>
        )}
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-sm text-muted-foreground">কবে নিলে</legend>
        <DatePick value={date} onChange={setDate} start={range.start} end={range.end} />
      </fieldset>
      <Button type="submit" className="h-12 rounded-xl font-fig text-base font-semibold">
        {amt > 0 ? money(amt) + ' সঞ্চয় থেকে নাও' : 'সঞ্চয় থেকে নাও'}
      </Button>
    </form>
  );
}
