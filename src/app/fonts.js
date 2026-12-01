import {Fira_Code, Manrope} from "next/font/google";

// Self-hosted at build time, preloaded, with a metric-matched fallback so the swap doesn't reflow or flicker.
export const manrope = Manrope({
  subsets: ["latin", "latin-ext"],
  weight: "variable",
  display: "swap",
  variable: "--font-manrope",
});

export const firaCode = Fira_Code({
  subsets: ["latin"],
  weight: "variable",
  display: "swap",
  preload: false,
  variable: "--font-fira-code",
});
