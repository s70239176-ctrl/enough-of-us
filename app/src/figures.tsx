/** The figures: how money moves through a fund, what each onlooker can see of it, and how a fund has filled over time. */
import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Address } from 'viem';
import { Seal } from './engraving';
import { type ChartPoint, chartScale, raisedOverTime } from './lib/chart';
import { MEASURED_COSTS } from './lib/constants';
import { formatDate, formatDateTime, formatUsd, formatUsdShort } from './lib/format';
import type { LedgerLine, PotSummary } from './lib/pot';

/** Addresses used only to draw the engravings in the illustration. */
const SAMPLE_FUND: Address = '0xED9D9975F12A8E7Ab961d3fF895352A96DaF5523';
const SAMPLE_SLIP: Address = '0x51e9000000000000000000000000000000005110';
const EXAMPLE = MEASURED_COSTS[0];

// ------------------------------------------------------------------------------------------------ the donor list

const LIST = [
  { day: 19, amount: '$10.00', name: 'Flat 4B' },
  { day: 19, amount: '$5.00', name: 'Flat 2A' },
  { day: 20, amount: '$10.00', name: 'Flat 7C' },
  { day: 20, amount: '$10.00', name: 'Flat 1D' },
];

/** A December 2026 time for the illustrations, written the way the reader's own browser writes dates. */
const december = (day: number, hour = 12, minute = 0) => new Date(2026, 11, day, hour, minute).getTime() / 1000;

