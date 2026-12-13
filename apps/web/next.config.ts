import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@airlock/shared"],
  // a production build can sit next to the dev server's .next (NEXT_DIST_DIR=.next-prod)
  distDir: process.env.NEXT_DIST_DIR || ".next",
  reactStrictMode: true,
  devIndicators: false,
  // the transfer screens used to live under flight-themed paths; old links (Telegram, bookmarks) still open
  async redirects() {
    if (process.env.NEXT_PUBLIC_SHOWCASE === "1") {
      return ["/app/:path*", "/arrivals/:path*"].map(source => ({ source, destination: "/", permanent: false }));
    }
    return [
      { source: "/app/flights", destination: "/app/transfers", permanent: false },
      { source: "/app/flight/:id", destination: "/app/transfer/:id", permanent: false },
    ];
  },
  async headers() {
    // allow embedding inside Telegram (Mini App) and Phantom's in-app browser
    return [{ source: "/(.*)", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org" }] }];
  },
};
export default config;
