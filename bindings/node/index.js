import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import load from "node-gyp-build";

const binding = load(fileURLToPath(new URL("../..", import.meta.url)));

function read(path) {
  return readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
}

function language(name, path = name) {
  const result = binding[name];
  result.nodeTypeInfo = JSON.parse(read(`${path}/src/node-types.json`));
  result.HIGHLIGHTS_QUERY = read(`${path}/queries/highlights.scm`);
  return result;
}

export const posix_sed = language("posix_sed", ".");
export const posix_sed_ere = language("posix_sed_ere");
