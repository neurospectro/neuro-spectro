// @lovable.dev/vite-tanstack-config provides TanStack Start, Vite, React,
// Tailwind, Nitro and the Cloudflare Workers build target.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

export default defineConfig({
  // Worker Previews are isolated from production settings. Keep this explicit
  // so Wrangler can create branch previews without inheriting production data.
  nitro: {
    cloudflare: {
      wrangler: {
        previews: {},
      },
    },
  },
});
