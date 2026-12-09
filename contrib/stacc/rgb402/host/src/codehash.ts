import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sha256Hex } from "./canonical.js";

// sha256 of the module source that is actually running. Inside the CVM the
// same bytes are covered by the image measurement; folding the hash into
// covenantHash makes a code change visible in the covenant's own identity.
export function codeHashOf(moduleUrl: string): string {
  return sha256Hex(readFileSync(fileURLToPath(moduleUrl)));
}

