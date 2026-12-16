import type { Metadata, Viewport } from "next";
import { DEFAULT_LOOK, LOOK_SCRIPT } from "@/lib/look";
import "./fonts";
import "./globals.css";
import "./looks/looks.css";
import "./looks/orbit.css";
import "./looks/dispatch.css";
import "./looks/nightline.css";
import "./looks/readout.css";

export const metadata: Metadata = {
  title: { default: "Applicable", template: "%s · Applicable" },
  description: "Tailored, ATS-optimised CVs and cover letters for every job.",
};

export const viewport: Viewport = {
  themeColor: "#e9eef1",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The head script swaps in the saved look before the first paint, so the
    // attribute can differ from the server's default: React keeps the DOM's.
    <html lang="en" data-look={DEFAULT_LOOK} className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: LOOK_SCRIPT }} />
      </head>
      <body className="min-h-full">
        {children}
      </body>
    </html>
  );
}
