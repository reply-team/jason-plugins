import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { packageDigest } from "../scripts/lib/digest.mjs";
import { API_FAMILIES, catalogIdProblems, MAX_MANIFEST_BYTES, readManifest } from "../scripts/lib/manifest.mjs";
import { readDirectory } from "../scripts/lib/source.mjs";
import { parseYaml, YamlError } from "../scripts/lib/yaml.mjs";

const fixture = (name) => new URL(`./fixtures/${name}`, import.meta.url);
const NTFY = `manifest_version: 1\nid: ntfy\nversion: 1.0.3\nkind: notification\ncontracts:\n  protocol: [1]\n  operations: [1]\n`;

test("the digest of a real package is the one its release publishes", () => {
  // plugins/ntfy.digests in reply-team/jason-ai: 1.0.3 sha256:d50982cc…
  const files = readDirectory(fileURLToPath(fixture("ntfy")));
  assert.equal(packageDigest(files), "sha256:d50982cc87d84c724eab1ae6bc216daed0d11055b0bd5e4592a88e8870f5d87f");
});

test("the digest skips hidden paths, sorts by path and counts every byte", () => {
  const a = new Map([["main.js", Buffer.from("x")], ["plugin.yaml", Buffer.from("y")]]);
  const reordered = new Map([["plugin.yaml", Buffer.from("y")], ["main.js", Buffer.from("x")]]);
  const hidden = new Map([...a, [".git/HEAD", Buffer.from("ref")], ["modules/.cache", Buffer.from("z")]]);
  assert.equal(packageDigest(a), packageDigest(reordered));
  assert.equal(packageDigest(a), packageDigest(hidden));
  assert.notEqual(packageDigest(a), packageDigest(new Map([...a, ["README.md", Buffer.from("")]])));
  assert.notEqual(packageDigest(a), packageDigest(new Map([["main.js", Buffer.from("x\r")], ["plugin.yaml", Buffer.from("y")]])));
});

test("YAML: the shapes manifests use", () => {
  const y = parseYaml(`# comment
name: Jason's plugin # trailing
description: >-
  Two lines
  folded: into one.
list: [a, "b, c", 3]
hosts: ["localhost:5555", ntfy.sh]
flow: { required: [x], $ref: "#/$defs/term" }
nested:
  executables:
    - name: reply
      min_version: 0.25.0
      version_command: ["--version"]
    - name: sf
  empty:
subscriptions:
- one
- two
`);
  assert.equal(y.name, "Jason's plugin");
  assert.equal(y.description, "Two lines folded: into one.");
  assert.deepEqual(y.list, ["a", "b, c", 3]);
  assert.deepEqual(y.hosts, ["localhost:5555", "ntfy.sh"]);
  assert.deepEqual(y.flow, { required: ["x"], $ref: "#/$defs/term" });
  assert.deepEqual(y.nested.executables, [{ name: "reply", min_version: "0.25.0", version_command: ["--version"] }, { name: "sf" }]);
  assert.equal(y.nested.empty, null);
  assert.deepEqual(y.subscriptions, ["one", "two"]);
});

test("YAML: what it does not read is refused, not guessed", () => {
  assert.throws(() => parseYaml("a: &x 1\nb: *x\n"), YamlError);
  assert.throws(() => parseYaml("a: 1\na: 2\n"), YamlError);
  assert.throws(() => parseYaml("a: [1, 2\n"), YamlError);
});

test("the largest real manifest reads whole", () => {
  const { manifest, problems } = readManifest(readFileSync(fixture("reply.plugin.yaml"), "utf8"));
  assert.deepEqual(problems, []);
  assert.equal(manifest.kind, "provider");
  assert.equal(manifest.operations.length, 30);
  assert.ok(manifest.operations.includes("message.send"));
  assert.deepEqual(manifest.capabilities.exec, [{ name: "reply", minVersion: "0.25.0" }]);
  assert.deepEqual(manifest.capabilities.http, []);
});

