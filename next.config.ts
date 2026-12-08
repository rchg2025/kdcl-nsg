import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  compress: true,
  productionBrowserSourceMaps: false,
  serverExternalPackages: ["googleapis", "nodemailer", "@google/genai"],
  experimental: {
    preloadEntriesOnStart: false,
    webpackMemoryOptimizations: true,
    optimizePackageImports: [
      "lucide-react",
      "recharts",
      "framer-motion"
    ],
    serverActions: {
      bodySizeLimit: "10mb"
    }
  }
};

export default nextConfig;
