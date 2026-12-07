import { router } from "./api/router";

Bun.serve({ port: Number(process.env.PORT ?? 3000), fetch: router });
