import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // localhost is allowed by default. LAN IPs are needed when the browser
  // opens the dev server as http://192.168.x.x:3000 instead of localhost.
  allowedDevOrigins: [
    "127.0.0.1",
    "192.168.*.*",
    "10.*.*.*",
    "172.*.*.*",
  ],
};

export default nextConfig;
