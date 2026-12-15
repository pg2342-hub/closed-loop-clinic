import "./globals.css";
import type { Metadata } from "next";

const SITE = "https://pranavgudise.dev/";
const REPO = "https://github.com/pg2342-hub/closed-loop-clinic";

export const metadata: Metadata = {
  title: "Closed-loop clinic",
  description:
    "A working clinic care loop: booking, visit link, signed note, medication list, e-prescription confirmed by pharmacy receipt, and follow-up, all on one event-sourced record.",
  icons: { icon: { url: `${SITE}favicon.svg`, type: "image/svg+xml" } },
  themeColor: "#ffffff",
};

// The portfolio header and footer (same markup as build-standards demo_chrome.py), rendered by
// React so the static export hydrates cleanly.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="stylesheet" href="https://pranavgudise.dev/kit/demo.css" />
      </head>
      <body>
        <header className="demo-top">
          <a className="demo-brand" href={SITE}>
            <svg className="demo-mark" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="9.25" />
              <g className="n">
                <path className="f" d="M15.5 8.5 L 13.4 13.4 L 8.5 15.5 L 10.6 10.6 Z" />
              </g>
              <circle className="p" cx="12" cy="12" r=".7" />
            </svg>
            <span>Pranav Gudise</span>
          </a>
          <a className="pill" href={REPO}>Code on GitHub</a>
        </header>
        {children}
        <footer className="demo-foot">
          <span>
            A working build by <a href={SITE}>Pranav Gudise</a>. Synthetic or public data only.
          </span>
          <a href={REPO}>github.com/pg2342-hub/closed-loop-clinic</a>
        </footer>
      </body>
    </html>
  );
}
