import React from "react";
import { decodeLegacyUnicodeEscapes } from "@engine";
import { cn } from "./utils";

export type FlagIconSize = "sm" | "md" | "lg";

export interface FlagIconProps {
  code?: string | null;
  size?: FlagIconSize;
  className?: string;
  title?: string;
}

export interface NodeDisplayMeta {
  decodedFullName: string;
  displayName: string;
  flagCode: string | null;
  prefixTag: string | null;
}

const SIZE_CLASSES: Record<FlagIconSize, string> = {
  sm: "w-[18px] h-[13px]",
  md: "w-[20px] h-[14px]",
  lg: "w-[24px] h-[17px]"
};

// Reusable 5-point star polygon generator centered at (cx, cy)
function starPoints(cx: number, cy: number, outerR: number, innerR = outerR * 0.4): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = ((i * 36 - 90) * Math.PI) / 180;
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(2)},${(cy + r * Math.sin(angle)).toFixed(2)}`);
  }
  return pts.join(" ");
}

// Mini Union Jack canton for AU / NZ (occupies 0,0 -> 11,8.5)
const MiniUnionJack: React.FC = () => (
  <g>
    <rect x="0" y="0" width="11" height="8.5" fill="#012169" />
    <path d="M0,0 L11,8.5 M11,0 L0,8.5" stroke="#FFFFFF" strokeWidth="1.6" />
    <path d="M0,0 L11,8.5 M11,0 L0,8.5" stroke="#C8102E" strokeWidth="0.7" />
    <path d="M5.5,0 V8.5 M0,4.25 H11" stroke="#FFFFFF" strokeWidth="2.4" />
    <path d="M5.5,0 V8.5 M0,4.25 H11" stroke="#C8102E" strokeWidth="1.3" />
  </g>
);

function renderFlagArtwork(code: string): React.ReactNode | null {
  switch (code) {
    case "HK":
      return (
        <>
          <rect width="24" height="17" fill="#DE2910" />
          <g fill="#FFFFFF" transform="translate(12 8.5)">
            {[0, 72, 144, 216, 288].map((deg) => (
              <g key={deg} transform={`rotate(${deg})`}>
                <path d="M0,-0.4 C1.5,-1.5 1.8,-3.7 0.2,-4.7 C-1.1,-3.8 -1.1,-1.7 0,-0.4 Z" />
                <circle cx="0.15" cy="-2.6" r="0.32" fill="#DE2910" />
              </g>
            ))}
          </g>
        </>
      );

    case "MO":
      return (
        <>
          <rect width="24" height="17" fill="#00785E" />
          <g fill="#FFDE00">
            <polygon points={starPoints(12, 3.1, 1.05)} />
            <polygon points={starPoints(9.2, 4.1, 0.72)} />
            <polygon points={starPoints(14.8, 4.1, 0.72)} />
            <polygon points={starPoints(7.4, 5.8, 0.65)} />
            <polygon points={starPoints(16.6, 5.8, 0.65)} />
          </g>
          <g fill="#FFFFFF">
            <path d="M12,5.3 C13.5,7.2 13.5,9.5 12,10.8 C10.5,9.5 10.5,7.2 12,5.3 Z" />
            <path d="M11.6,10.7 C9.3,10.5 7.9,9.3 8.1,7.8 C9.8,8.1 11,9.2 11.6,10.7 Z" />
            <path d="M12.4,10.7 C14.7,10.5 16.1,9.3 15.9,7.8 C14.2,8.1 13,9.2 12.4,10.7 Z" />
            <rect x="6.5" y="11.6" width="11" height="0.9" rx="0.45" />
            <rect x="8.2" y="13.2" width="7.6" height="0.8" rx="0.4" />
            <rect x="10" y="14.6" width="4" height="0.7" rx="0.35" />
          </g>
        </>
      );

    case "TW":
      return (
        <>
          <rect width="24" height="17" fill="#FE0000" />
          <rect width="12" height="8.5" fill="#000095" />
          <g transform="translate(6 4.25)">
            {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((deg) => (
              <polygon
                key={deg}
                points="-0.55,-1.7 0,-3.15 0.55,-1.7"
                fill="#FFFFFF"
                transform={`rotate(${deg})`}
              />
            ))}
            <circle r="1.75" fill="#000095" />
            <circle r="1.45" fill="#FFFFFF" />
          </g>
        </>
      );

    case "SG":
      return (
        <>
          <rect width="24" height="8.5" fill="#EF3340" />
          <rect y="8.5" width="24" height="8.5" fill="#FFFFFF" />
          <circle cx="6.2" cy="4.25" r="2.7" fill="#FFFFFF" />
          <circle cx="7.35" cy="4.25" r="2.35" fill="#EF3340" />
          <g fill="#FFFFFF">
            <polygon points={starPoints(8.4, 2.75, 0.55)} />
            <polygon points={starPoints(9.65, 3.7, 0.55)} />
            <polygon points={starPoints(9.2, 5.2, 0.55)} />
            <polygon points={starPoints(7.6, 5.2, 0.55)} />
            <polygon points={starPoints(7.15, 3.7, 0.55)} />
          </g>
        </>
      );

    case "JP":
      return (
        <>
          <rect width="24" height="17" fill="#FFFFFF" />
          <circle cx="12" cy="8.5" r="4.5" fill="#BC002D" />
        </>
      );

    case "US":
      return (
        <>
          <rect width="24" height="17" fill="#FFFFFF" />
          {[0, 2, 4, 6, 8, 10, 12].map((i) => (
            <rect key={i} y={(i * 17) / 13} width="24" height={17 / 13} fill="#B22234" />
          ))}
          <rect width="10.8" height={(7 * 17) / 13} fill="#3C3B6E" />
          <g fill="#FFFFFF">
            {[1.6, 3.8, 6.0, 8.2, 9.6].map((x) =>
              [1.6, 3.8, 6.0, 7.8].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="0.45" />)
            )}
          </g>
        </>
      );

    case "MY":
      return (
        <>
          <rect width="24" height="17" fill="#FFFFFF" />
          {[0, 2, 4, 6, 8, 10, 12].map((i) => (
            <rect key={i} y={(i * 17) / 14} width="24" height={17 / 14} fill="#CC0001" />
          ))}
          <rect width="11.5" height={(8 * 17) / 14} fill="#010066" />
          <circle cx="5.2" cy="4.85" r="2.75" fill="#FFCC00" />
          <circle cx="6.1" cy="4.85" r="2.35" fill="#010066" />
          <polygon points={starPoints(8.3, 4.85, 1.85, 0.85)} fill="#FFCC00" />
        </>
      );

    case "KH":
      return (
        <>
          <rect width="24" height="17" fill="#032EA1" />
          <rect y="4.25" width="24" height="8.5" fill="#E00025" />
          <path
            d="M7.5,11.6 H16.5 V10.6 H15.6 V9.2 H14.8 V7.7 L14.2,6.7 L13.6,7.7 V8.7 H12.8 V6.8 L12,5.3 L11.2,6.8 V8.7 H10.4 V7.7 L9.8,6.7 L9.2,7.7 V9.2 H8.4 V10.6 H7.5 Z"
            fill="#FFFFFF"
          />
        </>
      );

    case "TH":
      return (
        <>
          <rect width="24" height="17" fill="#A51931" />
          <rect y="2.83" width="24" height="11.34" fill="#FFFFFF" />
          <rect y="5.66" width="24" height="5.68" fill="#2D2A4A" />
        </>
      );

    case "MM":
      return (
        <>
          <rect width="24" height="5.67" fill="#FECB00" />
          <rect y="5.67" width="24" height="5.67" fill="#34B233" />
          <rect y="11.33" width="24" height="5.67" fill="#EA2839" />
          <polygon points={starPoints(12, 8.9, 4.3, 1.65)} fill="#FFFFFF" />
        </>
      );

    case "LA":
      return (
        <>
          <rect width="24" height="17" fill="#CE1126" />
          <rect y="4.25" width="24" height="8.5" fill="#002868" />
          <circle cx="12" cy="8.5" r="3.1" fill="#FFFFFF" />
        </>
      );

    case "GB":
      return (
        <>
          <rect width="24" height="17" fill="#012169" />
          <path d="M0,0 L24,17 M24,0 L0,17" stroke="#FFFFFF" strokeWidth="3.2" />
          <path d="M0,0 L24,17 M24,0 L0,17" stroke="#C8102E" strokeWidth="1.4" />
          <path d="M12,0 V17 M0,8.5 H24" stroke="#FFFFFF" strokeWidth="4.8" />
          <path d="M12,0 V17 M0,8.5 H24" stroke="#C8102E" strokeWidth="2.7" />
        </>
      );

    case "DE":
      return (
        <>
          <rect width="24" height="5.67" fill="#151515" />
          <rect y="5.67" width="24" height="5.67" fill="#DD0000" />
          <rect y="11.33" width="24" height="5.67" fill="#FFCE00" />
        </>
      );

    case "KR":
      return (
        <>
          <rect width="24" height="17" fill="#FFFFFF" />
          <g transform="translate(12 8.5)">
            <circle r="3.8" fill="#CD2E3A" />
            <path d="M-3.8,0 A3.8,3.8 0 0,0 3.8,0 A1.9,1.9 0 0,1 0,0 A1.9,1.9 0 0,0 -3.8,0 Z" fill="#0047A0" />
            <circle cx="-1.9" cy="0" r="1.9" fill="#CD2E3A" />
            <circle cx="1.9" cy="0" r="1.9" fill="#0047A0" />
          </g>
          <g stroke="#111111" strokeWidth="0.85">
            <path d="M4.2,5.3 L6.6,2.8 M5.1,6.1 L7.5,3.6 M6.0,6.9 L8.4,4.4" />
            <path d="M15.6,4.4 L18.0,6.9 M16.5,3.6 L18.9,6.1 M17.4,2.8 L19.8,5.3" strokeDasharray="1.4 0.7" />
            <path d="M4.2,11.7 L6.6,14.2 M5.1,10.9 L7.5,13.4 M6.0,10.1 L8.4,12.6" strokeDasharray="1.4 0.7" />
            <path d="M15.6,12.6 L18.0,10.1 M16.5,13.4 L18.9,10.9 M17.4,14.2 L19.8,11.7" strokeDasharray="1.4 0.7" />
          </g>
        </>
      );

    case "FR":
      return (
        <>
          <rect width="8" height="17" fill="#0055A4" />
          <rect x="8" width="8" height="17" fill="#FFFFFF" />
          <rect x="16" width="8" height="17" fill="#EF4135" />
        </>
      );

    case "CA":
      return (
        <>
          <rect width="6" height="17" fill="#D80621" />
          <rect x="6" width="12" height="17" fill="#FFFFFF" />
          <rect x="18" width="6" height="17" fill="#D80621" />
          <path
            d="M12,3.4 L13.1,6.1 L14.7,5.5 L14.1,7.8 L16.1,7.2 L15.4,8.6 L16.6,9.4 L14.3,10.6 L14.6,11.8 L12.4,11.3 V13.6 H11.6 V11.3 L9.4,11.8 L9.7,10.6 L7.4,9.4 L8.6,8.6 L7.9,7.2 L9.9,7.8 L9.3,5.5 L10.9,6.1 Z"
            fill="#D80621"
          />
        </>
      );

    case "AU":
      return (
        <>
          <rect width="24" height="17" fill="#012169" />
          <MiniUnionJack />
          <g fill="#FFFFFF">
            <polygon points={starPoints(5.5, 12.8, 1.9, 0.85)} />
            <polygon points={starPoints(17.5, 3.6, 1.1, 0.48)} />
            <polygon points={starPoints(15.2, 7.6, 1.1, 0.48)} />
            <polygon points={starPoints(20.1, 6.8, 1.1, 0.48)} />
            <polygon points={starPoints(17.6, 13.0, 1.1, 0.48)} />
            <circle cx="19.1" cy="9.7" r="0.65" />
          </g>
        </>
      );

    case "NL":
      return (
        <>
          <rect width="24" height="5.67" fill="#AE1C28" />
          <rect y="5.67" width="24" height="5.67" fill="#FFFFFF" />
          <rect y="11.33" width="24" height="5.67" fill="#21468B" />
        </>
      );

    case "IN":
      return (
        <>
          <rect width="24" height="5.67" fill="#FF9933" />
          <rect y="5.67" width="24" height="5.67" fill="#FFFFFF" />
          <rect y="11.33" width="24" height="5.67" fill="#138808" />
          <circle cx="12" cy="8.5" r="2.1" fill="none" stroke="#000080" strokeWidth="0.65" />
          <circle cx="12" cy="8.5" r="0.55" fill="#000080" />
        </>
      );

    case "TR":
      return (
        <>
          <rect width="24" height="17" fill="#E30A17" />
          <circle cx="9.8" cy="8.5" r="4.1" fill="#FFFFFF" />
          <circle cx="11.1" cy="8.5" r="3.3" fill="#E30A17" />
          <polygon points={starPoints(15.2, 8.5, 1.85, 0.72)} fill="#FFFFFF" />
        </>
      );

    case "VN":
      return (
        <>
          <rect width="24" height="17" fill="#DA251D" />
          <polygon points={starPoints(12, 8.8, 4.5, 1.75)} fill="#FFFF00" />
        </>
      );

    case "PH":
      return (
        <>
          <rect width="24" height="8.5" fill="#0038A8" />
          <rect y="8.5" width="24" height="8.5" fill="#CE1126" />
          <polygon points="0,0 10.8,8.5 0,17" fill="#FFFFFF" />
          <circle cx="3.8" cy="8.5" r="1.75" fill="#FCD116" />
          <g fill="#FCD116">
            <circle cx="1.6" cy="2.8" r="0.65" />
            <circle cx="1.6" cy="14.2" r="0.65" />
            <circle cx="8.3" cy="8.5" r="0.65" />
          </g>
        </>
      );

    case "ID":
      return (
        <>
          <rect width="24" height="8.5" fill="#CE1126" />
          <rect y="8.5" width="24" height="8.5" fill="#FFFFFF" />
        </>
      );

    case "RU":
      return (
        <>
          <rect width="24" height="5.67" fill="#FFFFFF" />
          <rect y="5.67" width="24" height="5.67" fill="#0039A6" />
          <rect y="11.33" width="24" height="5.67" fill="#D52B1E" />
        </>
      );

    case "BR":
      return (
        <>
          <rect width="24" height="17" fill="#009C3B" />
          <polygon points="12,2.1 21.3,8.5 12,14.9 2.7,8.5" fill="#FFDF00" />
          <circle cx="12" cy="8.5" r="3.4" fill="#002776" />
          <path d="M8.8,7.8 Q12,6.7 15.2,9.2" fill="none" stroke="#FFFFFF" strokeWidth="0.9" />
        </>
      );

    case "AR":
      return (
        <>
          <rect width="24" height="5.67" fill="#74ACDF" />
          <rect y="5.67" width="24" height="5.67" fill="#FFFFFF" />
          <rect y="11.33" width="24" height="5.67" fill="#74ACDF" />
          <circle cx="12" cy="8.5" r="1.8" fill="#F6B40E" />
        </>
      );

    case "CH":
      return (
        <>
          <rect width="24" height="17" fill="#D52B1E" />
          <rect x="10.2" y="3.8" width="3.6" height="9.4" fill="#FFFFFF" />
          <rect x="7.3" y="6.7" width="9.4" height="3.6" fill="#FFFFFF" />
        </>
      );

    case "SE":
      return (
        <>
          <rect width="24" height="17" fill="#006AA7" />
          <rect x="7.2" width="3.2" height="17" fill="#FECC00" />
          <rect y="6.9" width="24" height="3.2" fill="#FECC00" />
        </>
      );

    case "NO":
      return (
        <>
          <rect width="24" height="17" fill="#BA0C2F" />
          <rect x="6.5" width="4.4" height="17" fill="#FFFFFF" />
          <rect y="6.3" width="24" height="4.4" fill="#FFFFFF" />
          <rect x="7.6" width="2.2" height="17" fill="#00205B" />
          <rect y="7.4" width="24" height="2.2" fill="#00205B" />
        </>
      );

    case "FI":
      return (
        <>
          <rect width="24" height="17" fill="#FFFFFF" />
          <rect x="6.8" width="3.6" height="17" fill="#003580" />
          <rect y="6.7" width="24" height="3.6" fill="#003580" />
        </>
      );

    case "IT":
      return (
        <>
          <rect width="8" height="17" fill="#009246" />
          <rect x="8" width="8" height="17" fill="#FFFFFF" />
          <rect x="16" width="8" height="17" fill="#CE2B37" />
        </>
      );

    case "ES":
      return (
        <>
          <rect width="24" height="4.25" fill="#AA151B" />
          <rect y="4.25" width="24" height="8.5" fill="#F1BF00" />
          <rect y="12.75" width="24" height="4.25" fill="#AA151B" />
          <rect x="5.8" y="6.4" width="2.8" height="4.2" rx="0.6" fill="#AA151B" />
          <rect x="6.5" y="7.2" width="1.4" height="2.6" fill="#F1BF00" />
        </>
      );

    case "PL":
      return (
        <>
          <rect width="24" height="8.5" fill="#FFFFFF" />
          <rect y="8.5" width="24" height="8.5" fill="#DC143C" />
        </>
      );

    case "UA":
      return (
        <>
          <rect width="24" height="8.5" fill="#0057B7" />
          <rect y="8.5" width="24" height="8.5" fill="#FFD700" />
        </>
      );

    case "AE":
      return (
        <>
          <rect x="6.5" width="17.5" height="5.67" fill="#00732F" />
          <rect x="6.5" y="5.67" width="17.5" height="5.67" fill="#FFFFFF" />
          <rect x="6.5" y="11.33" width="17.5" height="5.67" fill="#151515" />
          <rect width="6.5" height="17" fill="#FF0000" />
        </>
      );

    case "ZA":
      return (
        <>
          <rect width="24" height="8.5" fill="#E03C31" />
          <rect y="8.5" width="24" height="8.5" fill="#001489" />
          <path d="M0,0 L11.5,8.5 L0,17" fill="none" stroke="#FFFFFF" strokeWidth="4.6" />
          <path d="M10.5,8.5 H24" stroke="#FFFFFF" strokeWidth="4.8" />
          <path d="M0,0 L11.5,8.5 L0,17" fill="none" stroke="#007749" strokeWidth="3.0" />
          <path d="M10.5,8.5 H24" stroke="#007749" strokeWidth="3.0" />
          <polygon points="0,2.2 8.2,8.5 0,14.8" fill="#FFB81C" />
          <polygon points="0,3.8 6.1,8.5 0,13.2" fill="#151515" />
        </>
      );

    case "CN":
      return (
        <>
          <rect width="24" height="17" fill="#DE2910" />
          <g fill="#FFDE00">
            <polygon points={starPoints(4.5, 4.6, 2.25, 0.88)} />
            <polygon points={starPoints(8.4, 2.2, 0.72)} />
            <polygon points={starPoints(9.8, 3.8, 0.72)} />
            <polygon points={starPoints(9.8, 6.0, 0.72)} />
            <polygon points={starPoints(8.4, 7.6, 0.72)} />
          </g>
        </>
      );

    case "NZ":
      return (
        <>
          <rect width="24" height="17" fill="#012169" />
          <MiniUnionJack />
          <g fill="#CC142B" stroke="#FFFFFF" strokeWidth="0.45">
            <polygon points={starPoints(17.8, 3.8, 1.35, 0.58)} />
            <polygon points={starPoints(15.2, 7.6, 1.25, 0.55)} />
            <polygon points={starPoints(20.4, 6.8, 1.2, 0.52)} />
            <polygon points={starPoints(17.8, 13.0, 1.45, 0.62)} />
          </g>
        </>
      );

    case "IE":
      return (
        <>
          <rect width="8" height="17" fill="#169B62" />
          <rect x="8" width="8" height="17" fill="#FFFFFF" />
          <rect x="16" width="8" height="17" fill="#FF883E" />
        </>
      );

    case "MX":
      return (
        <>
          <rect width="8" height="17" fill="#006847" />
          <rect x="8" width="8" height="17" fill="#FFFFFF" />
          <rect x="16" width="8" height="17" fill="#CE1126" />
          <circle cx="12" cy="8.5" r="1.9" fill="#8C6239" />
          <path d="M10.4,9.8 Q12,11.1 13.6,9.8" fill="none" stroke="#006847" strokeWidth="0.85" />
        </>
      );

    case "CL":
      return (
        <>
          <rect width="24" height="8.5" fill="#FFFFFF" />
          <rect y="8.5" width="24" height="8.5" fill="#D52B1E" />
          <rect width="8.5" height="8.5" fill="#0039A6" />
          <polygon points={starPoints(4.25, 4.35, 2.25, 0.88)} fill="#FFFFFF" />
        </>
      );

    case "CO":
      return (
        <>
          <rect width="24" height="8.5" fill="#FCD116" />
          <rect y="8.5" width="24" height="4.25" fill="#003893" />
          <rect y="12.75" width="24" height="4.25" fill="#CE1126" />
        </>
      );

    case "IL":
      return (
        <>
          <rect width="24" height="17" fill="#FFFFFF" />
          <rect y="2" width="24" height="2.2" fill="#0038B8" />
          <rect y="12.8" width="24" height="2.2" fill="#0038B8" />
          <polygon
            points="12,5.6 14.6,10.2 9.4,10.2"
            fill="none"
            stroke="#0038B8"
            strokeWidth="0.75"
          />
          <polygon
            points="12,11.4 14.6,6.8 9.4,6.8"
            fill="none"
            stroke="#0038B8"
            strokeWidth="0.75"
          />
        </>
      );

    case "BD":
      return (
        <>
          <rect width="24" height="17" fill="#006A4E" />
          <circle cx="10.8" cy="8.5" r="4.3" fill="#F42A41" />
        </>
      );

    case "PK":
      return (
        <>
          <rect width="6.2" height="17" fill="#FFFFFF" />
          <rect x="6.2" width="17.8" height="17" fill="#01411C" />
          <circle cx="15" cy="8.5" r="4.1" fill="#FFFFFF" />
          <circle cx="16.3" cy="7.5" r="3.5" fill="#01411C" />
          <polygon points={starPoints(17.7, 6.2, 1.35, 0.55)} fill="#FFFFFF" />
        </>
      );

    case "AT":
      return (
        <>
          <rect width="24" height="5.67" fill="#ED2939" />
          <rect y="5.67" width="24" height="5.67" fill="#FFFFFF" />
          <rect y="11.33" width="24" height="5.67" fill="#ED2939" />
        </>
      );

    case "BE":
      return (
        <>
          <rect width="8" height="17" fill="#151515" />
          <rect x="8" width="8" height="17" fill="#FAE042" />
          <rect x="16" width="8" height="17" fill="#ED2939" />
        </>
      );

    case "CZ":
      return (
        <>
          <rect width="24" height="8.5" fill="#FFFFFF" />
          <rect y="8.5" width="24" height="8.5" fill="#D7141A" />
          <polygon points="0,0 11.5,8.5 0,17" fill="#11457E" />
        </>
      );

    case "DK":
      return (
        <>
          <rect width="24" height="17" fill="#C8102E" />
          <rect x="7" width="2.8" height="17" fill="#FFFFFF" />
          <rect y="7.1" width="24" height="2.8" fill="#FFFFFF" />
        </>
      );

    case "PT":
      return (
        <>
          <rect width="9.5" height="17" fill="#006600" />
          <rect x="9.5" width="14.5" height="17" fill="#FF0000" />
          <circle cx="9.5" cy="8.5" r="3.1" fill="#FFCC00" />
          <rect x="8.2" y="7.1" width="2.6" height="2.9" rx="0.5" fill="#FF0000" />
          <rect x="8.8" y="7.7" width="1.4" height="1.7" rx="0.3" fill="#FFFFFF" />
        </>
      );

    case "RO":
      return (
        <>
          <rect width="8" height="17" fill="#002B7F" />
          <rect x="8" width="8" height="17" fill="#FCD116" />
          <rect x="16" width="8" height="17" fill="#CE1126" />
        </>
      );

    case "HU":
      return (
        <>
          <rect width="24" height="5.67" fill="#CE2939" />
          <rect y="5.67" width="24" height="5.67" fill="#FFFFFF" />
          <rect y="11.33" width="24" height="5.67" fill="#477050" />
        </>
      );

    case "GR":
      return (
        <>
          <rect width="24" height="17" fill="#FFFFFF" />
          {[0, 2, 4, 6, 8].map((i) => (
            <rect key={i} y={(i * 17) / 9} width="24" height={17 / 9} fill="#0D5EAF" />
          ))}
          <rect width="9.5" height={(5 * 17) / 9} fill="#0D5EAF" />
          <rect x="3.85" width="1.8" height={(5 * 17) / 9} fill="#FFFFFF" />
          <rect y={(2 * 17) / 9} width="9.5" height={17 / 9} fill="#FFFFFF" />
        </>
      );

    case "SA":
      return (
        <>
          <rect width="24" height="17" fill="#006C35" />
          <g stroke="#FFFFFF" strokeLinecap="round">
            <path d="M5.5,6.2 H18.5 M7.2,8.4 H16.8" strokeWidth="1.25" />
            <path d="M6.2,11.8 H17.8" strokeWidth="1.05" />
          </g>
        </>
      );

    case "KZ":
      return (
        <>
          <rect width="24" height="17" fill="#00AFCA" />
          <rect x="1.8" y="1.5" width="1.4" height="14" fill="#FEC50C" opacity="0.9" />
          <circle cx="13" cy="7.6" r="2.6" fill="#FEC50C" />
          <path d="M9.4,11.5 Q13,13.6 16.6,11.5" fill="none" stroke="#FEC50C" strokeWidth="1.2" strokeLinecap="round" />
        </>
      );

    case "BG":
      return (
        <>
          <rect width="24" height="5.67" fill="#FFFFFF" />
          <rect y="5.67" width="24" height="5.67" fill="#00966E" />
          <rect y="11.33" width="24" height="5.67" fill="#D62612" />
        </>
      );

    case "LU":
      return (
        <>
          <rect width="24" height="5.67" fill="#ED2939" />
          <rect y="5.67" width="24" height="5.67" fill="#FFFFFF" />
          <rect y="11.33" width="24" height="5.67" fill="#00A1DE" />
        </>
      );

    case "IS":
      return (
        <>
          <rect width="24" height="17" fill="#02529C" />
          <rect x="6.5" width="4.4" height="17" fill="#FFFFFF" />
          <rect y="6.3" width="24" height="4.4" fill="#FFFFFF" />
          <rect x="7.6" width="2.2" height="17" fill="#DC1E35" />
          <rect y="7.4" width="24" height="2.2" fill="#DC1E35" />
        </>
      );

    case "NG":
      return (
        <>
          <rect width="8" height="17" fill="#008751" />
          <rect x="8" width="8" height="17" fill="#FFFFFF" />
          <rect x="16" width="8" height="17" fill="#008751" />
        </>
      );

    case "EG":
      return (
        <>
          <rect width="24" height="5.67" fill="#CE1126" />
          <rect y="5.67" width="24" height="5.67" fill="#FFFFFF" />
          <rect y="11.33" width="24" height="5.67" fill="#151515" />
          <polygon points="12,6.4 13.4,10.2 12,9.5 10.6,10.2" fill="#C09300" />
        </>
      );

    case "KP":
      return (
        <>
          <rect width="24" height="17" fill="#024FA2" />
          <rect y="2.8" width="24" height="11.4" fill="#FFFFFF" />
          <rect y="3.5" width="24" height="10" fill="#ED1C27" />
          <circle cx="8.2" cy="8.5" r="3.3" fill="#FFFFFF" />
          <polygon points={starPoints(8.2, 8.65, 2.65, 1.02)} fill="#ED1C27" />
        </>
      );

    default:
      return null;
  }
}

function normalizeFlagCode(code?: string | null): string | null {
  if (!code) return null;
  const clean = code.trim().toUpperCase();
  if (!clean) return null;
  if (clean === "UK") return "GB";
  if (/^[A-Z]{2}$/.test(clean)) return clean;
  return null;
}

export const FlagIcon: React.FC<FlagIconProps> = ({ code, size = "md", className, title }) => {
  const normalized = normalizeFlagCode(code);
  const sizeClass = SIZE_CLASSES[size];

  if (normalized) {
    const artwork = renderFlagArtwork(normalized);
    if (artwork) {
      return (
        <span
          title={title || normalized}
          aria-hidden="true"
          className={cn(
            "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[3px] ring-1 ring-black/10 dark:ring-white/15 select-none",
            sizeClass,
            className
          )}
        >
          <svg
            viewBox="0 0 24 17"
            className="h-full w-full block"
            preserveAspectRatio="none"
            role="presentation"
          >
            {artwork}
          </svg>
        </span>
      );
    }

    // Fallback minimal rounded-rect monochrome ISO code pill for any other valid 2-letter code
    return (
      <span
        title={title || normalized}
        aria-hidden="true"
        className={cn(
          "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[3px] bg-[var(--mf-pill-subtle)] text-[var(--mf-ink-secondary)] ring-1 ring-black/10 dark:ring-white/15 font-mono text-[8.5px] font-bold leading-none tracking-tight select-none",
          sizeClass,
          className
        )}
      >
        {normalized}
      </span>
    );
  }

  // Neutral minimal globe pill when node has no country/region code
  return (
    <span
      title={title}
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[3px] bg-[var(--mf-pill-subtle)] text-[var(--mf-ink-muted)] ring-1 ring-black/10 dark:ring-white/15 select-none",
        sizeClass,
        className
      )}
    >
      <svg viewBox="0 0 20 14" className="h-3 w-3 block" fill="none" stroke="currentColor" strokeWidth="1.5">
        <circle cx="10" cy="7" r="5" />
        <ellipse cx="10" cy="7" rx="2.3" ry="5" />
        <line x1="5" y1="7" x2="15" y2="7" />
      </svg>
    </span>
  );
};

// Priority-ordered fallback keyword/code matching rules.
// HK / MO / TW must appear before CN so "中国香港" / "中国台湾" / "中国澳门" map accurately.
const REGION_FALLBACK_PATTERNS: Array<[string, RegExp]> = [
  ["HK", /(?:香港|港岛|港島|九龙|九龍|新界|Hong\s*Kong|HKG|HKT|(?:^|[^A-Za-z])HK(?:[^A-Za-z]|$))/i],
  ["MO", /(?:澳门|澳門|Macau|Macao|(?:^|[^A-Za-z])MO(?:[^A-Za-z]|$))/i],
  ["TW", /(?:台湾|臺灣|台北|臺北|新北|桃园|桃園|台中|台南|高雄|彰化|新竹|Taiwan|Taipei|(?:^|[^A-Za-z])TW(?:[^A-Za-z]|$))/i],
  ["SG", /(?:新加坡|狮城|獅城|Singapore|SGP|(?:^|[^A-Za-z])SG(?:[^A-Za-z]|$))/i],
  ["JP", /(?:日本|东京|東京|大阪|名古屋|横滨|橫濱|福冈|福岡|札幌|九州|冲绳|沖繩|Japan|Tokyo|Osaka|(?:^|[^A-Za-z])JP(?:[^A-Za-z]|$))/i],
  ["US", /(?:美国|美國|洛杉矶|洛杉磯|圣何塞|聖荷西|硅谷|矽谷|西雅图|西雅圖|纽约|紐約|达拉斯|達拉斯|芝加哥|迈阿密|凤凰城|拉斯维加斯|United\s*States|America|Los\s*Angeles|San\s*Jose|Seattle|New\s*York|USA|(?:^|[^A-Za-z])US(?:[^A-Za-z]|$))/i],
  ["MY", /(?:马来西亚|馬來西亞|大马|吉隆坡|Malaysia|Kuala\s*Lumpur|(?:^|[^A-Za-z])MY(?:[^A-Za-z]|$))/i],
  ["KH", /(?:柬埔寨|金边|Cambodia|Phnom\s*Penh|(?:^|[^A-Za-z])KH(?:[^A-Za-z]|$))/i],
  ["TH", /(?:泰国|泰國|曼谷|清迈|清邁|普吉|Thailand|Bangkok|(?:^|[^A-Za-z])TH(?:[^A-Za-z]|$))/i],
  ["MM", /(?:缅甸|緬甸|仰光|Myanmar|Burma|(?:^|[^A-Za-z])MM(?:[^A-Za-z]|$))/i],
  ["LA", /(?:老挝|老撾|万象|Laos|Vientiane|(?:^|[^A-Za-z])LA(?:[^A-Za-z]|$))/i],
  ["GB", /(?:英国|英國|英格兰|伦敦|倫敦|曼彻斯特|United\s*Kingdom|Britain|England|London|(?:^|[^A-Za-z])(?:UK|GB|GBR)(?:[^A-Za-z]|$))/i],
  ["DE", /(?:德国|德國|法兰克福|法蘭克福|柏林|慕尼黑|Germany|Frankfurt|Berlin|Munich|(?:^|[^A-Za-z])DE(?:[^A-Za-z]|$))/i],
  ["KR", /(?:韩国|韓國|首尔|首爾|釜山|仁川|Korea|Seoul|Busan|(?:^|[^A-Za-z])KR(?:[^A-Za-z]|$))/i],
  ["FR", /(?:法国|法國|巴黎|马赛|里昂|France|Paris|(?:^|[^A-Za-z])FR(?:[^A-Za-z]|$))/i],
  ["CA", /(?:加拿大|多伦多|温哥华|蒙特利尔|Canada|Toronto|Vancouver|(?:^|[^A-Za-z])CA(?:[^A-Za-z]|$))/i],
  ["AU", /(?:澳大利亚|澳大利亞|澳洲|悉尼|雪梨|墨尔本|Australia|Sydney|Melbourne|(?:^|[^A-Za-z])AU(?:[^A-Za-z]|$))/i],
  ["NL", /(?:荷兰|荷蘭|阿姆斯特丹|Netherlands|Holland|Amsterdam|(?:^|[^A-Za-z])NL(?:[^A-Za-z]|$))/i],
  ["IN", /(?:印度(?!尼西亚)|孟买|新德里|班加罗尔|India|Mumbai|Delhi|(?:^|[^A-Za-z])IN(?:[^A-Za-z]|$))/i],
  ["TR", /(?:土耳其|伊斯坦布尔|Turkey|Istanbul|(?:^|[^A-Za-z])TR(?:[^A-Za-z]|$))/i],
  ["VN", /(?:越南|河内|胡志明|Vietnam|Hanoi|(?:^|[^A-Za-z])VN(?:[^A-Za-z]|$))/i],
  ["PH", /(?:菲律宾|菲律賓|马尼拉|Philippines|Manila|(?:^|[^A-Za-z])PH(?:[^A-Za-z]|$))/i],
  ["ID", /(?:印尼|印度尼西亚|雅加达|Indonesia|Jakarta|(?:^|[^A-Za-z])ID(?:[^A-Za-z]|$))/i],
  ["RU", /(?:俄罗斯|俄羅斯|莫斯科|圣彼得堡|伯力|Russia|Moscow|(?:^|[^A-Za-z])RU(?:[^A-Za-z]|$))/i],
  ["BR", /(?:巴西|圣保罗|Brazil|Sao\s*Paulo|(?:^|[^A-Za-z])BR(?:[^A-Za-z]|$))/i],
  ["AR", /(?:阿根廷|布宜诺斯艾利斯|Argentina|(?:^|[^A-Za-z])AR(?:[^A-Za-z]|$))/i],
  ["CH", /(?:瑞士|苏黎世|日内瓦|Switzerland|Zurich|(?:^|[^A-Za-z])CH(?:[^A-Za-z]|$))/i],
  ["SE", /(?:瑞典|斯德哥尔摩|Sweden|Stockholm|(?:^|[^A-Za-z])SE(?:[^A-Za-z]|$))/i],
  ["NO", /(?:挪威|奥斯陆|Norway|Oslo|(?:^|[^A-Za-z])NO(?:[^A-Za-z]|$))/i],
  ["FI", /(?:芬兰|芬蘭|赫尔辛基|Finland|Helsinki|(?:^|[^A-Za-z])FI(?:[^A-Za-z]|$))/i],
  ["IT", /(?:意大利|義大利|米兰|罗马|Italy|Milan|Rome|(?:^|[^A-Za-z])IT(?:[^A-Za-z]|$))/i],
  ["ES", /(?:西班牙|马德里|巴塞罗那|Spain|Madrid|(?:^|[^A-Za-z])ES(?:[^A-Za-z]|$))/i],
  ["PL", /(?:波兰|波蘭|华沙|Poland|Warsaw|(?:^|[^A-Za-z])PL(?:[^A-Za-z]|$))/i],
  ["UA", /(?:乌克兰|烏克蘭|基辅|Ukraine|Kyiv|(?:^|[^A-Za-z])UA(?:[^A-Za-z]|$))/i],
  ["AE", /(?:阿联酋|阿聯酋|迪拜|阿布扎比|UAE|Dubai|(?:^|[^A-Za-z])AE(?:[^A-Za-z]|$))/i],
  ["ZA", /(?:南非|约翰内斯堡|South\s*Africa|(?:^|[^A-Za-z])ZA(?:[^A-Za-z]|$))/i],
  ["CN", /(?:中国|中國|北京|上海|广州|深圳|杭州|江苏|China|(?:^|[^A-Za-z])CN(?:[^A-Za-z]|$))/i],
  ["NZ", /(?:新西兰|紐西蘭|奥克兰|New\s*Zealand|Auckland|(?:^|[^A-Za-z])NZ(?:[^A-Za-z]|$))/i],
  ["IE", /(?:爱尔兰|愛爾蘭|都柏林|Ireland|Dublin|(?:^|[^A-Za-z])IE(?:[^A-Za-z]|$))/i],
  ["MX", /(?:墨西哥|Mexico|(?:^|[^A-Za-z])MX(?:[^A-Za-z]|$))/i],
  ["CL", /(?:智利|圣地亚哥|Chile|(?:^|[^A-Za-z])CL(?:[^A-Za-z]|$))/i],
  ["CO", /(?:哥伦比亚|哥倫比亞|波哥大|Colombia|(?:^|[^A-Za-z])CO(?:[^A-Za-z]|$))/i],
  ["IL", /(?:以色列|特拉维夫|Israel|(?:^|[^A-Za-z])IL(?:[^A-Za-z]|$))/i],
  ["BD", /(?:孟加拉|Bangladesh|(?:^|[^A-Za-z])BD(?:[^A-Za-z]|$))/i],
  ["PK", /(?:巴基斯坦|Pakistan|(?:^|[^A-Za-z])PK(?:[^A-Za-z]|$))/i],
  ["AT", /(?:奥地利|奧地利|维也纳|Austria|Vienna|(?:^|[^A-Za-z])AT(?:[^A-Za-z]|$))/i],
  ["BE", /(?:比利时|比利時|布鲁塞尔|Belgium|Brussels|(?:^|[^A-Za-z])BE(?:[^A-Za-z]|$))/i],
  ["CZ", /(?:捷克|布拉格|Czech|Prague|(?:^|[^A-Za-z])CZ(?:[^A-Za-z]|$))/i],
  ["DK", /(?:丹麦|丹麥|哥本哈根|Denmark|Copenhagen|(?:^|[^A-Za-z])DK(?:[^A-Za-z]|$))/i],
  ["PT", /(?:葡萄牙|里斯本|Portugal|Lisbon|(?:^|[^A-Za-z])PT(?:[^A-Za-z]|$))/i],
  ["RO", /(?:罗马尼亚|羅馬尼亞|Romania|(?:^|[^A-Za-z])RO(?:[^A-Za-z]|$))/i],
  ["HU", /(?:匈牙利|布达佩斯|Hungary|Budapest|(?:^|[^A-Za-z])HU(?:[^A-Za-z]|$))/i],
  ["GR", /(?:希腊|希臘|雅典|Greece|Athens|(?:^|[^A-Za-z])GR(?:[^A-Za-z]|$))/i],
  ["SA", /(?:沙特|利雅得|Saudi|(?:^|[^A-Za-z])SA(?:[^A-Za-z]|$))/i],
  ["KZ", /(?:哈萨克斯坦|哈薩克斯坦|Kazakhstan|(?:^|[^A-Za-z])KZ(?:[^A-Za-z]|$))/i],
  ["BG", /(?:保加利亚|保加利亞|Bulgaria|(?:^|[^A-Za-z])BG(?:[^A-Za-z]|$))/i],
  ["LU", /(?:卢森堡|盧森堡|Luxembourg|(?:^|[^A-Za-z])LU(?:[^A-Za-z]|$))/i],
  ["IS", /(?:冰岛|冰島|雷克雅未克|Iceland|(?:^|[^A-Za-z])IS(?:[^A-Za-z]|$))/i],
  ["NG", /(?:尼日利亚|尼日利亞|拉各斯|Nigeria|(?:^|[^A-Za-z])NG(?:[^A-Za-z]|$))/i],
  ["EG", /(?:埃及|开罗|Egypt|Cairo|(?:^|[^A-Za-z])EG(?:[^A-Za-z]|$))/i],
  ["KP", /(?:朝鲜|朝鮮|北韩|North\s*Korea|(?:^|[^A-Za-z])KP(?:[^A-Za-z]|$))/i]
];

const REGIONAL_INDICATOR_PAIR_RE = /([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/gu;
const STRAY_REGIONAL_ESCAPE_RE = /\\?U0001F1[A-Fa-f0-9]{2}/g;
const LEADING_BRACKET_TAG_RE = /^\s*(?:\[([^\]]{1,24})\]|【([^】]{1,24})】)\s*/;

export function detectFlagCodeFromEmoji(text: string): string | null {
  REGIONAL_INDICATOR_PAIR_RE.lastIndex = 0;
  const m = REGIONAL_INDICATOR_PAIR_RE.exec(text);
  if (!m) return null;
  const cp1 = m[1].codePointAt(0);
  const cp2 = m[2].codePointAt(0);
  if (cp1 === undefined || cp2 === undefined) return null;
  const c1 = String.fromCharCode(cp1 - 0x1f1e6 + 65);
  const c2 = String.fromCharCode(cp2 - 0x1f1e6 + 65);
  return normalizeFlagCode(c1 + c2);
}

export function stripFlagEmoji(text: string): string {
  return text
    .replace(REGIONAL_INDICATOR_PAIR_RE, "")
    .replace(STRAY_REGIONAL_ESCAPE_RE, "")
    .replace(/\uFE0F/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function extractNodeDisplayMeta(rawName: string): NodeDisplayMeta {
  const decodedFullName = decodeLegacyUnicodeEscapes(String(rawName || "")).trim();

  // Step 2: Detect ISO flag code (priority: regional indicator emoji pair -> fallback keyword/code)
  let flagCode = detectFlagCodeFromEmoji(decodedFullName);
  if (!flagCode) {
    for (const [iso, re] of REGION_FALLBACK_PATTERNS) {
      if (re.test(decodedFullName)) {
        flagCode = iso;
        break;
      }
    }
  }

  // Step 3: Build clean visual displayName
  let working = decodedFullName;
  let prefixTag: string | null = null;

  const tagMatch = LEADING_BRACKET_TAG_RE.exec(working);
  if (tagMatch) {
    const tag = (tagMatch[1] || tagMatch[2] || "").trim();
    const afterTag = working.slice(tagMatch[0].length);
    const cleanedAfterTag = stripFlagEmoji(afterTag).replace(/^[-|·:]+\s*/, "").trim();
    // Separate leading [PROVIDER_TAG] when meaningful descriptive text remains after stripping
    if (tag && cleanedAfterTag && /[A-Za-z\u4e00-\u9fff]/.test(cleanedAfterTag)) {
      prefixTag = tag;
      working = afterTag;
    }
  }

  const displayName =
    stripFlagEmoji(working)
      .replace(/^[-|·:]+\s*/, "")
      .trim() || decodedFullName;

  return {
    decodedFullName,
    displayName,
    flagCode,
    prefixTag
  };
}
