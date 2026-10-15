import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./paths";

// Import this module first in every entry point. Uses Node's built-in .env
// loader, so there's no dotenv dependency.
const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
