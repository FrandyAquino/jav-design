import { resolve } from "node:path";
import { buildWebMcp } from "../src/server/mcpWeb.ts";

if (process.argv[1] === import.meta.filename) await buildWebMcp(resolve(import.meta.dirname, ".."));
