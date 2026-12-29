/**
 * `npm run desktop:build [-- --channel nightly] [opciones de package-desktop]`: editor, build y paquete del canal.
 * npm solo pasa los argumentos al último comando de una cadena; este script los reparte.
 */
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { channelFromArgs, withoutChannel } from "../desktop/channel.ts";

const root = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const channel = channelFromArgs(args);
const tsx = resolve(root, "node_modules/.bin/tsx");
const run = (command: string, list: string[]) => execFileSync(command, list, { cwd: root, stdio: "inherit" });
run(resolve(root, "node_modules/.bin/vite"), ["build"]);
run(tsx, ["scripts/build-desktop.ts", "--channel", channel]);
run(tsx, ["scripts/package-desktop.ts", "--channel", channel, ...withoutChannel(args)]);
