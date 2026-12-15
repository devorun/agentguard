// Small stroke icons drawn for this site (24 px grid, square caps to match the pixel logo). Decorative: aria-hidden.
import type { ReactNode } from "react";

function Svg({ children, size = 24 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const IconIntent = () => (
  <Svg>
    <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
    <path d="M7.5 10.5l2.5 2-2.5 2M12.5 14.5h4" />
  </Svg>
);
export const IconSources = () => (
  <Svg>
    <ellipse cx="12" cy="6.5" rx="7" ry="2.5" />
    <path d="M5 6.5v5c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-5M5 11.5v5c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-5" />
  </Svg>
);
export const IconPolicy = () => (
  <Svg>
    <path d="M12 3.5l7 3v5c0 4.4-3 7.7-7 9-4-1.3-7-4.6-7-9v-5l7-3z" />
    <path d="M8.8 12.2l2.2 2.2 4.2-4.4" />
  </Svg>
);
export const IconReceipt = () => (
  <Svg>
    <path d="M6.5 3.5h11v17l-2.75-1.6-2.75 1.6-2.75-1.6-2.75 1.6v-17z" />
    <path d="M9.5 8.5h5M9.5 12h5M9.5 15.5h3" />
  </Svg>
);
export const IconNoRoute = () => (
  <Svg>
    <path d="M3.5 8.5h11l-3-3M20.5 15.5h-11l3 3" />
    <path d="M16.5 12.5l4 4M20.5 12.5l-4 4" stroke="var(--red)" />
  </Svg>
);
export const IconLiquidity = () => (
  <Svg>
    <path d="M12 3.5c3 4 5.5 7 5.5 10a5.5 5.5 0 01-11 0c0-3 2.5-6 5.5-10z" />
    <path d="M9 14.5h6" stroke="var(--amber)" />
  </Svg>
);
export const IconKey = () => (
  <Svg>
    <circle cx="8" cy="12" r="3.5" />
    <path d="M11.5 12h9M17.5 12v3M20.5 12v2.5" />
  </Svg>
);
export const IconPlay = () => (
  <Svg>
    <rect x="3.5" y="5.5" width="17" height="13" rx="3" />
    <path d="M10.5 9.5v5l4-2.5-4-2.5z" fill="currentColor" stroke="none" />
  </Svg>
);
export const IconArrow = () => (
  <Svg>
    <path d="M5 12h13M13 7l5 5-5 5" />
  </Svg>
);
export const IconGitHub = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M12 2.5a9.5 9.5 0 00-3 18.5c.5.1.7-.2.7-.5v-1.7c-2.7.6-3.2-1.2-3.2-1.2-.4-1.1-1.1-1.4-1.1-1.4-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.1-.2-4.4-1.1-4.4-4.7 0-1 .4-1.9 1-2.6-.1-.2-.4-1.2.1-2.5 0 0 .8-.3 2.6 1a9 9 0 014.8 0c1.8-1.3 2.6-1 2.6-1 .5 1.3.2 2.3.1 2.5.6.7 1 1.6 1 2.6 0 3.7-2.3 4.5-4.4 4.7.3.3.6.9.6 1.8v2.6c0 .3.2.6.7.5A9.5 9.5 0 0012 2.5z" />
  </svg>
);
