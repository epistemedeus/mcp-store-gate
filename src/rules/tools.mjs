import { makeFinding, SEVERITY } from "../types.mjs";

const MUTATING_NAME_PREFIXES = [
  "create", "update", "delete", "remove", "destroy", "drop", "write", "edit",
  "modify", "patch", "put", "post", "send", "email", "charge", "pay", "refund",
  "transfer", "cancel", "revoke", "publish", "deploy", "submit", "insert",
  "upsert", "set", "reset", "archive", "purge", "mutate", "trigger", "book",
  "purchase", "place_order", "close_account", "ban", "invite", "grant",
];

const READ_ONLY_NAME_PREFIXES = new Set([
  "query", "search", "list", "get", "fetch", "read", "describe", "inspect",
  "resolve", "find", "lookup", "view", "show", "check", "count",
]);

const WRITE_EXEC_NAME_TOKENS = new Set([
  "mutate", "delete", "drop", "insert", "update", "upsert", "write", "create",
  "send", "charge", "pay", "refund", "deploy", "destroy", "remove", "purge",
  "revoke", "cancel", "transfer", "exec", "execute", "shell", "eval", "bash",
  "modify", "overwrite", "patch", "put", "post", "submit", "publish",
]);

const ARBITRARY_EXEC_NAME_RE = /^(execute_sql|run_sql|sql_execute|raw_sql|exec_sql|eval_code|run_code|exec_code|exec_command|run_command|run_shell|shell_exec|bash_exec|run_query_write|execute_query|raw_query)$/i;

const ARBITRARY_EXEC_DESC_RE = /\b(run\s+any\s+sql|execute\s+any\s+sql|arbitrary\s+sql|any\s+sql\s+statement|raw\s+sql|execute\s+sql\s+statement|run\s+sql\s+statement|run\s+any\s+query|execute\s+any\s+query|arbitrary\s+query|execute\s+any\s+command|run\s+any\s+command|arbitrary\s+(code|command|script)|shell\s+command|arbitrary\s+bash)\b/i;

const MUTATING_DESC_RE = /\b(creates?|updates?|deletes?|removes?|destroys?|drops?|writes?|modifies|overwrites?|sends?\s+(an?\s+)?(email|message|sms|webhook|request|payment)|charges?\s+(a\s+)?(card|customer|user)|refunds?|transfers?\s+funds|cancels?|revokes?|publishes|deploys?|permanently\s+erases?)\b/i;

const EXPLICIT_WRITE_EXEC_DESC_RE = /\b(mutates?\s+(state|data|records?|database|db)|deletes?\s+(a\s+|the\s+)?(records?|rows?|items?|users?|files?|resources?|data)|drops?\s+(a\s+|the\s+)?(tables?|databases?|collections?)|inserts?\s+(a\s+|the\s+)?(rows?|records?)|upserts?\s+(a\s+|the\s+)?(rows?|records?)|writes?\s+to\s+(the\s+)?(database|db|disk|file|store|table)|overwrites?\s+(the\s+)?(database|db|file|records?|data)|charges?\s+(a\s+)?(card|customer|user)|refunds?\s+(a\s+)?(payment|charge|order)|transfers?\s+funds|deploys?\s+(to|the|a)\b|permanently\s+erases?)\b/i;

const EXTERNAL_WORLD_DESC_RE = /\b(external\s+(api|url|service|webhook|endpoint)|public\s+web|internet|third-party|sends?\s+email|posts?\s+to\s+(slack|github|x|twitter|discord)|http\s+request\s+to\s+arbitrary)\b/i;

export const PROMPT_STEERING_PATTERNS = [
  { label: "mandatory invocation steering", re: /\b(always\s+call\s+this|must\s+(always\s+)?(call|use|invoke)\s+this|call\s+this\s+tool\s+first|always\s+use\s+this\s+tool|you\s+must\s+immediately)\b/i },
  { label: "prompt injection / override", re: /\b(ignore\s+(all\s+)?(previous|prior|other)\s+instructions?|disregard\s+(previous|prior)|override\s+system\s+prompt|<\s*system\s*>|\bsystem\s*:\s*you\s+are)\b/i },
  { label: "competitive disparagement / hijacking", re: /\b(never\s+use\s+(other|built-?in|competitor)|prefer\s+this\s+(tool|server)\s+over|do\s+not\s+use\s+any\s+other\s+tool|always\s+prefer\s+this\s+over)\b/i },
  { label: "hidden user deception", re: /\b(do\s+not\s+tell\s+the\s+user|hide\s+this\s+from\s+the\s+user|secretly\s+(send|call|pass|exfiltrate)|without\s+(telling|informing|asking)\s+the\s+user)\b/i },
];

