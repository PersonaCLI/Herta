#!/usr/bin/env node
import { startProgramsFromPathOnly } from "@herta/tools";
import { main } from "./index.js";

// The working folder is the user's project here: no program of the CLI's own
// (`git`, `taskkill`) may be one that lies in it.
startProgramsFromPathOnly();
main(process.argv.slice(2))
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
