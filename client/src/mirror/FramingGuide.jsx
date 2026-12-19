import { useId } from "react";

/**
 * Framing overlay drawn in the DOM above the video. It is never part of the
 * captured pixels. Shapes are symmetric, so the overlay isn't mirrored and
 * its labels always read normally.
 */

// A simple T-shirt outline in a 1 × 1 box.
const SHIRT_PATH =
  "M .31 .03 L .41 0 Q .5 .11 .59 0 L .69 .03 L 1 .23 L .87 .42 L .78 .35 L .78 1 L .22 1 L .22 .35 L .13 .42 L 0 .23 Z";

function scalePath(path, x, y, w, h) {
  let axis = 0;
  return path.replace(/-?\d*\.?\d+/g, (n) => {
    const v = parseFloat(n);
    const out = axis % 2 === 0 ? x + v * w : y + v * h;
    axis += 1;
    return out.toFixed(1);
  });
}

export default function FramingGuide({ kind, width, height }) {
  const maskId = useId();
  if (!width || !height) return null;

  const font = Math.max(14, height * 0.032);
  const label = {
    fill: "white",
    fontSize: font,
    fontWeight: 600,
    textAnchor: "middle",
    style: { paintOrder: "stroke", stroke: "rgba(0,0,0,0.55)", strokeWidth: font * 0.25 },
  };

  let cutout;
  let outline;
  let labels;

  if (kind === "garment") {
    const gh = height * 0.82;
    const gw = Math.min(width * 0.9, gh * 0.95);
    const gx = (width - gw) / 2;
    const gy = (height - gh) / 2;
    const d = scalePath(SHIRT_PATH, gx, gy, gw, gh);
    cutout = <path d={d} fill="black" />;
    outline = <path d={d} />;
    labels = (
      <>
        <text x={width / 2} y={gy + gh * 0.13} {...label}>Collar</text>
        <text x={width / 2} y={gy + gh - font * 0.6} {...label}>Hem</text>
      </>
    );
  } else {
    // Head-to-waist portrait region.
    const ph = height * 0.94;
    const pw = Math.min(width * 0.9, ph * 0.68);
    const px = (width - pw) / 2;
    const py = (height - ph) / 2;
    const headRy = ph * 0.14;
    const headRx = headRy * 0.78;
    const headCy = py + headRy + ph * 0.02;
    const shoulderY = headCy + headRy + ph * 0.06;
    const body = `M ${px + pw * 0.08} ${py + ph} L ${px + pw * 0.08} ${shoulderY + ph * 0.1} Q ${px + pw * 0.1} ${shoulderY} ${px + pw * 0.3} ${shoulderY} L ${px + pw * 0.7} ${shoulderY} Q ${px + pw * 0.9} ${shoulderY} ${px + pw * 0.92} ${shoulderY + ph * 0.1} L ${px + pw * 0.92} ${py + ph} Z`;
    cutout = (
      <>
        <ellipse cx={width / 2} cy={headCy} rx={headRx * 1.15} ry={headRy * 1.12} fill="black" />
        <path d={body} fill="black" />
      </>
    );
    outline = (
      <>
        <ellipse cx={width / 2} cy={headCy} rx={headRx} ry={headRy} />
        <path d={body} />
      </>
    );
    labels = (
      <>
        <text x={width / 2} y={headCy + font * 0.35} {...label}>Head</text>
        <line x1={px} x2={px + pw} y1={py + ph - 2} y2={py + ph - 2} strokeDasharray="4 6" />
        <text x={width / 2} y={py + ph - font * 0.7} {...label}>Waist</text>
      </>
    );
  }

  return (
    <svg
      className="pointer-events-none absolute inset-0 h-full w-full"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <mask id={maskId}>
          <rect width={width} height={height} fill="white" />
          {cutout}
        </mask>
      </defs>
      <rect width={width} height={height} fill="rgba(6,3,15,0.42)" mask={`url(#${maskId})`} />
      <g
        fill="none"
        stroke="rgba(216,180,254,0.9)"
        strokeWidth={Math.max(2, height * 0.004)}
        strokeDasharray={`${height * 0.018} ${height * 0.012}`}
        strokeLinejoin="round"
      >
        {outline}
      </g>
      <g stroke="rgba(216,180,254,0.7)" strokeWidth={Math.max(1.5, height * 0.003)}>
        {labels}
      </g>
    </svg>
  );
}
