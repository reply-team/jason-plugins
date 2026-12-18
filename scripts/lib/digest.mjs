// The content digest of a plugin package, as docs/plugins.md §2 of reply-team/jason-ai defines it:
// every file whose relative path has no segment starting with ".", sorted ordinally by its forward-slashed
// relative path, each contributing its path, a zero byte, its decimal byte length, a zero byte, then its bytes.
import { createHash } from "node:crypto";

export const MAX_FILES = 1024;
export const MAX_BYTES = 16 * 1024 * 1024;

export function isHidden(path) {
  return path.split("/").some((segment) => segment.startsWith("."));
}

// files: Map<relative path, Buffer>
export function packageDigest(files) {
  const paths = [...files.keys()].filter((p) => !isHidden(p));
  // Ordinal order: by UTF-16 code unit, which is what a plain comparison of JavaScript strings does.
  paths.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const hash = createHash("sha256");
  const zero = Buffer.from([0]);
  let total = 0;
  for (const path of paths) {
    const bytes = files.get(path);
    total += bytes.length;
    hash.update(Buffer.from(path, "utf8"));
    hash.update(zero);
    hash.update(Buffer.from(String(bytes.length), "ascii"));
    hash.update(zero);
    hash.update(bytes);
  }
  if (paths.length > MAX_FILES || total > MAX_BYTES) {
    const error = new Error(`package_too_large: ${paths.length} files, ${total} bytes`);
    error.code = "package_too_large";
    throw error;
  }
  return "sha256:" + hash.digest("hex");
}
