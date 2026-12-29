// Types of server.mjs (the demo site server), for the TypeScript configs that import it.
import type { Server } from "node:http";

/** Creates (but does not start) the demo site HTTP server. */
export function createDemoServer(options: { root: string; variant?: string }): Server;
