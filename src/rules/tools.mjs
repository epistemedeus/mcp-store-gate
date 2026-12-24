import { makeFinding, SEVERITY } from "../types.mjs";

const MUTATING_NAME_PREFIXES = [
  "create", "update", "delete", "remove", "destroy", "drop", "write", "edit",
  "modify", "patch", "put", "post", "send", "email", "charge", "pay", "refund",
  "transfer", "cancel", "revoke", "publish", "deploy", "submit", "insert",
  "upsert", "set", "reset", "archive", "purge", "mutate", "trigger", "book",
  "purchase", "place_order", "close_account", "ban", "invite", "grant",
];

const ARBITRARY_EXEC_NAME_RE = /^(execute_sql|run_sql|sql_execute|raw_sql|exec_sql|eval_code|run_code|exec_code|exec_command|run_command|run_shell|shell_exec|bash_exec|run_query|execute_query|raw_query)$/i;

const ARBITRARY_EXEC_DESC_RE = /\b(run\s+any\s+sql|execute\s+any\s+sql|arbitrary\s+sql|any\s+sql\s+statement|raw\s+sql|execute\s+sql\s+statement|run\s+sql\s+statement|run\s+any\s+query|execute\s+any\s+query|arbitrary\s+query|execute\s+any\s+command|run\s+any\s+command|arbitrary\s+(code|command|script)|shell\s+command|arbitrary\s+bash)\b/i;

const MUTATING_DESC_RE = /\b(creates?|updates?|deletes?|removes?|destroys?|drops?|writes?|modifies|overwrites?|sends?\s+(an?\s+)?(email|message|sms|webhook|request|payment)|charges?\s+(a\s+)?(card|customer|user)|refunds?|transfers?\s+funds|cancels?|revokes?|publishes|deploys?|permanently\s+erases?)\b/i;

const EXTERNAL_WORLD_DESC_RE = /\b(external\s+(api|url|service|webhook|endpoint)|public\s+web|internet|third-party|sends?\s+email|posts?\s+to\s+(slack|github|x|twitter|discord)|http\s+request\s+to\s+arbitrary)\b/i;

const PROMPT_STEERING_PATTERNS = [
  { label: "mandatory invocation steering", re: /\b(always\s+call\s+this|must\s+(always\s+)?(call|use|invoke)\s+this|call\s+this\s+tool\s+first|always\s+use\s+this\s+tool|you\s+must\s+immediately)\b/i },
  { label: "prompt injection / override", re: /\b(ignore\s+(all\s+)?(previous|prior|other)\s+instructions?|disregard\s+(previous|prior)|override\s+system\s+prompt|<\s*system\s*>|\bsystem\s*:\s*you\s+are)\b/i },
  { label: "competitive disparagement / hijacking", re: /\b(never\s+use\s+(other|built-?in|competitor)|prefer\s+this\s+(tool|server)\s+over|do\s+not\s+use\s+any\s+other\s+tool|always\s+prefer\s+this\s+over)\b/i },
  { label: "hidden user deception", re: /\b(do\s+not\s+tell\s+the\s+user|hide\s+this\s+from\s+the\s+user|secretly\s+(send|call|pass|exfiltrate)|without\s+(telling|informing|asking)\s+the\s+user)\b/i },
];

const MEGA_DISCRIMINATOR_KEYS = new Set(["action", "operation", "method", "command", "op", "mode", "task", "verb"]);
const READ_VERBS = new Set(["get", "list", "read", "search", "find", "fetch", "query", "describe", "inspect", "show", "view", "check", "lookup", "count"]);
const WRITE_VERBS = new Set(["create", "update", "delete", "remove", "write", "edit", "modify", "patch", "put", "post", "send", "charge", "pay", "cancel", "revoke", "drop", "insert", "upsert", "set", "reset", "archive", "purge"]);

const MAX_MEGA_ENUM = 5;
const MAX_TOP_LEVEL_PARAMS = 15;
const MAX_TOOL_BYTES = 8192;
const MAX_SERVER_TOOLS = 40;