test("manifest rules report every problem with its code", () => {
  const codes = (text) => readManifest(text).problems.map((p) => `${p.path}:${p.code}`);
  assert.deepEqual(codes(NTFY), []);
  assert.deepEqual(codes(NTFY.replace("id: ntfy", "id: Bad.Id")), ["id:field_invalid"]);
  assert.deepEqual(codes(NTFY.replace("1.0.3", "1.0")), ["version:version_invalid"]);
  assert.deepEqual(codes(NTFY.replace("notification", "widget")), ["kind:kind_invalid"]);
  assert.deepEqual(codes(NTFY.replace("kind: notification", "kind: provider")), ["operations:field_required"]);
  assert.deepEqual(codes(NTFY.replace("kind: notification", "kind: subscriber")), ["subscriptions:field_required"]);
  assert.deepEqual(codes(NTFY + "operations: [message.send]\n"), ["operations:field_invalid"]);
  assert.deepEqual(codes(NTFY + "capabilities:\n  http:\n    hosts: [\"*.example.com\"]\n"), ["capabilities.http.hosts[0]:field_invalid"]);
  assert.deepEqual(codes(NTFY + "capabilities:\n  shell: true\n"), ["capabilities.shell:unknown_field"]);
  assert.deepEqual(codes(NTFY + "homepage: http://example.com\n"), ["homepage:field_invalid"]);
  assert.equal(codes("- not\n- a mapping\n")[0], "plugin.yaml:manifest_unreadable");
  assert.equal(codes(NTFY.replace("id: ntfy\n", "").replace("version: 1.0.3\n", "")).length, 2);
});

test("a community id carries its author's name and never an official one", () => {
  const codes = (id, type, owner) => catalogIdProblems(id, type, owner).map((p) => p.code);
  assert.deepEqual(codes("ntfy", "official", "reply-team"), []);
  assert.deepEqual(codes("ntfy", "community", "someone"), ["id_reserved", "id_not_namespaced"]);
  assert.deepEqual(codes("someone-ntfy", "community", "Someone"), []);
  assert.deepEqual(codes("other-ntfy", "community", "someone"), ["id_not_namespaced"]);
  assert.deepEqual(codes("someone-", "community", "someone"), ["id_not_namespaced"]);
  assert.deepEqual(codes("anything", "official", "reply-team"), ["id_not_official"]);
});

// The YAML reader rescans a growing flow value once per line, so a plugin.yaml is held to 64 KiB before it is read.
test("a plugin.yaml over 64 KiB is refused without being parsed", () => {
  const hostile = "a: [\n" + "x,\n".repeat(400 * 1024);
  const started = Date.now();
  const { manifest, problems } = readManifest(hostile);
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
  assert.equal(manifest, null);
  assert.deepEqual(problems.map((p) => `${p.path}:${p.code}`), ["plugin.yaml:manifest_too_large"]);
  assert.equal(MAX_MANIFEST_BYTES, 64 * 1024);
  assert.deepEqual(readManifest(NTFY + "#".repeat(MAX_MANIFEST_BYTES - NTFY.length - 1) + "\n").problems, []);
  assert.equal(readManifest(NTFY + "é".repeat(MAX_MANIFEST_BYTES / 2)).problems[0].code, "manifest_too_large", "bytes, not characters");
});

// Capabilities.api names Runtime API families, a closed list, so nothing else reaches a printed command.
test("capabilities.api holds only the Runtime API families, each once", () => {
  const codes = (api) => readManifest(NTFY + `capabilities:\n  api: ${api}\n`).problems.map((p) => `${p.path}:${p.code}`);
  assert.deepEqual(API_FAMILIES, ["read", "campaign", "contact", "workitem", "suppression", "report", "journal.append"]);
  assert.deepEqual(codes("[read, journal.append]"), []);
  assert.deepEqual(readManifest(NTFY + "capabilities:\n  api: [read, journal.append]\n").manifest.capabilities.api, ["read", "journal.append"]);
  assert.deepEqual(codes('["read; rm -rf ~"]'), ["capabilities.api[0]:api_family_unknown"]);
  assert.deepEqual(codes("[read, read]"), ["capabilities.api[1]:field_invalid"]);
  assert.deepEqual(codes("[]"), ["capabilities.api:field_invalid"]);
  assert.deepEqual(codes("read"), ["capabilities.api:field_invalid"]);
});
