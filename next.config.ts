import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Allow isolated parallel builds/dev servers: NEXT_DIST_DIR=.next-foo next build
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Netlify Functions stop every request after 60 s (see hostLimitedSeconds).
  // Netlify sets NETLIFY=true during its builds; elsewhere the value can be
  // given at build time.
  env: {
    APP_MAX_DURATION_SECONDS: process.env.APP_MAX_DURATION_SECONDS ?? (process.env.NETLIFY === "true" ? "60" : ""),
  },
  // `next start` only serves this computer (the scripts bind 127.0.0.1), where
  // gzip saves nothing and holds back the progress lines of a streamed answer.
  // It also failed with "insufficient memory" while a local model was loaded.
  // Netlify compresses at its edge.
  compress: false,
  cacheComponents: true,
  partialPrefetching: true,
  // Server-only parsing libraries: keep them out of the bundler.
  serverExternalPackages: ["unpdf", "mammoth", "linkedom"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
