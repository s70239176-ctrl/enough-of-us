import { memo, useId, useMemo } from 'react';
import type { Address } from 'viem';
import { ENGRAVING_RADIUS, engraveSeal, engraveStrip } from './lib/engraving';

const EDGE = ENGRAVING_RADIUS + 1;

/**
 * The round engraving drawn from an address. `size` is its usual width in pixels, which sets the line weight; CSS may
 * scale it. Decorative to a screen reader: the address itself is always nearby as text.
 */
export const Seal = memo(function Seal({ address, size, line = 0.5, draw = false, className = '' }: { address: Address; size: number; line?: number; draw?: boolean; className?: string }) {
  const id = useId();
  const rings = useMemo(() => engraveSeal(address, size < 80 ? 'small' : 'fine'), [address, size]);
  return (
    <svg
      className={`seal ${draw ? 'seal-draw' : ''} ${className}`}
      viewBox={`${-EDGE} ${-EDGE} ${EDGE * 2} ${EDGE * 2}`}
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={(line * EDGE * 2) / size}
      aria-hidden="true"
    >
      <defs>
        {rings.map((ring, i) => (
          <path key={i} id={`${id}${i}`} d={ring.path} pathLength={1} />
        ))}
      </defs>
      {rings.map((ring, i) =>
        [1, -1].map((side) => (
          <g key={`${i}${side}`} transform={`scale(${side} 1)`}>
            {ring.turns.map((turn) => (
              <use key={turn} href={`#${id}${i}`} transform={`rotate(${turn})`} />
            ))}
          </g>
        )),
      )}
    </svg>
  );
});

/** The straight engraving drawn from an address: a border along the edge of a document. */
export const Strip = memo(function Strip({ address, height = 14, className = '' }: { address: Address; height?: number; className?: string }) {
  const id = useId();
  const strip = useMemo(() => engraveStrip(address, height), [address, height]);
  return (
    <svg className={`strip ${className}`} width="100%" height={height} aria-hidden="true">
      <defs>
        <pattern id={id} width={strip.period} height={height} patternUnits="userSpaceOnUse" fill="none" stroke="currentColor" strokeWidth={0.5}>
          {strip.paths.map((d, i) => (
            <path key={i} d={d} />
          ))}
        </pattern>
      </defs>
      <rect width="100%" height={height} fill={`url(#${id})`} />
    </svg>
  );
});
