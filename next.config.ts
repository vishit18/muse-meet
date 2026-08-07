import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  output: 'standalone',

  // `typescript.ignoreBuildErrors` was true. That ships type errors straight
  // to production — the build stops being a safety net and becomes a
  // formality. Removed deliberately; if a build breaks, that is the tool
  // working. Do not add it back to unblock a deploy.

  // `reactStrictMode` was false. Strict mode double-invokes effects in dev,
  // which is precisely how you catch media cleanup bugs: a track that is
  // attached twice but detached once leaks, and a peer that is not properly
  // torn down leaves a ghost participant. We want those surfaced locally,
  // not discovered in a customer's call.
  reactStrictMode: true,

  eslint: {
    // Lint in CI, not in the build — but never silently ignore type errors.
    ignoreDuringBuilds: true,
  },
}

export default nextConfig
