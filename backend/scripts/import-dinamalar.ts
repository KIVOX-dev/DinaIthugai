/**
 * Fetches the licensed Dinamalar sections into the external news verification queue. Nothing is published.
 *   npm run import:dinamalar
 *   npm run import:dinamalar -- --limit=20   stories per section
 */
import mongoose from "mongoose";
import { importDinamalar } from "../src/import/dinamalar";

(async () => {
  const args = process.argv.slice(2);
  const limit = Number(args.find((a) => a.startsWith("--limit="))?.split("=")[1] ?? 1);
  const r = await importDinamalar({ limit });
  console.log(r);
  await mongoose.disconnect();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
