import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Geliştirmede /api istekleri backend'e proxy'lenir; böylece tarayıcı açısından aynı origin
// olur ve refresh cookie'si (SameSite=Strict) çalışır, CORS gerekmez.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  test: { css: { include: [/design-tokens\.css(?:\?|$)/] } },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "vendor-react", test: /node_modules[\\/](react|react-dom|react-router|scheduler)/ },
            { name: "vendor-query", test: /node_modules[\\/]@tanstack/ },
            { name: "vendor-xyflow", test: /node_modules[\\/]@xyflow/ },
            { name: "vendor-motion", test: /node_modules[\\/](gsap|lucide-react)/ },
          ],
        },
      },
    },
  },
  server: {
    host: true,
    port: 3000,
    proxy: {
      "/api": { target: process.env.FG_API_URL ?? "http://127.0.0.1:8000", changeOrigin: false },
    },
  },
});
