// The rules of plugin.yaml this catalog checks before it lists a package. They follow the manifest table in
// docs/plugins.md §3 of reply-team/jason-ai; the runtime checks more (binding dialect, limits, arguments).
import { parseYaml } from "./yaml.mjs";

export const KINDS = ["provider", "notification", "subscriber"];
export const OFFICIAL_IDS = ["reply", "ntfy", "slack", "telegram", "journal-forwarder", "discord", "pushover", "teams", "resend-email", "hubspot", "pipedrive", "hunter", "attio", "notion", "people-data-labs", "matrix", "salesforce", "apollo", "gmail"];
const ID = /^[a-z][a-z0-9-]{1,63}$/;
const VERSION = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;
const OPERATION = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const JOURNAL_KIND = /^[a-z][a-z0-9_]*$/;
const ENV = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?$/;
const PROGRAM = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;
// The Runtime API families host.call may reach (docs/plugins.md §3 and §9), a closed list.
export const API_FAMILIES = ["read", "campaign", "contact", "workitem", "suppression", "report", "journal.append"];
// The YAML reader rescans a growing flow value once per line, so a manifest is held to this size before it is read.
export const MAX_MANIFEST_BYTES = 64 * 1024;

const isList = (v) => Array.isArray(v);
const isMap = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export function readManifest(text) {
  const problems = [];
  const add = (path, code, message) => problems.push({ path, code, message });
  if (Buffer.byteLength(text, "utf8") > MAX_MANIFEST_BYTES) {
    return { manifest: null, problems: [{ path: "plugin.yaml", code: "manifest_too_large", message: `plugin.yaml is larger than ${MAX_MANIFEST_BYTES / 1024} KiB` }] };
  }
  let m;
  try { m = parseYaml(text); } catch (error) {
    return { manifest: null, problems: [{ path: "plugin.yaml", code: "manifest_unreadable", message: error.message }] };
  }
  if (!isMap(m)) return { manifest: null, problems: [{ path: "plugin.yaml", code: "manifest_unreadable", message: "the manifest is not a mapping" }] };

  if (m.manifest_version !== 1) add("manifest_version", m.manifest_version == null ? "field_required" : "manifest_version_unsupported", "must be 1");
  if (typeof m.id !== "string") add("id", "field_required", "an id is required");
  else if (!ID.test(m.id)) add("id", "field_invalid", "must match ^[a-z][a-z0-9-]{1,63}$");
  const version = m.version == null ? null : String(m.version);
  if (version === null) add("version", "field_required", "a version is required");
  else if (!VERSION.test(version)) add("version", "version_invalid", "must be major.minor.patch with an optional -prerelease");
  if (m.kind == null) add("kind", "field_required", "a kind is required");
  else if (!KINDS.includes(m.kind)) add("kind", "kind_invalid", "must be provider, notification or subscriber");
  if (m.name != null && (typeof m.name !== "string" || m.name.length > 100)) add("name", "field_invalid", "text of at most 100 characters");
  if (m.description != null && (typeof m.description !== "string" || m.description.length > 1000)) add("description", "field_invalid", "text of at most 1000 characters");
  if (m.homepage != null && !(typeof m.homepage === "string" && /^https:\/\/[^\s]+$/.test(m.homepage))) add("homepage", "field_invalid", "must be an absolute https URL");

  const contracts = isMap(m.contracts) ? m.contracts : {};
  const wholeNumbers = (v) => isList(v) && v.length > 0 && v.every((n) => Number.isInteger(n) && n > 0);
  if (contracts.protocol == null) add("contracts.protocol", "field_required", "required");
  else if (!wholeNumbers(contracts.protocol)) add("contracts.protocol", "field_invalid", "a non-empty list of whole numbers");
  else if (!contracts.protocol.includes(1)) add("contracts.protocol", "contract_unsupported", "must include 1");
  if (contracts.operations != null) {
    if (!wholeNumbers(contracts.operations)) add("contracts.operations", "field_invalid", "a non-empty list of whole numbers");
    else if (!contracts.operations.includes(1)) add("contracts.operations", "contract_unsupported", "must include 1");
  } else if (m.kind === "provider") add("contracts.operations", "field_required", "required for a provider");
  if (contracts.events != null) {
    if (m.kind !== "provider") add("contracts.events", "events_not_allowed", "only a provider reads events");
    else if (!wholeNumbers(contracts.events) || !contracts.events.includes(1)) add("contracts.events", "contract_unsupported", "must include 1");
  }

  const operations = m.operations == null ? [] : m.operations;
  if (!isList(operations)) add("operations", "field_invalid", "a list of operation names");
  else if (m.kind === "provider") {
    if (operations.length === 0) add("operations", "field_required", "a provider implements at least one operation");
    operations.forEach((op, i) => {
      if (typeof op !== "string" || !OPERATION.test(op)) add(`operations[${i}]`, "operation_invalid", "must look like family.verb");
      else if (operations.indexOf(op) !== i) add(`operations[${i}]`, "operation_duplicate", `${op} is listed twice`);
    });
  } else if (operations.length > 0) add("operations", "field_invalid", "only a provider lists operations");

  const subscriptions = m.subscriptions == null ? [] : m.subscriptions;
  if (!isList(subscriptions)) add("subscriptions", "field_invalid", "a list of journal kinds");
  else {
    if (m.kind === "subscriber" && subscriptions.length === 0) add("subscriptions", "field_required", "a subscriber names the journal kinds it handles");
    subscriptions.forEach((kind, i) => {
      if (typeof kind !== "string" || !JOURNAL_KIND.test(kind) || subscriptions.indexOf(kind) !== i) add(`subscriptions[${i}]`, "field_invalid", "a journal kind, named once");
    });
  }

  const caps = m.capabilities == null ? {} : m.capabilities;
  const out = { http: [], httpAnyGrantedHost: false, exec: [], env: [], api: [], files: false, subscriptions: isList(subscriptions) ? subscriptions.map(String) : [] };
  if (!isMap(caps)) add("capabilities", "field_invalid", "a mapping");
  else {
    for (const key of Object.keys(caps)) if (!["http", "exec", "env", "api", "files"].includes(key)) add(`capabilities.${key}`, "unknown_field", "not a capability this catalog knows");
    if (caps.http != null) {
      const hosts = isMap(caps.http) ? caps.http.hosts : null;
      if (!isList(hosts) || hosts.length < 1 || hosts.length > 32) add("capabilities.http.hosts", "field_invalid", "1 to 32 hosts");
      else hosts.forEach((h, i) => { if (typeof h !== "string" || !HOST.test(h)) add(`capabilities.http.hosts[${i}]`, "field_invalid", "an exact host, with an optional port, no wildcard"); });
      if (isList(hosts)) out.http = hosts.map(String);
      out.httpAnyGrantedHost = isMap(caps.http) && caps.http.any_granted_host === true;
    }
    if (caps.exec != null) {
      const programs = isMap(caps.exec) ? caps.exec.executables : null;
      if (!isList(programs) || programs.length < 1 || programs.length > 16) add("capabilities.exec.executables", "field_invalid", "1 to 16 programs");
      else programs.forEach((p, i) => { if (!isMap(p) || typeof p.name !== "string" || !PROGRAM.test(p.name)) add(`capabilities.exec.executables[${i}].name`, "field_invalid", "a bare program name"); });
      if (isList(programs)) out.exec = programs.filter(isMap).map((p) => ({ name: String(p.name), minVersion: p.min_version == null ? null : String(p.min_version) }));
    }
    if (caps.env != null) {
      const variables = isMap(caps.env) ? caps.env.variables : null;
      if (!isList(variables) || variables.length < 1 || variables.length > 32) add("capabilities.env.variables", "field_invalid", "1 to 32 variables");
      else variables.forEach((v, i) => { if (typeof v !== "string" || !ENV.test(v)) add(`capabilities.env.variables[${i}]`, "field_invalid", "a variable name"); });
      if (isList(variables)) out.env = variables.map(String);
    }
    if (caps.api != null) {
      if (!isList(caps.api) || caps.api.length < 1 || caps.api.length > API_FAMILIES.length) add("capabilities.api", "field_invalid", `a list of 1 to ${API_FAMILIES.length} Runtime API families`);
      else {
        caps.api.forEach((f, i) => {
          if (!API_FAMILIES.includes(f)) add(`capabilities.api[${i}]`, "api_family_unknown", `one of: ${API_FAMILIES.join(", ")}`);
          else if (caps.api.indexOf(f) !== i) add(`capabilities.api[${i}]`, "field_invalid", "a family, named once");
        });
        out.api = caps.api.filter((f, i) => API_FAMILIES.includes(f) && caps.api.indexOf(f) === i);
      }
    }
    if (caps.files != null) {
      if (!isMap(caps.files)) add("capabilities.files", "field_invalid", "a mapping");
      else out.files = caps.files.append === true;
    }
  }

  const manifest = {
    id: typeof m.id === "string" ? m.id : null,
    version,
    kind: m.kind ?? null,
    name: typeof m.name === "string" ? m.name : (typeof m.id === "string" ? m.id : null),
    description: typeof m.description === "string" ? m.description.trim() : "",
    homepage: typeof m.homepage === "string" ? m.homepage : null,
    contracts: {
      protocol: isList(contracts.protocol) ? contracts.protocol : [],
      operations: isList(contracts.operations) ? contracts.operations : [],
      events: isList(contracts.events) ? contracts.events : [],
    },
    operations: isList(operations) ? operations.map(String) : [],
    capabilities: out,
    binding: isMap(m.binding) ? m.binding : null,
  };
  return { manifest, problems };
}

// The id rules of the catalog itself, on top of the manifest's own.
export function catalogIdProblems(id, sourceType, owner) {
  const problems = [];
  if (sourceType === "official") {
    if (!OFFICIAL_IDS.includes(id)) problems.push({ path: "id", code: "id_not_official", message: `${id} is not one of the official ids` });
    return problems;
  }
  if (OFFICIAL_IDS.includes(id)) problems.push({ path: "id", code: "id_reserved", message: `${id} is reserved for an official plugin` });
  const prefix = owner.toLowerCase().replace(/[^a-z0-9-]/g, "-") + "-";
  if (!id.startsWith(prefix) || id.length === prefix.length) problems.push({ path: "id", code: "id_not_namespaced", message: `a community id starts with its author's GitHub name: ${prefix}<name>` });
  return problems;
}
