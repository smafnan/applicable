import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Allow isolated parallel builds/dev servers: NEXT_DIST_DIR=.next-foo next build
  distDir: process.env.NEXT_DIST_DIR || ".next",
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
