/**
 * Guilloché: the fine interlaced line-work on banknotes, bonds and share certificates. Each figure here is drawn from
 * an address, so a fund, or a return slip, always has the same engraving and no two look alike.
 *
 * It is an aid to recognition, like a familiar letterhead, and not a security check: compare addresses for that.
 */
import { type Address, keccak256 } from 'viem';

const TURN = Math.PI * 2;

/** Radius of the drawing area; every curve stays inside it. */
export const ENGRAVING_RADIUS = 100;

export interface EngravedRing {
  /** One closed curve, as SVG path data centred on 0,0. */
  path: string;
  /** Draw the curve once at each of these angles, in degrees, and again mirrored: the crossings make the lattice. */
  turns: number[];
}

function* bytesOf(address: Address): Generator<number, never> {
  let block = keccak256(address);
  for (;;) {
    for (let i = 2; i < 66; i += 2) yield Number.parseInt(block.slice(i, i + 2), 16);
    block = keccak256(block);
  }
}

/** r(t) = mean + swing·sin(n·t) + detail·sin(h·n·t + phase), scaled so the ring exactly fills inner..outer. */
function ring(input: { inner: number; outer: number; petals: number; harmonic: number; detail: number; phase: number; copies: number }): EngravedRing {
  const { inner, outer, petals, harmonic, detail, phase, copies } = input;
  const wave = (t: number) => Math.sin(petals * t) + detail * Math.sin(harmonic * petals * t + phase);
  const points = Math.min(1080, Math.max(360, petals * harmonic * 16));
  const samples = Array.from({ length: points }, (_, i) => wave((i / points) * TURN));
  const low = Math.min(...samples);
  const high = Math.max(...samples);
  let path = '';
  samples.forEach((s, i) => {
    const t = (i / points) * TURN;
    const r = inner + ((s - low) / (high - low)) * (outer - inner);
    path += `${i === 0 ? 'M' : 'L'}${(r * Math.cos(t)).toFixed(2)} ${(r * Math.sin(t)).toFixed(2)}`;
  });
  const step = 360 / (petals * copies);
  return { path: `${path}Z`, turns: Array.from({ length: copies }, (_, i) => Number((i * step).toFixed(3))) };
}

/**
 * The round engraving for an address: a rim, a rosette and an eye. `fine` has the full line count, for figures from
 * about 80 pixels up; `small` thins the lines so they don't clog.
 */
export function engraveSeal(address: Address, detail: 'fine' | 'small' = 'fine'): EngravedRing[] {
  const bytes = bytesOf(address);
  const between = (low: number, high: number) => low + (bytes.next().value / 255) * (high - low);
  const whole = (low: number, high: number) => low + (bytes.next().value % (high - low + 1));
  const thin = (copies: number) => (detail === 'fine' ? copies : Math.max(2, Math.round(copies * 0.45)));

  const rimInner = between(62, 82);
  const eyeOuter = between(20, 38);
  const overlap = between(-1.5, 5);
  const rimPetals = whole(9, 22);
  const petals = whole(5, 13);
  return [
    ring({ inner: rimInner, outer: ENGRAVING_RADIUS, petals: rimPetals, harmonic: whole(2, 3), detail: between(0.05, 0.42), phase: between(0, TURN), copies: thin(Math.round(84 / rimPetals)) }),
    ring({ inner: eyeOuter - overlap, outer: rimInner + overlap, petals, harmonic: whole(2, 4), detail: between(0.08, 0.5), phase: between(0, TURN), copies: thin(Math.round(whole(44, 66) / petals)) }),
    ring({ inner: 5, outer: eyeOuter, petals: whole(3, 8), harmonic: 2, detail: between(0, 0.35), phase: between(0, TURN), copies: thin(whole(3, 5)) }),
  ];
}

export interface EngravedStrip {
  /** Width of one repeat; the tile joins itself seamlessly. */
  period: number;
  height: number;
  paths: string[];
}

/** The straight engraving for an address: a border that repeats along the edge of a document. */
export function engraveStrip(address: Address, height = 20): EngravedStrip {
  const bytes = bytesOf(keccak256(address).slice(0, 42) as Address);
  const pick = <T>(options: readonly T[]) => options[bytes.next().value % options.length]!;
  const period = pick([44, 52, 60, 68]);
  const harmonic = pick([2, 3]);
  const detail = pick([0.18, 0.28, 0.4]);
  const phase = (bytes.next().value / 255) * TURN;
  const copies = 6;
  const points = 64;
  const amplitude = (height / 2 - 0.75) / (1 + detail);
  const paths = Array.from({ length: copies * 2 }, (_, j) => {
    const shift = (Math.floor(j / 2) / copies) * TURN;
    const flip = j % 2 === 0 ? 1 : -1;
    let path = '';
    for (let i = 0; i <= points; i++) {
      const t = (i / points) * TURN + shift;
      const y = height / 2 + flip * amplitude * (Math.sin(t) + detail * Math.sin(harmonic * t + phase));
      path += `${i === 0 ? 'M' : 'L'}${((i / points) * period).toFixed(2)} ${y.toFixed(2)}`;
    }
    return path;
  });
  return { period, height, paths };
}
