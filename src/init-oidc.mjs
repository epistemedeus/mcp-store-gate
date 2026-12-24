import fs from "node:fs";
import path from "node:path";

export const SERVER_JSON_SCHEMA_2025_12_11 = "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json";
export const PUBLISH_WORKFLOW_PATH = ".github/workflows/publish-mcp-registry.yml";

export const NAMESPACE_RE = /^io\.github\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\/[a-z0-9][a-z0-9._-]{0,63}$/;
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

const MAX_DESCRIPTION = 100;
const MAX_TITLE = 100;

export function validateNamespace(namespace) {
  if (typeof namespace !== "string" || namespace.length === 0) {
    return { ok: false, error: "--namespace is required (for example io.github.epistemedeus/storegate)" };
  }
  if (!NAMESPACE_RE.test(namespace)) {
    return { ok: false, error: `--namespace '${namespace}' must look like io.github.<owner>/<slug>, where <owner> is a GitHub login and <slug> uses lowercase letters, digits, dots, underscores, or hyphens` };
  }
  return { ok: true };
}

export function validateMcpUrl(mcpUrl) {
  if (typeof mcpUrl !== "string" || mcpUrl.length === 0) {
    return { ok: false, error: "--mcp-url is required (for example https://mcp.example.com/mcp)" };
  }
  if (mcpUrl !== mcpUrl.trim()) {
    return { ok: false, error: "--mcp-url must not contain leading or trailing whitespace" };
  }
  if (/%2f/i.test(mcpUrl)) {
    return { ok: false, error: "--mcp-url must not contain a percent-encoded slash (%2F)" };
  }
  let parsed;
  try {
    parsed = new URL(mcpUrl);
  } catch {
    return { ok: false, error: `--mcp-url '${mcpUrl}' is not a valid URL` };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: `--mcp-url must use https:// (got ${parsed.protocol})` };
  }
  if (!parsed.hostname) {
    return { ok: false, error: "--mcp-url must include a host" };
  }
  const authority = mcpUrl.slice("https://".length).split(/[/?#]/)[0];
  if (/:443$/.test(authority)) {
    return { ok: false, error: "--mcp-url must not include the explicit default port :443" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "--mcp-url must not include credentials" };
  }
  return { ok: true, url: parsed };
}

export function deriveTitle(slug) {
  return slug
    .split(/[-._]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

function cleanText(value) {
  return String(value).replace(/[\u2014\u2013]/g, "-").replace(/\s+/g, " ").trim();
}

export function buildServerJson({ namespace, mcpUrl, version = "0.1.0", title, description }) {
  const [ns, slug] = namespace.split("/");
  const owner = ns.slice("io.github.".length);
  const finalTitle = cleanText(title || deriveTitle(slug)).slice(0, MAX_TITLE);
  let finalDescription = description ? cleanText(description) : `${finalTitle}: remote MCP server published to the Official MCP Registry over Streamable HTTP.`;
  if (finalDescription.length > MAX_DESCRIPTION) {
    finalDescription = description
      ? finalDescription.slice(0, MAX_DESCRIPTION)
      : `${finalTitle} remote MCP server on Streamable HTTP.`.slice(0, MAX_DESCRIPTION);
  }
  return {
    $schema: SERVER_JSON_SCHEMA_2025_12_11,
    name: namespace,
    title: finalTitle,
    description: finalDescription,
    version,
    repository: {
      url: `https://github.com/${owner}/${slug}`,
      source: "github",
    },
    remotes: [
      {
        type: "streamable-http",
        url: mcpUrl,
      },
    ],
  };
}

export function buildPublishWorkflow() {
  return [
    "name: Publish to Official MCP Registry",
    "",
    "on:",
    "  release:",
    "    types: [published]",
    "  workflow_dispatch:",
    "",
    "permissions:",
    "  id-token: write",
    "  contents: read",
    "",
    "jobs:",
    "  publish:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - name: Check out repository",
    "        uses: actions/checkout@v4",
    "",
    "      - name: Set up Node.js 22",
    "        uses: actions/setup-node@v4",
    "        with:",
    "          node-version: 22",
    "",
    "      - name: Validate server.json with mcp-store-gate",
    "        run: npx --yes github:epistemedeus/mcp-store-gate check server.json --fail-on-warn",
    "",
    "      - name: Install mcp-publisher",
    "        run: |",
    "          curl -fsSL \"https://github.com/modelcontextprotocol/registry/releases/latest/download/mcp-publisher_linux_amd64.tar.gz\" | tar xz mcp-publisher",
    "          sudo mv mcp-publisher /usr/local/bin/mcp-publisher",
    "          mcp-publisher --help",
    "",
    "      - name: Log in to the MCP Registry with GitHub OIDC",
    "        run: mcp-publisher login github-oidc",
    "",
    "      - name: Publish server.json to the MCP Registry",
    "        run: mcp-publisher publish",
    "",
  ].join("\n");
}

/**
 * Generate server.json and the OIDC publish workflow.
 * Returns { ok, errors, files: [{ path, content }], written: boolean }.
 */
export function generateOidcScaffold(options = {}) {
  const errors = [];
  const nsCheck = validateNamespace(options.namespace);
  if (!nsCheck.ok) errors.push(nsCheck.error);
  const urlCheck = validateMcpUrl(options.mcpUrl);
  if (!urlCheck.ok) errors.push(urlCheck.error);

  const version = options.version ?? "0.1.0";
  if (typeof version !== "string" || !SEMVER_RE.test(version)) {
    errors.push(`--version '${version}' must be an immutable SemVer string (for example 0.1.0)`);
  }
  for (const key of ["title", "description"]) {
    if (options[key] !== undefined && (typeof options[key] !== "string" || options[key].trim() === "")) {
      errors.push(`--${key} must be a non-empty string`);
    }
  }
  if (errors.length > 0) return { ok: false, errors, files: [], written: false };

  const dir = path.resolve(options.dir || process.cwd());
  const serverJson = buildServerJson({
    namespace: options.namespace,
    mcpUrl: options.mcpUrl,
    version,
    title: options.title,
    description: options.description,
  });
  const files = [
    { path: path.join(dir, "server.json"), relativePath: "server.json", content: JSON.stringify(serverJson, null, 2) + "\n" },
    { path: path.join(dir, PUBLISH_WORKFLOW_PATH), relativePath: PUBLISH_WORKFLOW_PATH, content: buildPublishWorkflow() },
  ];

  if (options.dryRun) {
    return { ok: true, errors: [], files, written: false, dryRun: true, dir, serverJson };
  }

  const existing = files.filter((f) => fs.existsSync(f.path));
  if (existing.length > 0 && !options.force) {
    return {
      ok: false,
      errors: existing.map((f) => `${f.relativePath} already exists in ${dir}; pass --force to overwrite it`),
      files,
      written: false,
      dir,
    };
  }

  for (const f of files) {
    fs.mkdirSync(path.dirname(f.path), { recursive: true });
    fs.writeFileSync(f.path, f.content, "utf8");
  }
  return { ok: true, errors: [], files, written: true, dryRun: false, dir, serverJson };
}

export function formatOidcScaffold(result, format = "text") {
  if (format === "json") {
    return JSON.stringify({
      ok: result.ok,
      written: result.written,
      dryRun: Boolean(result.dryRun),
      dir: result.dir,
      errors: result.errors,
      files: result.files.map((f) => ({ path: f.relativePath, content: f.content })),
    }, null, 2) + "\n";
  }
  if (!result.ok) {
    return result.errors.map((e) => `Error: ${e}`).join("\n") + "\n";
  }
  const lines = [];
  const verb = result.dryRun ? "Would write" : "Wrote";
  for (const f of result.files) {
    lines.push(`${verb} ${f.path}`);
    if (result.dryRun) {
      lines.push(`--- ${f.relativePath} ---`);
      lines.push(f.content.replace(/\n$/, ""));
    }
  }
  lines.push("");
  lines.push("Next: commit both files, tag a GitHub release, and the workflow publishes server.json with mcp-publisher login github-oidc.");
  return lines.join("\n") + "\n";
}
