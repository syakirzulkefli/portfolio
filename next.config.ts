import type { NextConfig } from "next";

const isCloudflarePages = !!process.env.CF_PAGES;

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Isolate validation builds from an active local dev server.
  distDir: process.env.NEXT_BUILD_DIR || ".next",
  images: {
    unoptimized: isCloudflarePages,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "img.icons8.com",
      },
    ],
  },
};

export default nextConfig;