/** The same four contributions as a donor list would record them, and as a fund here does. */
export function DonorListComparison() {
  return (
    <figure className="comparison">
      <table>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col" className="num">
              Amount
            </th>
            <th scope="col" className="on-list">
              On a donor list
            </th>
            <th scope="col" className="on-fund">
              In a fund here
            </th>
          </tr>
        </thead>
        <tbody>
          {LIST.map((row, i) => (
            <tr key={row.name}>
              <td>{formatDate(december(row.day))}</td>
              <td className="num">{row.amount}</td>
              <td className="on-list">
                {row.name}
                {i === 0 && <span className="first-name">First name the landlord reads</span>}
              </td>
              <td className="on-fund">
                <span className="unsigned" aria-hidden="true" />
                <span className="visually-hidden">Not recorded</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <figcaption>Illustration: four contributions to one tenants’ fund, recorded two ways.</figcaption>
    </figure>
  );
}

// ------------------------------------------------------------------------------------------------ the money's route

function Arrow({ to, children, tone, area, seal }: { to: 'right' | 'left' | 'down'; children: ReactNode; tone?: 'refund' | 'pay'; area: string; seal?: ReactNode }) {
  return (
    <div className={`arrow arrow-${to} ${tone ? `arrow-${tone}` : ''} at-${area}`}>
      <div className="arrow-label">
        {seal}
        <span>{children}</span>
      </div>
      <span className="arrow-line" aria-hidden="true" />
    </div>
  );
}

/** One place the money stops: how much is there, what happens, and why. */
function Stop({ area, place, amount, becomes, title, seal, children }: { area: string; place: string; amount: string; becomes?: string; title: string; seal?: ReactNode; children: ReactNode }) {
  return (
    <div className={`stop at-${area}`}>
      <p className="stop-place">{place}</p>
      <div className="stop-figure">
        <p>
          {becomes ? <s>{amount}</s> : amount}
          {becomes && (
            <>
              <span className="becomes" aria-hidden="true" />
              <span className="visually-hidden"> becomes </span>
              {becomes}
            </>
          )}
        </p>
        {seal}
      </div>
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}

function Zone({ area, name, children }: { area: string; name: string; children: string }) {
  return (
    <p className={`zone at-${area}`} aria-hidden="true">
      {name} <span>{children}</span>
    </p>
  );
}

const usd = (dollars: string | number) => `$${Number(dollars).toFixed(2)}`;

/** One $5 contribution, all the way through both endings. */
export function MoneyRoute() {
  const fund = usd(EXAMPLE.tier);
  return (
    <figure className="route">
      <div className="route-grid">
        <Zone area="zone1" name="Zcash">
          Shielded
        </Zone>
        <Zone area="zone2" name="NEAR Intents">
          Swap, public
        </Zone>
        <Zone area="zone3" name="BNB Chain">
          Public
        </Zone>

        <Stop area="you" place="Zcash" amount={usd(EXAMPLE.pays)} title="You pay" seal={<Seal address={SAMPLE_SLIP} size={64} />}>
          In ZEC, from your shielded balance. Your browser first makes a <strong>return slip</strong>: a one-time key with its own
          engraving.
        </Stop>
        <Arrow to="right" area="a1">
          Sender hidden
        </Arrow>
        <Stop area="swapin" place="NEAR Intents" amount={usd(EXAMPLE.pays)} becomes={fund} title="It’s swapped">
          Into exactly {fund} of USDT, so every $5 looks alike. Any ZEC it doesn’t need goes back to you.
        </Stop>
        <Arrow to="right" area="a2">
          To a one-time address
        </Arrow>
        <Stop area="fund" place="BNB Chain" amount={fund} title="The fund holds it" seal={<Seal address={SAMPLE_FUND} size={120} />}>
          A contract with no owner. It credits your slip’s key and never learns who you are. Then it waits for the goal or the
          deadline.
        </Stop>

        <Arrow to="down" area="a3" tone="pay">
          <strong>Goal met</strong> Anyone can press release
        </Arrow>
        <Stop area="payee" place="BNB Chain" amount={fund} title="The payee is paid">
          With everyone else’s money, at the one address that signed the terms. The fund can’t pay anyone else.
        </Stop>

        <Arrow to="left" area="a4" tone="refund" seal={<Seal address={SAMPLE_SLIP} size={48} />}>
          <strong>Goal missed</strong> Your slip signs
        </Arrow>
        <Stop area="swapout" place="NEAR Intents" amount={fund} becomes={usd(EXAMPLE.returned)} title="It’s swapped back">
          Into ZEC. The difference is what the swap costs. We add no fee.
        </Stop>
        <Arrow to="left" area="a5" tone="refund">
          Refund
        </Arrow>
        <Stop area="back" place="Zcash" amount={usd(EXAMPLE.returned)} title="You’re refunded">
          In ZEC, at a new shielded address. You need no account, no BNB and no name.
        </Stop>

        <figcaption>
          One $5 contribution, and both ways it can end. Prices are live quotes from NEAR Intents on 22 December 2026. A relayer
          pays the BNB Chain fees. It can deliver a refund but can’t change where it goes.
        </figcaption>
      </div>
    </figure>
  );
}

// ------------------------------------------------------------------------------------------------ who can see what

const FACTS = [
  { id: 'time', label: 'When', value: formatDateTime(december(19, 20, 26)) },
  { id: 'usd', label: 'Amount the fund received', value: '$5.00' },
  { id: 'zec', label: 'Amount of ZEC paid', value: '0.00831179 ZEC' },
  { id: 'key', label: 'One-time key it was credited to', value: '0x51e9…5110' },
  { id: 'return', label: 'Shielded address for returned ZEC', value: 'u1ay3aawll…660q9p' },
  { id: 'ip', label: 'Your internet address', value: '203.0.113.24' },
  { id: 'account', label: 'Your shielded balance and history', value: 'Hidden inside Zcash' },
] as const;

type FactId = (typeof FACTS)[number]['id'];

/** Mirrors the table in docs/SECURITY.md, which says how each of these is known. */
export const ONLOOKERS: { id: string; who: string; sees: readonly FactId[]; note: string }[] = [
  {
    id: 'bnb',
    who: 'The payee, the organizer, or anyone on BNB Chain',
    sees: ['time', 'usd', 'key'],
    note: 'They see money arrive, and a key that means nothing to them. A refund also leads from here to the swap explorer, which is public.',
  },
  {
    id: 'zcash',
    who: 'Anyone on the Zcash chain',
    sees: ['time', 'zec'],
    note: 'They see ZEC leave the shielded pool for the swap service, and not which account it left.',
  },
  {
    id: 'explorer',
    who: 'Anyone with the swap explorer',
    sees: ['time', 'usd', 'zec', 'return'],
    note: 'This is the leak to know about. The explorer shows where returned ZEC goes, and it leads to the fund’s own entry. So use a new address every time; the page refuses one it knows you’ve used.',
  },
  {
    id: 'swap',
    who: 'NEAR Intents, the swap service',
    sees: ['time', 'usd', 'zec', 'return', 'ip'],
    note: 'It carries out both swaps, so it knows the most. It still isn’t told your name.',
  },
  {
    id: 'relayer',
    who: 'Our relayer',
    sees: ['time', 'usd', 'key', 'ip'],
    note: 'It sends your transactions so that you don’t need BNB. It is never sent a Zcash address.',
  },
  {
    id: 'nodes',
    who: 'The servers that read BNB Chain for you',
    sees: ['time', 'usd', 'key', 'ip'],
    note: 'Your browser asks them about your fund and your slip, so they can tie both to your internet address. A VPN or Tor hides it.',
  },
];

/** One contribution's record, with whatever the chosen onlooker can't see blacked out. */
export function RedactedRecord() {
  const [who, setWho] = useState(ONLOOKERS[0]!.id);
  const name = useId();
  const onlooker = ONLOOKERS.find((o) => o.id === who)!;
  return (
    <div className="redaction">
      <div className="onlooker">
        <fieldset className="onlookers">
          <legend>Look at one contribution as</legend>
          {ONLOOKERS.map((o) => (
            <label key={o.id} className={o.id === who ? 'chosen' : ''}>
              <input type="radio" name={name} value={o.id} checked={o.id === who} onChange={() => setWho(o.id)} />
              <span>{o.who}</span>
            </label>
          ))}
        </fieldset>
        <p className="record-note" aria-live="polite">
          {onlooker.note}
        </p>
      </div>
      <div className="record">
        <p className="record-head">
          <span>Record of one contribution</span>
          <span>Example</span>
        </p>
        <dl>
          {FACTS.map((fact) => {
            const seen = onlooker.sees.includes(fact.id);
            return (
              <div key={fact.id}>
                <dt>{fact.label}</dt>
                <dd className={seen ? 'seen' : 'redacted'}>
                  <span aria-hidden={!seen}>{fact.value}</span>
                  {!seen && <span className="visually-hidden">They can’t see this</span>}
                </dd>
              </div>
            );
          })}
          <div>
            <dt>Your name</dt>
            <dd className="never">
              <span className="unsigned" aria-hidden="true" />
              <span>Never asked for</span>
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ raised over time

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

const HEIGHT = 236;
const MARGIN = { top: 26, right: 14, bottom: 32, left: 42 };

/** The fund's total from opening to deadline. The statement of account is the same data as a table. */
export function RaisedChart({ pot, lines, now }: { pot: PotSummary; lines: LedgerLine[]; now: number }) {
  const [frame, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const points = useMemo(() => raisedOverTime(lines), [lines]);
  const end = Math.max(pot.deadline, points.at(-1)?.time ?? 0);
  const { x, y, yTicks, xTicks } = useMemo(
    () => chartScale({ start: pot.createdAt, end, top: pot.raised > pot.goal ? pot.raised : pot.goal, width, height: HEIGHT, margin: MARGIN }),
    [pot.createdAt, end, pot.raised, pot.goal, width],
  );
  const until = Math.min(now, end);
  const base = y(0n);
  const last = points.at(-1);
  const line = points.reduce((d, p) => `${d}H${x(p.time)}V${y(p.total)}`, `M${x(pot.createdAt)} ${base}`) + `H${x(until)}`;
  const chosen: ChartPoint | undefined = active === null ? undefined : points[active];

  const nearest = (clientX: number, box: DOMRect) => {
    const at = clientX - box.left;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(x(p.time) - at) < Math.abs(x(points[best]!.time) - at)) best = i;
    });
    return best;
  };
  const onPointer = (e: PointerEvent<SVGSVGElement>) => points.length > 0 && setActive(nearest(e.clientX, e.currentTarget.getBoundingClientRect()));
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step || points.length === 0) return;
    e.preventDefault();
    setActive((i) => Math.min(points.length - 1, Math.max(0, (i ?? (step > 0 ? -1 : points.length)) + step)));
  };

  return (
    <div className="chart" ref={frame}>
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          tabIndex={0}
          aria-label={`Total raised over time: ${formatUsdShort(pot.raised)} of ${formatUsdShort(pot.goal)} from ${points.length} contributions between ${formatDate(pot.createdAt)} and ${formatDate(until)}. Use the left and right arrow keys to read each one.`}
          onPointerMove={onPointer}
          onPointerDown={onPointer}
          onPointerLeave={() => setActive(null)}
          onBlur={() => setActive(null)}
          onKeyDown={onKey}
        >
          {yTicks.map((tick) => (
            <g key={String(tick)}>
              <line className="grid" x1={MARGIN.left} x2={width - MARGIN.right} y1={y(tick)} y2={y(tick)} />
              <text className="tick" x={MARGIN.left - 10} y={y(tick)} dy="0.35em" textAnchor="end">
                {formatUsdShort(tick)}
              </text>
            </g>
          ))}
          {xTicks.map((tick, i) => (
            <text key={tick} className="tick" x={x(tick)} y={HEIGHT - 8} textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}>
              {formatDate(tick)}
            </text>
          ))}
          <line className="goal-line" x1={MARGIN.left} x2={width - MARGIN.right} y1={y(pot.goal)} y2={y(pot.goal)} />
          <text className="goal-label" x={width - MARGIN.right} y={y(pot.goal) - 9} textAnchor="end">
            Goal {formatUsdShort(pot.goal)}
          </text>
          {points.length > 0 && (
            <>
              <path className="area" d={`${line}V${base}Z`} />
              <path className="line" d={line} />
              {until < end && <line className="now" x1={x(until)} x2={x(until)} y1={y(pot.raised)} y2={base} />}
              {points.map((p, i) => {
                // Where dots would run together, only the line's corners mark a contribution, plus the last one's dot.
                const next = points[i + 1];
                if (next && i !== active && x(next.time) - x(p.time) < 12) return null;
                return <circle key={i} className={i === active ? 'dot dot-active' : 'dot'} cx={x(p.time)} cy={y(p.total)} r={4.5} />;
              })}
              {last && active === null && (
                <text className="end-label" x={x(until) + (until < end ? 8 : -8)} y={y(last.total) + (until < end ? 5 : -12)} textAnchor={until < end ? 'start' : 'end'}>
                  {formatUsdShort(last.total)}
                  {pot.status === 'failed' && `, ${formatUsdShort(pot.goal - last.total)} short`}
                </text>
              )}
              {chosen && <line className="crosshair" x1={x(chosen.time)} x2={x(chosen.time)} y1={MARGIN.top} y2={base} />}
            </>
          )}
        </svg>
      )}
      <div className="chart-tip" aria-live="polite" style={chosen ? { left: Math.min(Math.max(x(chosen.time), MARGIN.left + 98), width - 92), top: Math.max(0, y(chosen.total) - 78) } : { visibility: 'hidden' }}>
        {chosen && (
          <>
            <strong>{formatUsd(chosen.total)} raised</strong>
            <span>
              +{formatUsd(chosen.amount)}, {formatDateTime(chosen.time)}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