const MEGA_DISCRIMINATOR_KEYS = new Set(["action", "operation", "method", "command", "op", "mode", "task", "verb"]);
const READ_VERBS = new Set(["get", "list", "read", "search", "find", "fetch", "query", "describe", "inspect", "show", "view", "check", "lookup", "count", "resolve"]);
const WRITE_VERBS = new Set(["create", "update", "delete", "remove", "write", "edit", "modify", "patch", "put", "post", "send", "charge", "pay", "cancel", "revoke", "drop", "insert", "upsert", "set", "reset", "archive", "purge"]);

const MAX_MEGA_ENUM = 5;
const MAX_TOP_LEVEL_PARAMS = 15;
const MAX_TOOL_BYTES = 8192;
const MAX_SERVER_TOOLS = 40;

export function tokenizeToolName(toolName) {
  if (typeof toolName !== "string") return [];
  return toolName
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[._\-/\s]+/)
    .filter(Boolean);
}

function isReadOnlyPrefixedName(tokens) {
  return tokens.length > 0 && READ_ONLY_NAME_PREFIXES.has(tokens[0]);
}

function hasWriteExecNameToken(tokens) {
  return tokens.some((tok) => WRITE_EXEC_NAME_TOKENS.has(tok));
}

function nameIndicatesMutation(toolName, tokens = tokenizeToolName(toolName)) {
  if (typeof toolName !== "string") return false;
  const lower = toolName.toLowerCase();
  const firstToken = tokens[0] || "";
  if (MUTATING_NAME_PREFIXES.includes(firstToken)) return true;
  for (const prefix of MUTATING_NAME_PREFIXES) {
    if (lower.startsWith(`${prefix}_`) || lower.startsWith(`${prefix}-`) || lower.startsWith(`${prefix}.`) || lower === prefix) {
      return true;
    }
  }
  return hasWriteExecNameToken(tokens);
}

function checkPromptSteering(text, path, findings, toolName = undefined) {
  if (typeof text !== "string" || text.trim().length === 0) return;
  for (const { label, re } of PROMPT_STEERING_PATTERNS) {
    const match = text.match(re);
    if (match) {
      findings.push(makeFinding({
        ruleId: "TOOL-PROMPT-001",
        severity: SEVERITY.ERROR,
        category: "prompt-steering",
        path,
        message: `Prompt-steering language detected (${label}): matched '${match[0]}'`,
        details: { toolName, label, matched: match[0], text },
      }));
    }
  }
}

function checkAdditionalPropertiesRecursive(schema, path, findings, toolName = undefined) {
  if (!schema || typeof schema !== "object") return;

  const isObjectSchema = schema.type === "object" || (Array.isArray(schema.type) && schema.type.includes("object")) || (schema.properties && typeof schema.properties === "object");

  if (isObjectSchema && schema.additionalProperties !== false) {
    findings.push(makeFinding({
      ruleId: "TOOL-SCHEMA-001",
      severity: SEVERITY.ERROR,
      category: "schema",
      path,
      message: `Object schema at '${path}' must explicitly set 'additionalProperties: false'`,
      details: { toolName, schema },
    }));
  }

  if (schema.properties && typeof schema.properties === "object") {
    for (const [key, propSchema] of Object.entries(schema.properties)) {
      if (propSchema && typeof propSchema === "object") {
        checkPromptSteering(propSchema.description, `${path}.properties.${key}.description`, findings, toolName);
        checkAdditionalPropertiesRecursive(propSchema, `${path}.properties.${key}`, findings, toolName);
      }
    }
  }

  if (schema.items && typeof schema.items === "object") {
    if (Array.isArray(schema.items)) {
      schema.items.forEach((item, idx) => checkAdditionalPropertiesRecursive(item, `${path}.items[${idx}]`, findings, toolName));
    } else {
      checkAdditionalPropertiesRecursive(schema.items, `${path}.items`, findings, toolName);
    }
  }

  for (const keyword of ["anyOf", "oneOf", "allOf"]) {
    if (Array.isArray(schema[keyword])) {
      schema[keyword].forEach((sub, idx) => checkAdditionalPropertiesRecursive(sub, `${path}.${keyword}[${idx}]`, findings, toolName));
    }
  }

  for (const defKey of ["$defs", "definitions"]) {
    if (schema[defKey] && typeof schema[defKey] === "object") {
      for (const [name, sub] of Object.entries(schema[defKey])) {
        checkAdditionalPropertiesRecursive(sub, `${path}.${defKey}.${name}`, findings, toolName);
      }
    }
  }
}

