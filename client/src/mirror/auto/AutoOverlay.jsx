import { garmentGuide } from "./frameGeometry.js";

/**
 * Hands-free overlay drawn above the live preview in display space. It is
 * DOM/SVG only and never part of captured pixels. The shirt guide sits on
 * the side the shopper chose; detections are mapped through the mirror.
 */
export default function AutoOverlay({ auto, stage, width, height, guideSide, mirrored }) {
  if (!width || !height) return null;
  const guide = stage === "garment" ? garmentGuide(guideSide, width, height, mirrored).display : null;
  const ready = auto.status === "stabilizing" || auto.status === "countdown";
  const stroke = Math.max(2, height * 0.004);
  const ring = Math.min(width, height) * 0.09;
  const circumference = 2 * Math.PI * ring;

  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      {guide && (
        <>
          <rect
            x={guide.x}
            y={guide.y}
            width={guide.w}
            height={guide.h}
            rx={height * 0.03}
            fill={ready ? "rgba(16,185,129,0.08)" : "rgba(6,3,15,0.18)"}
            stroke={ready ? "rgba(52,211,153,0.95)" : "rgba(216,180,254,0.9)"}
            strokeWidth={stroke}
            strokeDasharray={ready ? undefined : `${height * 0.02} ${height * 0.014}`}
          />
          <text
            x={guide.x + guide.w / 2}
            y={guide.y + height * 0.05}
            fill="white"
            fontSize={Math.max(14, height * 0.03)}
            fontWeight="600"
            textAnchor="middle"
            style={{ paintOrder: "stroke", stroke: "rgba(0,0,0,0.6)", strokeWidth: 4 }}
          >
            One shirt here
          </text>
        </>
      )}
      {auto.candidate && stage === "garment" && (
        <rect
          x={auto.candidate.x}
          y={auto.candidate.y}
          width={auto.candidate.w}
          height={auto.candidate.h}
          fill="none"
          stroke={ready ? "rgba(52,211,153,0.95)" : "rgba(251,191,36,0.9)"}
          strokeWidth={stroke}
        />
      )}
      {(auto.status === "stabilizing" || auto.status === "countdown") && (
        <g transform={`translate(${width / 2} ${height / 2})`}>
          <circle r={ring} fill="rgba(6,3,15,0.45)" stroke="rgba(255,255,255,0.18)" strokeWidth={stroke * 2} />
          <circle
            r={ring}
            fill="none"
            stroke={auto.status === "countdown" ? "#f472b6" : "#c084fc"}
            strokeWidth={stroke * 2}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - Math.min(1, Math.max(0, auto.progress)))}
            transform="rotate(-90)"
          />
          {auto.status === "countdown" && (
            <text y={ring * 0.35} fill="white" fontSize={ring} fontWeight="700" textAnchor="middle">
              {auto.countdownLeft}
            </text>
          )}
        </g>
      )}
    </svg>
  );
}
