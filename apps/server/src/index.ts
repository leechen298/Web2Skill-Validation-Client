import { z } from "zod";
import { createApp } from "./app.js";

const portFlagIndex = process.argv.indexOf("--port");
const cliPort = portFlagIndex >= 0 ? process.argv[portFlagIndex + 1] : undefined;
const port = z.coerce.number().int().min(1).max(65_535).catch(4390).parse(cliPort ?? process.env.PORT);
const host = process.env.HOST ?? "127.0.0.1";

createApp().listen(port, host, () => {
  process.stdout.write(`Procurement workbench API listening on http://${host}:${port}\n`);
});