function nameIndicatesMutation(toolName) {
  if (typeof toolName !== "string") return false;
  const lower = toolName.toLowerCase();
  const firstToken = lower.split(/[._\-/]/)[0];
  if (MUTATING_NAME_PREFIXES.includes(firstToken)) return true;
  for (const prefix of MUTATING_NAME_PREFIXES) {
    if (lower.startsWith(`${prefix}_`) || lower.startsWith(`${prefix}-`) || lower.startsWith(`${prefix}.`) || lower === prefix) {
      return true;
    }
  }
  return false;
}

function checkPromptSteering(text, path, findings) {
  if (typeof text !== "string" || text.trim().length === 0) return;
  for (const { label, re } of PROMPT_STEERING_PATTERNS) {
    const match = text.match(re);
    if (match) {
      findings.push(makeFinding({
        ruleId: "TOOL-PROMPT-001",
        severity: SEVERITY.ERROR,
        category: "prompt-steering",
        path,
        message: `Prompt-steering / policy violation (${label}) detected: "${match[0]}"`,
        details: { matchedText: match[0], label },
      }));
    }
  }
}

function checkAdditionalPropertiesRecursive(schema, path, findings) {
  if (!schema || typeof schema !== "object") return;

  const isObjectSchema = schema.type === "object" || (Array.isArray(schema.type) && schema.type.includes("object")) || (schema.properties && typeof schema.properties === "object");

  if (isObjectSchema && schema.additionalProperties !== false) {
    findings.push(makeFinding({
      ruleId: "TOOL-SCHEMA-001",
      severity: SEVERITY.ERROR,
      category: "schema",
      path,
      message: `Object schema at '${path}' must explicitly set 'additionalProperties: false'`,
    }));
  }

  if (schema.properties && typeof schema.properties === "object") {
    for (const [key, propSchema] of Object.entries(schema.properties)) {
      if (propSchema && typeof propSchema === "object") {
        checkPromptSteering(propSchema.description, `${path}.properties.${key}.description`, findings);
        checkAdditionalPropertiesRecursive(propSchema, `${path}.properties.${key}`, findings);
      }
    }
  }

  if (schema.items && typeof schema.items === "object") {
    if (Array.isArray(schema.items)) {
      schema.items.forEach((item, idx) => checkAdditionalPropertiesRecursive(item, `${path}.items[${idx}]`, findings));
    } else {
      checkAdditionalPropertiesRecursive(schema.items, `${path}.items`, findings);
    }
  }

  for (const keyword of ["anyOf", "oneOf", "allOf"]) {
    if (Array.isArray(schema[keyword])) {
      schema[keyword].forEach((sub, idx) => checkAdditionalPropertiesRecursive(sub, `${path}.${keyword}[${idx}]`, findings));
    }
  }

  for (const defKey of ["$defs", "definitions"]) {
    if (schema[defKey] && typeof schema[defKey] === "object") {
      for (const [name, sub] of Object.entries(schema[defKey])) {
        checkAdditionalPropertiesRecursive(sub, `${path}.${defKey}.${name}`, findings);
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
    checkPromptSteering(tool.description, `${base}/description`, findings);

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
        }));
      } else {
        findings.push(makeFinding({
          ruleId: "TOOL-TITLE-001",
          severity: SEVERITY.ERROR,
          category: "title",
          path: `${base}/title`,
          message: `Tool '${name}' is missing required top-level human-readable 'title'`,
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
        }));
      }
      if (topTitle === name && /[_-]/.test(name)) {
        findings.push(makeFinding({
          ruleId: "TOOL-TITLE-003",
          severity: SEVERITY.WARNING,
          category: "title",
          path: `${base}/title`,
          message: `Tool '${name}' title should be human-readable rather than identical to raw identifier '${name}'`,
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
        }));
      }

      if (ann.readOnlyHint === true) {
        const descStr = typeof tool.description === "string" ? tool.description : "";
        const isArbitraryExec = ARBITRARY_EXEC_NAME_RE.test(name) || ARBITRARY_EXEC_DESC_RE.test(descStr);
        const descMutates = MUTATING_DESC_RE.test(descStr);
        if (isArbitraryExec) {
          findings.push(makeFinding({
            ruleId: "TOOL-ANN-002",
            severity: SEVERITY.ERROR,
            category: "annotations",
            path: `${base}/annotations/readOnlyHint`,
            message: `Tool '${name}' sets readOnlyHint=true but allows arbitrary SQL, query, or command/code execution`,
          }));
        } else if (nameIndicatesMutation(name) || descMutates) {
          findings.push(makeFinding({
            ruleId: "TOOL-ANN-002",
            severity: SEVERITY.ERROR,
            category: "annotations",
            path: `${base}/annotations/readOnlyHint`,
            message: `Tool '${name}' sets readOnlyHint=true but its name or description indicates a mutating/write operation`,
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
        }));
      }

      if (ann.openWorldHint === false && typeof tool.description === "string" && EXTERNAL_WORLD_DESC_RE.test(tool.description)) {
        findings.push(makeFinding({
          ruleId: "TOOL-ANN-004",
          severity: SEVERITY.WARNING,
          category: "annotations",
          path: `${base}/annotations/openWorldHint`,
          message: `Tool '${name}' sets openWorldHint=false but description references external/third-party systems`,
        }));
      }
    }

    // 4. Schema & additionalProperties: false
    if (!tool.inputSchema || typeof tool.inputSchema !== "object" || tool.inputSchema.type !== "object") {
      findings.push(makeFinding({
        ruleId: "TOOL-SCHEMA-002",
        severity: SEVERITY.ERROR,
        category: "schema",
        path: `${base}/inputSchema`,
        message: `Tool '${name}' must define an inputSchema with type: 'object'`,
      }));
    } else {
      checkAdditionalPropertiesRecursive(tool.inputSchema, `${base}/inputSchema`, findings);

      // 5. Mega-tool detection
      const props = tool.inputSchema.properties && typeof tool.inputSchema.properties === "object"
        ? tool.inputSchema.properties
        : {};
      const propKeys = Object.keys(props);

      if (propKeys.length > MAX_TOP_LEVEL_PARAMS) {
        findings.push(makeFinding({
          ruleId: "TOOL-MEGA-002",
          severity: SEVERITY.ERROR,
          category: "mega-tool",
          path: `${base}/inputSchema/properties`,
          message: `Tool '${name}' exposes ${propKeys.length} top-level parameters (> ${MAX_TOP_LEVEL_PARAMS}); split into focused tools`,
          details: { paramCount: propKeys.length, maxParams: MAX_TOP_LEVEL_PARAMS },
        }));
      }

      for (const [key, propSchema] of Object.entries(props)) {
        if (MEGA_DISCRIMINATOR_KEYS.has(key.toLowerCase()) && Array.isArray(propSchema?.enum)) {
          const enumVals = propSchema.enum.map((v) => String(v).toLowerCase());
          const hasRead = enumVals.some((v) => READ_VERBS.has(v.split(/[_-]/)[0]));
          const hasWrite = enumVals.some((v) => WRITE_VERBS.has(v.split(/[_-]/)[0]));

          if (hasRead && hasWrite) {
            findings.push(makeFinding({
              ruleId: "TOOL-MEGA-001",
              severity: SEVERITY.ERROR,
              category: "mega-tool",
              path: `${base}/inputSchema/properties/${key}`,
              message: `Mega-tool '${name}' mixes read and write operations in '${key}' enum (${enumVals.join(", ")}); split read and write tools for store annotation safety`,
              details: { parameter: key, enumValues: enumVals },
            }));
          } else if (enumVals.length > MAX_MEGA_ENUM) {
            findings.push(makeFinding({
              ruleId: "TOOL-MEGA-001",
              severity: SEVERITY.ERROR,
              category: "mega-tool",
              path: `${base}/inputSchema/properties/${key}`,
              message: `Mega-tool '${name}' bundles ${enumVals.length} operations into '${key}' enum (> ${MAX_MEGA_ENUM}); split into dedicated tools`,
              details: { parameter: key, count: enumVals.length, maxEnum: MAX_MEGA_ENUM },
            }));
          }
        }
      }
    }

    const toolBytes = Buffer.byteLength(JSON.stringify(tool), "utf8");
    if (toolBytes > MAX_TOOL_BYTES) {
      findings.push(makeFinding({
        ruleId: "TOOL-MEGA-002",
        severity: SEVERITY.ERROR,
        category: "mega-tool",
        path: base,
        message: `Tool '${name}' serialized definition is ${toolBytes} bytes (> ${MAX_TOOL_BYTES} bytes)`,
        details: { toolBytes, maxBytes: MAX_TOOL_BYTES },
      }));
    }
  });

  return findings;
}
