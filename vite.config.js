import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
const apiProxy = {
    // Локальный общий серверный контур: dev и production-preview проксируют /api к backend.
    // При реальном хостинге статику и /api объединяет reverse proxy (см. архитектуру и SWITCHOVER).
    "/api": {
        target: process.env.VITE_API_PROXY_TARGET ?? "http://127.0.0.1:3001",
        changeOrigin: false,
    },
};
export default defineConfig({
    plugins: [react()],
    server: { proxy: apiProxy },
    preview: { proxy: apiProxy },
    test: {
        // Браузерные сценарии запускаются отдельными node-скриптами против собранного приложения.
        include: ["src/**/*.test.{ts,tsx}"],
        environment: "jsdom",
        globals: true,
        setupFiles: "./src/test/setup.ts",
    },
});
