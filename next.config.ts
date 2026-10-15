import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The worker-only code (claude CLI, RenderCV) lives in the same src/ tree but is
  // never imported by the app, so it isn't bundled.
  poweredByHeader: false,
};

export default nextConfig;
