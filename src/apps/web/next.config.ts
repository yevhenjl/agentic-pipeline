import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // @alerts/contracts is shared TypeScript source with no build step (R2).
  transpilePackages: ['@alerts/contracts'],
}

export default nextConfig
