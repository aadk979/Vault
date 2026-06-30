/** @type {import('next').NextConfig} */
const nextConfig = {
  // Static export: produces self-hostable HTML/JS in ./out — no Node server.
  output: 'export',
  reactStrictMode: true,
  trailingSlash: true,
  images: { unoptimized: true },
};

module.exports = nextConfig;
