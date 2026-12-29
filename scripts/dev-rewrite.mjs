import { createServer } from "vite";

process.env.VITE_REWRITE_STUDENT_FORM = "1";
process.env.VITE_REWRITE_SHELL = "1";

const server = await createServer({
  server: {
    host: "127.0.0.1",
    port: 5181,
    strictPort: true,
  },
});

await server.listen();
server.printUrls();