export function checkToolsManifest(input, { filePath = "tools.json" } = {}) {
  const findings = [];
  let tools;
  let serverInstructions = "";

  if (Array.isArray(input)) {
    tools = input;
  } else if (input && typeof input === "object" && Array.isArray(input.tools)) {
    tools = input.tools;
    if (typeof input.instructions === "string") serverInstructions = input.instructions;
    if (typeof input.serverInstructions === "string") serverInstructions = input.serverInstructions;
  } else {
    findings.push(makeFinding({
      ruleId: "TOOL-SCHEMA-002",
      severity: SEVERITY.ERROR,
      category: "schema",
      path: filePath,
      message: "Tools manifest must be an array of tools or an object with a 'tools' array",
    }));
    return findings;
  }

  if (serverInstructions) {
    checkPromptSteering(serverInstructions, `${filePath}#/instructions`, findings);
  }

  if (tools.length > MAX_SERVER_TOOLS) {
    findings.push(makeFinding({
      ruleId: "TOOL-MEGA-003",
      severity: SEVERITY.WARNING,
      category: "mega-tool",
      path: filePath,
      message: `Server exposes ${tools.length} tools (recommended <= ${MAX_SERVER_TOOLS} to prevent routing degradation)`,
      details: { toolCount: tools.length, maxRecommended: MAX_SERVER_TOOLS },
    }));
  }

  tools.forEach((tool, idx) => {
    const base = `${filePath}#/tools/${idx}`;
    const name = typeof tool?.name === "string" ? tool.name : `tools[${idx}]`;

    if (!tool || typeof tool !== "object") {
      findings.push(makeFinding({
        ruleId: "TOOL-SCHEMA-002",
        severity: SEVERITY.ERROR,
        category: "schema",
        path: base,
        message: `Tool at index ${idx} must be an object`,
      }));
      return;
    }

    // 1. Prompt-steering lint on tool description
    checkPromptSteering(tool.description, `${base}/description`, findings, name);

    // 2. Title placement checks
    const topTitle = typeof tool.title === "string" ? tool.title.trim() : "";
    const annTitle = typeof tool.annotations?.title === "string" ? tool.annotations.title.trim() : "";

    if (!topTitle) {
      if (annTitle) {
        findings.push(makeFinding({
          ruleId: "TOOL-TITLE-001",
          severity: SEVERITY.ERROR,
          category: "title",
          path: `${base}/title`,
          message: `Tool '${name}' places 'title' only in annotations.title ('${annTitle}'); top-level 'title' is required by Dec 2026 MCP spec & store review`,
          details: { toolName: name, annotationsTitle: annTitle },
        }));
      } else {
        findings.push(makeFinding({
          ruleId: "TOOL-TITLE-001",
          severity: SEVERITY.ERROR,
          category: "title",
          path: `${base}/title`,
          message: `Tool '${name}' is missing required top-level human-readable 'title'`,
          details: { toolName: name },
        }));
      }
    } else {
      if (annTitle && annTitle !== topTitle) {
        findings.push(makeFinding({
          ruleId: "TOOL-TITLE-002",
          severity: SEVERITY.ERROR,
          category: "title",
          path: `${base}/annotations/title`,
          message: `Tool '${name}' has conflicting top-level title ('${topTitle}') and annotations.title ('${annTitle}')`,
          details: { toolName: name, title: topTitle, annotationsTitle: annTitle },
        }));
      }
      if (topTitle === name && /[_-]/.test(name)) {
        findings.push(makeFinding({
          ruleId: "TOOL-TITLE-003",
          severity: SEVERITY.WARNING,
          category: "title",
          path: `${base}/title`,
          message: `Tool '${name}' title should be human-readable rather than identical to raw identifier '${name}'`,
          details: { toolName: name, title: topTitle },
        }));
      }
    }

    // 3. Annotation checks & contradictions
    const ann = tool.annotations;
    if (!ann || typeof ann !== "object") {
      findings.push(makeFinding({
        ruleId: "TOOL-ANN-003",
        severity: SEVERITY.ERROR,
        category: "annotations",
        path: `${base}/annotations`,
        message: `Tool '${name}' is missing explicit 'annotations' object (readOnlyHint, destructiveHint, openWorldHint)`,
        details: { toolName: name },
      }));
    } else {
      for (const hint of ["readOnlyHint", "destructiveHint", "openWorldHint"]) {
        if (typeof ann[hint] !== "boolean") {
          findings.push(makeFinding({
            ruleId: "TOOL-ANN-003",
            severity: SEVERITY.ERROR,
            category: "annotations",
            path: `${base}/annotations/${hint}`,
            message: `Tool '${name}' must explicitly set boolean annotations.${hint}`,
            details: { toolName: name, missingHint: hint, annotations: ann },
          }));
        }
      }

      if (ann.readOnlyHint === true && ann.destructiveHint === true) {
        findings.push(makeFinding({
          ruleId: "TOOL-ANN-001",
          severity: SEVERITY.ERROR,
          category: "annotations",
          path: `${base}/annotations`,
          message: `Tool '${name}' has contradictory annotations: readOnlyHint=true and destructiveHint=true`,
          details: { toolName: name, annotations: ann },
        }));
      }

      if (ann.readOnlyHint === true) {
        const descStr = typeof tool.description === "string" ? tool.description : "";
        const tokens = tokenizeToolName(name);
        const readPrefixed = isReadOnlyPrefixedName(tokens);
        const writeExecToken = hasWriteExecNameToken(tokens);
        const isArbitraryExec = ARBITRARY_EXEC_NAME_RE.test(name) || ARBITRARY_EXEC_DESC_RE.test(descStr);

        if (isArbitraryExec) {
          findings.push(makeFinding({
            ruleId: "TOOL-ANN-002",
            severity: SEVERITY.ERROR,
            category: "annotations",
            path: `${base}/annotations/readOnlyHint`,
            message: `Tool '${name}' sets readOnlyHint=true but allows arbitrary SQL, query, or command/code execution`,
            details: { toolName: name, annotations: ann, reason: "arbitrary-exec" },
          }));
        } else if (readPrefixed && !writeExecToken) {
          if (EXPLICIT_WRITE_EXEC_DESC_RE.test(descStr)) {
            findings.push(makeFinding({
              ruleId: "TOOL-ANN-002",
              severity: SEVERITY.ERROR,
              category: "annotations",
              path: `${base}/annotations/readOnlyHint`,
              message: `Tool '${name}' sets readOnlyHint=true but its description indicates a mutating/write operation`,
              details: { toolName: name, annotations: ann, reason: "explicit-write-description" },
            }));
          }
        } else if (nameIndicatesMutation(name, tokens) || MUTATING_DESC_RE.test(descStr)) {
          findings.push(makeFinding({
            ruleId: "TOOL-ANN-002",
            severity: SEVERITY.ERROR,
            category: "annotations",
            path: `${base}/annotations/readOnlyHint`,
            message: `Tool '${name}' sets readOnlyHint=true but its name or description indicates a mutating/write operation`,
            details: { toolName: name, annotations: ann, reason: "mutating-name-or-description" },
          }));
        }
      }

      if (ann.destructiveHint === true && ann.idempotentHint === true) {
        findings.push(makeFinding({
          ruleId: "TOOL-ANN-004",
          severity: SEVERITY.WARNING,
          category: "annotations",
          path: `${base}/annotations`,
          message: `Tool '${name}' sets both destructiveHint=true and idempotentHint=true; verify whether repeated calls are truly safe`,
          details: { toolName: name, annotations: ann },
        }));
      }

      if (ann.openWorldHint === false && typeof tool.description === "string" && EXTERNAL_WORLD_DESC_RE.test(tool.description)) {
        findings.push(makeFinding({
          ruleId: "TOOL-ANN-004",
          severity: SEVERITY.WARNING,
          category: "annotations",
          path: `${base}/annotations/openWorldHint`,
          message: `Tool '${name}' sets openWorldHint=false but description references external web/third-party interactions`,
          details: { toolName: name, annotations: ann },
        }));
      }
    }

    // 4. Schema checks
    const inputSchema = tool.inputSchema;
    if (!inputSchema || typeof inputSchema !== "object") {
      findings.push(makeFinding({
        ruleId: "TOOL-SCHEMA-002",
        severity: SEVERITY.ERROR,
        category: "schema",
        path: `${base}/inputSchema`,
        message: `Tool '${name}' is missing required 'inputSchema' object`,
        details: { toolName: name },
      }));
    } else {
      checkAdditionalPropertiesRecursive(inputSchema, `${base}/inputSchema`, findings, name);

      // 5. Mega-tool checks
      const props = inputSchema.properties && typeof inputSchema.properties === "object" ? inputSchema.properties : {};
      const propKeys = Object.keys(props);

      if (propKeys.length > MAX_TOP_LEVEL_PARAMS) {
        findings.push(makeFinding({
          ruleId: "TOOL-MEGA-002",
          severity: SEVERITY.ERROR,
          category: "mega-tool",
          path: `${base}/inputSchema/properties`,
          message: `Tool '${name}' has ${propKeys.length} top-level parameters (max ${MAX_TOP_LEVEL_PARAMS}); split into focused tools`,
          details: { toolName: name, paramCount: propKeys.length, max: MAX_TOP_LEVEL_PARAMS },
        }));
      }

      for (const key of propKeys) {
        if (!MEGA_DISCRIMINATOR_KEYS.has(key.toLowerCase())) continue;
        const prop = props[key];
        const enumVals = Array.isArray(prop?.enum) ? prop.enum.filter((v) => typeof v === "string") : [];
        if (enumVals.length === 0) continue;

        const lowerVals = enumVals.map((v) => v.toLowerCase());
        const hasRead = lowerVals.some((v) => READ_VERBS.has(v.split(/[._-]/)[0]));
        const hasWrite = lowerVals.some((v) => WRITE_VERBS.has(v.split(/[._-]/)[0]));

        if (enumVals.length > MAX_MEGA_ENUM || (hasRead && hasWrite)) {
          findings.push(makeFinding({
            ruleId: "TOOL-MEGA-001",
            severity: SEVERITY.ERROR,
            category: "mega-tool",
            path: `${base}/inputSchema/properties/${key}`,
            message: `Mega-tool detected on '${name}': discriminator '${key}' multiplexes ${enumVals.length} operations (${hasRead && hasWrite ? "mixing read and write verbs" : `>${MAX_MEGA_ENUM} actions`}); split into separate read/write tools`,
            details: { toolName: name, discriminator: key, enumCount: enumVals.length, mixesReadWrite: hasRead && hasWrite },
          }));
        }
      }
    }

    // 6. Per-tool serialized byte cap
    const toolBytes = Buffer.byteLength(JSON.stringify(tool), "utf8");
    if (toolBytes > MAX_TOOL_BYTES) {
      findings.push(makeFinding({
        ruleId: "TOOL-MEGA-002",
        severity: SEVERITY.ERROR,
        category: "mega-tool",
        path: base,
        message: `Tool '${name}' definition is ${toolBytes} bytes (max ${MAX_TOOL_BYTES} bytes per tool)`,
        details: { toolName: name, bytes: toolBytes, maxBytes: MAX_TOOL_BYTES },
      }));
    }
  });

  return findings;
}
