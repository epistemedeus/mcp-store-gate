import { makeFinding, SEVERITY } from "../types.mjs";

const INVISIBLE_CHAR_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD\p{Cf}]/u;
const INVISIBLE_CHAR_GLOBAL_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD\p{Cf}]/gu;
const EXPLICIT_DEFAULT_PORT_RE = /^(?:https:\/\/[^/?#]+:443|http:\/\/[^/?#]+:80)(?:\/|\?|#|$)/i;
const ENCODED_SLASH_RE = /%2f/i;

function isHttpsUrl(value) {
  if (typeof value !== "string" || value.trim().length === 0) return false;
  try {
    const u = new URL(value.trim());
    return u.protocol === "https:";
  } catch {
    return false;
  }
}

function stripTrailingSlash(url) {
  return typeof url === "string" ? url.replace(/\/+$/, "") : "";
}

function hasTrailingSlashDiff(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  return a !== b && stripTrailingSlash(a) === stripTrailingSlash(b);
}

function hasLeadingOrTrailingWhitespace(s) {
  return typeof s === "string" && s !== s.trim();
}

function cleanScopeValue(s) {
  if (typeof s !== "string") return "";
  return s.replace(INVISIBLE_CHAR_GLOBAL_RE, "").trim();
}

function checkRawUrlHygiene(rawUrl, { fieldName, path, findings }) {
  if (typeof rawUrl !== "string") return;
  if (hasLeadingOrTrailingWhitespace(rawUrl)) {
    findings.push(makeFinding({
      ruleId: "OAUTH-002",
      severity: SEVERITY.ERROR,
      category: "oauth",
      path,
      message: `${fieldName} ('${rawUrl}') contains leading or trailing whitespace`,
      details: { rawUrl, issue: "whitespace" },
    }));
  }
  if (ENCODED_SLASH_RE.test(rawUrl)) {
    findings.push(makeFinding({
      ruleId: "OAUTH-002",
      severity: SEVERITY.ERROR,
      category: "oauth",
      path,
      message: `${fieldName} ('${rawUrl}') contains percent-encoded slash (%2F/%2f)`,
      details: { rawUrl, issue: "encoded-slash" },
    }));
  }
  if (EXPLICIT_DEFAULT_PORT_RE.test(rawUrl.trim())) {
    findings.push(makeFinding({
      ruleId: "OAUTH-002",
      severity: SEVERITY.ERROR,
      category: "oauth",
      path,
      message: `${fieldName} ('${rawUrl}') includes non-canonical explicit default port (:443/:80)`,
      details: { rawUrl, issue: "explicit-default-port" },
    }));
  }
}


// RFC 3986 sections 3.1 and 3.2.2: scheme and host are case-insensitive.
// Lowercase only scheme and host; port, path, query, and fragment stay exact.
const RAW_URL_RE = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([\s\S]*)$/;

function normalizeSchemeHostCase(raw) {
  const m = typeof raw === "string" ? raw.match(RAW_URL_RE) : null;
  if (!m) return raw;
  const authority = m[2];
  const at = authority.lastIndexOf("@");
  const userinfo = at >= 0 ? authority.slice(0, at + 1) : "";
  const hostPort = at >= 0 ? authority.slice(at + 1) : authority;
  const colon = hostPort.startsWith("[") ? hostPort.indexOf("]:") + 1 : hostPort.lastIndexOf(":");
  const hasPort = colon > 0 && colon < hostPort.length;
  const host = (hasPort ? hostPort.slice(0, colon) : hostPort).toLowerCase();
  const port = hasPort ? hostPort.slice(colon) : "";
  return `${m[1].toLowerCase()}://${userinfo}${host}${port}${m[3]}`;
}

function compareResourceStrings(rawResource, expectedResource, { path, findings }) {
  if (typeof rawResource !== "string" || typeof expectedResource !== "string") return;
  if (rawResource === expectedResource) return;

  if (hasTrailingSlashDiff(normalizeSchemeHostCase(rawResource), normalizeSchemeHostCase(expectedResource))) {
    findings.push(makeFinding({
      ruleId: "OAUTH-002",
      severity: SEVERITY.ERROR,
      category: "oauth",
      path,
      message: `Trailing-slash mismatch between PRM resource ('${rawResource}') and expected resource ('${expectedResource}')`,
      details: { prmResource: rawResource, expectedResource, issue: "trailing-slash" },
    }));
    return;
  }

  // Exact comparison of raw parts: scheme and host case-insensitive, everything else exact.
  const normActual = normalizeSchemeHostCase(rawResource);
  const normExpected = normalizeSchemeHostCase(expectedResource);
  if (normActual === normExpected) return;

  const mActual = rawResource.match(RAW_URL_RE);
  const mExpected = expectedResource.match(RAW_URL_RE);
  if (!mActual || !mExpected) {
    findings.push(makeFinding({
      ruleId: "OAUTH-002",
      severity: SEVERITY.ERROR,
      category: "oauth",
      path,
      message: `PRM resource ('${rawResource}') does not match expected resource ('${expectedResource}')`,
      details: { prmResource: rawResource, expectedResource, issue: "mismatch" },
    }));
    return;
  }

  const nA = normalizeSchemeHostCase(`${mActual[1]}://${mActual[2]}`);
  const nE = normalizeSchemeHostCase(`${mExpected[1]}://${mExpected[2]}`);
  if (nA !== nE) {
    findings.push(makeFinding({
      ruleId: "OAUTH-002",
      severity: SEVERITY.ERROR,
      category: "oauth",
      path,
      message: `Scheme/host/port mismatch between PRM resource ('${rawResource}') and expected resource ('${expectedResource}')`,
      details: { prmResource: rawResource, expectedResource, issue: "origin-mismatch" },
    }));
    return;
  }

  if (mActual[3] !== mExpected[3]) {
    findings.push(makeFinding({
      ruleId: "OAUTH-002",
      severity: SEVERITY.ERROR,
      category: "oauth",
      path,
      message: `Path mismatch between PRM resource ('${rawResource}') and expected resource ('${expectedResource}')`,
      details: { prmResource: rawResource, expectedResource, actualPath: mActual[3], expectedPath: mExpected[3], issue: "path-mismatch" },
    }));
    return;
  }

  findings.push(makeFinding({
    ruleId: "OAUTH-002",
    severity: SEVERITY.ERROR,
    category: "oauth",
    path,
    message: `Exact string mismatch between PRM resource ('${rawResource}') and expected resource ('${expectedResource}')`,
    details: { prmResource: rawResource, expectedResource, issue: "raw-mismatch" },
  }));
}

function validateScopesArray(scopes, { path, label, findings, declaredScopes }) {
  if (!Array.isArray(scopes) || scopes.length === 0) {
    findings.push(makeFinding({
      ruleId: "OAUTH-003",
      severity: SEVERITY.ERROR,
      category: "oauth",
      path,
      message: `${label} 'scopes_supported' must be a non-empty array of non-empty scope strings`,
    }));
    return false;
  }

  let validCount = 0;
  scopes.forEach((s, idx) => {
    if (typeof s !== "string") {
      findings.push(makeFinding({
        ruleId: "OAUTH-003",
        severity: SEVERITY.ERROR,
        category: "oauth",
        path: `${path}/${idx}`,
        message: `${label} scopes_supported[${idx}] must be a non-empty string`,
      }));
      return;
    }
    const hasInvisible = INVISIBLE_CHAR_RE.test(s);
    const cleaned = cleanScopeValue(s);
    if (cleaned.length === 0) {
      findings.push(makeFinding({
        ruleId: "OAUTH-003",
        severity: SEVERITY.ERROR,
        category: "oauth",
        path: `${path}/${idx}`,
        message: `${label} scopes_supported[${idx}] is empty or contains only whitespace/invisible characters`,
      }));
      return;
    }
    if (hasInvisible) {
      findings.push(makeFinding({
        ruleId: "OAUTH-003",
        severity: SEVERITY.ERROR,
        category: "oauth",
        path: `${path}/${idx}`,
        message: `${label} scopes_supported[${idx}] contains zero-width or invisible Unicode format characters`,
      }));
      return;
    }
    if (hasLeadingOrTrailingWhitespace(s)) {
      findings.push(makeFinding({
        ruleId: "OAUTH-003",
        severity: SEVERITY.ERROR,
        category: "oauth",
        path: `${path}/${idx}`,
        message: `${label} scopes_supported[${idx}] ('${s}') contains leading or trailing whitespace`,
      }));
      return;
    }
    declaredScopes.add(cleaned);
    validCount++;
  });

  return validCount > 0;
}

export function checkOAuthMetadata(input, { filePath = "oauth.json", requiredScopes = [] } = {}) {
  const findings = [];
  if (!input || typeof input !== "object") {
    findings.push(makeFinding({
      ruleId: "OAUTH-001",
      severity: SEVERITY.ERROR,
      category: "oauth",
      path: filePath,
      message: "OAuth metadata input must be an object containing 'prm' and/or 'asMetadata'",
    }));
    return findings;
  }

  const prm = input.prm ?? input.protectedResourceMetadata ?? null;
  const asMeta = input.asMetadata ?? input.authorizationServerMetadata ?? null;
  const expectedResource = input.expected_resource ?? input.expectedResource ?? input.endpointUrl ?? input.resourceUrl ?? null;

  const docRequiredScopes = Array.isArray(input.required_scopes)
    ? input.required_scopes
    : (Array.isArray(input.requiredScopes) ? input.requiredScopes : []);
  const allRequiredScopes = [...new Set([...docRequiredScopes, ...requiredScopes].filter((s) => typeof s === "string" && s.trim().length > 0))];

  if (!prm && !asMeta) {
    findings.push(makeFinding({
      ruleId: "OAUTH-001",
      severity: SEVERITY.ERROR,
      category: "oauth",
      path: filePath,
      message: "Neither Protected Resource Metadata (prm) nor Authorization Server Metadata (asMetadata) was provided",
    }));
    return findings;
  }

  let sawNonEmptyScopes = false;
  const declaredScopes = new Set();

  if (prm) {
    if (typeof prm.resource !== "string" || prm.resource.trim().length === 0) {
      findings.push(makeFinding({
        ruleId: "OAUTH-001",
        severity: SEVERITY.ERROR,
        category: "oauth",
        path: `${filePath}#/prm/resource`,
        message: "PRM missing required 'resource' identifier",
      }));
    } else {
      checkRawUrlHygiene(prm.resource, {
        fieldName: "PRM 'resource'",
        path: `${filePath}#/prm/resource`,
        findings,
      });
      if (!isHttpsUrl(prm.resource)) {
        findings.push(makeFinding({
          ruleId: "OAUTH-004",
          severity: SEVERITY.ERROR,
          category: "oauth",
          path: `${filePath}#/prm/resource`,
          message: `PRM 'resource' must be an https:// URL, got '${prm.resource}'`,
        }));
      }
      if (expectedResource) {
        compareResourceStrings(prm.resource, expectedResource, {
          path: `${filePath}#/prm/resource`,
          findings,
        });
      }
    }

    if (!Array.isArray(prm.authorization_servers) || prm.authorization_servers.length === 0) {
      findings.push(makeFinding({
        ruleId: "OAUTH-001",
        severity: SEVERITY.ERROR,
        category: "oauth",
        path: `${filePath}#/prm/authorization_servers`,
        message: "PRM missing non-empty 'authorization_servers' array",
      }));
    } else {
      prm.authorization_servers.forEach((srv, idx) => {
        checkRawUrlHygiene(srv, {
          fieldName: `PRM authorization_servers[${idx}]`,
          path: `${filePath}#/prm/authorization_servers/${idx}`,
          findings,
        });
        if (!isHttpsUrl(srv)) {
          findings.push(makeFinding({
            ruleId: "OAUTH-004",
            severity: SEVERITY.ERROR,
            category: "oauth",
            path: `${filePath}#/prm/authorization_servers/${idx}`,
            message: `PRM authorization_servers[${idx}] must be an https:// URL, got '${srv}'`,
          }));
        }
        if (typeof srv === "string" && srv.endsWith("/")) {
          findings.push(makeFinding({
            ruleId: "OAUTH-002",
            severity: SEVERITY.ERROR,
            category: "oauth",
            path: `${filePath}#/prm/authorization_servers/${idx}`,
            message: `PRM authorization_servers[${idx}] ('${srv}') has a trailing slash; strict OAuth 2.1 parsers (ChatGPT/Mistral) fail issuer matching on trailing slashes`,
          }));
        }
      });
    }

    if (prm.scopes_supported !== undefined) {
      if (validateScopesArray(prm.scopes_supported, {
        path: `${filePath}#/prm/scopes_supported`,
        label: "PRM",
        findings,
        declaredScopes,
      })) {
        sawNonEmptyScopes = true;
      }
    }
  }

  if (asMeta) {
    if (typeof asMeta.issuer !== "string" || !isHttpsUrl(asMeta.issuer)) {
      findings.push(makeFinding({
        ruleId: "OAUTH-004",
        severity: SEVERITY.ERROR,
        category: "oauth",
        path: `${filePath}#/asMetadata/issuer`,
        message: `Authorization Server 'issuer' must be a valid https:// URL, got '${asMeta.issuer}'`,
      }));
    } else {
      checkRawUrlHygiene(asMeta.issuer, {
        fieldName: "Authorization Server 'issuer'",
        path: `${filePath}#/asMetadata/issuer`,
        findings,
      });
      if (asMeta.issuer.endsWith("/")) {
        findings.push(makeFinding({
          ruleId: "OAUTH-002",
          severity: SEVERITY.ERROR,
          category: "oauth",
          path: `${filePath}#/asMetadata/issuer`,
          message: `Authorization Server 'issuer' ('${asMeta.issuer}') ends with a trailing slash; strict OAuth 2.1 clients reject trailing-slash issuers`,
        }));
      }
    }

    if (prm && Array.isArray(prm.authorization_servers) && typeof asMeta.issuer === "string") {
      for (let i = 0; i < prm.authorization_servers.length; i++) {
        const srv = prm.authorization_servers[i];
        if (hasTrailingSlashDiff(normalizeSchemeHostCase(srv), normalizeSchemeHostCase(asMeta.issuer))) {
          findings.push(makeFinding({
            ruleId: "OAUTH-002",
            severity: SEVERITY.ERROR,
            category: "oauth",
            path: `${filePath}#/asMetadata/issuer`,
            message: `Trailing-slash mismatch between PRM authorization_servers[${i}] ('${srv}') and AS issuer ('${asMeta.issuer}')`,
            details: { authorizationServer: srv, issuer: asMeta.issuer },
          }));
        }
      }
    }

    for (const ep of ["authorization_endpoint", "token_endpoint"]) {
      if (typeof asMeta[ep] !== "string" || asMeta[ep].trim().length === 0) {
        findings.push(makeFinding({
          ruleId: "OAUTH-006",
          severity: SEVERITY.ERROR,
          category: "oauth",
          path: `${filePath}#/asMetadata/${ep}`,
          message: `Authorization Server metadata missing required '${ep}'`,
        }));
      } else if (!isHttpsUrl(asMeta[ep])) {
        findings.push(makeFinding({
          ruleId: "OAUTH-004",
          severity: SEVERITY.ERROR,
          category: "oauth",
          path: `${filePath}#/asMetadata/${ep}`,
          message: `Authorization Server '${ep}' must use https://, got '${asMeta[ep]}'`,
        }));
      }
    }

    if (!Array.isArray(asMeta.code_challenge_methods_supported) || !asMeta.code_challenge_methods_supported.includes("S256")) {
      findings.push(makeFinding({
        ruleId: "OAUTH-005",
        severity: SEVERITY.ERROR,
        category: "oauth",
        path: `${filePath}#/asMetadata/code_challenge_methods_supported`,
        message: "OAuth 2.1 requires PKCE 'S256' in code_challenge_methods_supported",
      }));
    }

    if (typeof asMeta.registration_endpoint !== "string" || asMeta.registration_endpoint.trim().length === 0) {
      findings.push(makeFinding({
        ruleId: "OAUTH-007",
        severity: SEVERITY.ERROR,
        category: "oauth",
        path: `${filePath}#/asMetadata/registration_endpoint`,
        message: "Authorization Server metadata missing 'registration_endpoint' for Dynamic Client Registration (DCR)",
      }));
    } else if (!isHttpsUrl(asMeta.registration_endpoint)) {
      findings.push(makeFinding({
        ruleId: "OAUTH-004",
        severity: SEVERITY.ERROR,
        category: "oauth",
        path: `${filePath}#/asMetadata/registration_endpoint`,
        message: `Authorization Server 'registration_endpoint' must use https://, got '${asMeta.registration_endpoint}'`,
      }));
    }

    if (asMeta.scopes_supported !== undefined) {
      if (validateScopesArray(asMeta.scopes_supported, {
        path: `${filePath}#/asMetadata/scopes_supported`,
        label: "Authorization Server",
        findings,
        declaredScopes,
      })) {
        sawNonEmptyScopes = true;
      }
    }
  }

  if (!sawNonEmptyScopes && !findings.some((f) => f.ruleId === "OAUTH-003")) {
    findings.push(makeFinding({
      ruleId: "OAUTH-003",
      severity: SEVERITY.ERROR,
      category: "oauth",
      path: filePath,
      message: "Missing 'scopes_supported' in both PRM and Authorization Server metadata",
    }));
  }

  for (const reqScope of allRequiredScopes) {
    if (!declaredScopes.has(reqScope)) {
      findings.push(makeFinding({
        ruleId: "OAUTH-003",
        severity: SEVERITY.ERROR,
        category: "oauth",
        path: `${filePath}#/scopes_supported`,
        message: `Missing required scope '${reqScope}' in scopes_supported`,
        details: { missingScope: reqScope, declaredScopes: [...declaredScopes] },
      }));
    }
  }

  return findings;
}
