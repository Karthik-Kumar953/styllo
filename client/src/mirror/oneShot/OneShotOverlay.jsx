/**
 * Live One Shot guidance over the mirrored preview (display space, never in
 * captured pixels): two zones labelled You and Shirt, the live crop
 * outlines once both are found, and the countdown ring.
 */
export default function OneShotOverlay({ auto, width, height, youSide }) {
  if (!width || !height) return null;
  const half = width / 2;
  const zone = (side) => ({ x: side === "left" ? width * 0.03 : half + width * 0.01, y: height * 0.05, w: half - width * 0.04, h: height * 0.9 });
  const you = zone(youSide);
  const shirt = zone(youSide === "left" ? "right" : "left");
  const ready = auto.status === "stabilizing" || auto.status === "countdown";
  const stroke = Math.max(2, height * 0.004);
  const font = Math.max(14, height * 0.03);
  const label = { fill: "white", fontSize: font, fontWeight: 600, textAnchor: "middle", style: { paintOrder: "stroke", stroke: "rgba(0,0,0,0.6)", strokeWidth: 4 } };
  const ring = Math.min(width, height) * 0.09;
  const circumference = 2 * Math.PI * ring;
  const crops = auto.oneShotCrops;

  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      {[["You", you], ["Shirt", shirt]].map(([name, z]) => (
        <g key={name}>
          <rect x={z.x} y={z.y} width={z.w} height={z.h} rx={height * 0.03} fill="none" stroke="rgba(216,180,254,0.55)" strokeWidth={stroke} strokeDasharray={`${height * 0.02} ${height * 0.014}`} />
          <text x={z.x + z.w / 2} y={z.y + font * 1.4} {...label}>{name}</text>
        </g>
      ))}
      {crops && (
        <>
          <rect x={crops.person.x} y={crops.person.y} width={crops.person.w} height={crops.person.h} fill="none" stroke={ready ? "rgba(52,211,153,0.95)" : "rgba(192,132,252,0.95)"} strokeWidth={stroke} />
          <rect x={crops.garment.x} y={crops.garment.y} width={crops.garment.w} height={crops.garment.h} fill="none" stroke={ready ? "rgba(52,211,153,0.95)" : "rgba(244,114,182,0.95)"} strokeWidth={stroke} />
        </>
      )}
      {ready && (
        <g transform={`translate(${width / 2} ${height / 2})`}>
          <circle r={ring} fill="rgba(6,3,15,0.45)" stroke="rgba(255,255,255,0.18)" strokeWidth={stroke * 2} />
          <circle r={ring} fill="none" stroke={auto.status === "countdown" ? "#f472b6" : "#c084fc"} strokeWidth={stroke * 2} strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - Math.min(1, Math.max(0, auto.progress)))} transform="rotate(-90)" />
          {auto.status === "countdown" && (
            <text y={ring * 0.35} fill="white" fontSize={ring} fontWeight="700" textAnchor="middle">{auto.countdownLeft}</text>
          )}
        </g>
      )}
    </svg>
  );
}
