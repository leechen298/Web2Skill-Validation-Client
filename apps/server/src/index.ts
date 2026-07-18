import { z } from "zod";
import { createApp } from "./app.js";

const port = z.coerce.number().int().min(1).max(65_535).catch(4390).parse(process.env.PORT);
const host = process.env.HOST ?? "127.0.0.1";

createApp().listen(port, host, () => {
  process.stdout.write(`Procurement workbench API listening on http://${host}:${port}\n`);
});
