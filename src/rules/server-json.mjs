import { makeFinding, SEVERITY } from "../types.mjs";

const MAX_BYTES = 4096;
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
const NAME_RE = /^[a-z0-9][a-z0-9.-]*\/[a-z0-9][a-z0-9._-]*$/i;

function isPublicHttpsUrl(value) {
  if (typeof value !== "string") return { ok: false, reason: "not a string" };
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return { ok: false, reason: "invalid URL" };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, reason: `must use https:// (got ${parsed.protocol})` };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".local")) {
    return { ok: false, reason: `non-public host '${host}'` };
  }
  return { ok: true };
}

export function checkServerJson(rawInput, { filePath = "server.json" } = {}) {
  const findings = [];
  let rawText;
  let data;

  if (typeof rawInput === "string") {
    rawText = rawInput;
    try {
      data = JSON.parse(rawText);
    } catch (err) {
      findings.push(makeFinding({
        ruleId: "REG-001",
        severity: SEVERITY.ERROR,
        category: "registry",
        path: filePath,
        message: `Invalid JSON in server.json: ${err.message}`,
      }));
      return findings;
    }
  } else if (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)) {
    data = rawInput;
    rawText = JSON.stringify(rawInput);
  } else {
    findings.push(makeFinding({
      ruleId: "REG-001",
      severity: SEVERITY.ERROR,
      category: "registry",
      path: filePath,
      message: "server.json must be a JSON object",
    }));
    return findings;
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    findings.push(makeFinding({
      ruleId: "REG-001",
      severity: SEVERITY.ERROR,
      category: "registry",
      path: filePath,
      message: "server.json root value must be a JSON object",
    }));
    return findings;
  }

  const byteLength = Buffer.byteLength(rawText, "utf8");
  if (byteLength > MAX_BYTES) {
    findings.push(makeFinding({
      ruleId: "REG-002",
      severity: SEVERITY.ERROR,
      category: "registry",
      path: filePath,
      message: `server.json exceeds Official MCP Registry 4096-byte UTF-8 cap (${byteLength} bytes > ${MAX_BYTES} bytes)`,
      details: { byteLength, maxBytes: MAX_BYTES },
    }));
  }

  for (const field of ["name", "description", "version"]) {
    if (typeof data[field] !== "string" || data[field].trim().length === 0) {
      findings.push(makeFinding({
        ruleId: "REG-003",
        severity: SEVERITY.ERROR,
        category: "registry",
        path: `${filePath}#/${field}`,
        message: `Missing or empty required server.json field '${field}'`,
      }));
    }
  }

  if (typeof data.name === "string" && data.name.trim().length > 0 && !NAME_RE.test(data.name.trim())) {
    findings.push(makeFinding({
      ruleId: "REG-003",
      severity: SEVERITY.ERROR,
      category: "registry",
      path: `${filePath}#/name`,
      message: `server.json 'name' must use reverse-DNS namespace format (e.g. 'com.example/server'), got '${data.name}'`,
    }));
  }

  if (typeof data.version === "string" && data.version.trim().length > 0) {
    const v = data.version.trim();
    if (!SEMVER_RE.test(v)) {
      findings.push(makeFinding({
        ruleId: "REG-004",
        severity: SEVERITY.ERROR,
        category: "registry",
        path: `${filePath}#/version`,
        message: `server.json 'version' must be an immutable SemVer string (e.g. '1.0.0'), got '${v}'`,
      }));
    }
  }

  const hasPackages = Array.isArray(data.packages) && data.packages.length > 0;
  const hasRemotes = Array.isArray(data.remotes) && data.remotes.length > 0;
  if (!hasPackages && !hasRemotes) {
    findings.push(makeFinding({
      ruleId: "REG-005",
      severity: SEVERITY.ERROR,
      category: "registry",
      path: filePath,
      message: "server.json must declare at least one entry in 'packages' or 'remotes'",
    }));
  }

  if (Array.isArray(data.remotes)) {
    data.remotes.forEach((remote, idx) => {
      const check = isPublicHttpsUrl(remote?.url);
      if (!check.ok) {
        findings.push(makeFinding({
          ruleId: "REG-006",
          severity: SEVERITY.ERROR,
          category: "registry",
          path: `${filePath}#/remotes/${idx}/url`,
          message: `Invalid remote URL at remotes[${idx}].url: ${check.reason}`,
        }));
      }
    });
  }

  if (data.repository && typeof data.repository === "object" && data.repository.url !== undefined) {
    const check = isPublicHttpsUrl(data.repository.url);
    if (!check.ok) {
      findings.push(makeFinding({
        ruleId: "REG-006",
        severity: SEVERITY.ERROR,
        category: "registry",
        path: `${filePath}#/repository/url`,
        message: `Invalid repository.url: ${check.reason}`,
      }));
    }
  }

  if (!data.$schema || typeof data.$schema !== "string") {
    findings.push(makeFinding({
      ruleId: "REG-007",
      severity: SEVERITY.WARNING,
      category: "registry",
      path: `${filePath}#/$schema`,
      message: "server.json should include '$schema' pointing to the Official MCP Registry schema",
    }));
  }

  return findings;
}
