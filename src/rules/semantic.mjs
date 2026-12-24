import { makeFinding, SEVERITY } from "../types.mjs";

const CURRENCY_TOKENS = new Set(["USD", "USDC", "XNO", "SATS", "BTC", "ETH", "EUR", "GBP", "CENTS", "DOLLARS"]);
const UNIT_SUFFIX_MAP = [
  { suffix: "_cents", unit: "cents" },
  { suffix: "cents", unit: "cents" },
  { suffix: "_ms", unit: "milliseconds" },
  { suffix: "_millis", unit: "milliseconds" },
  { suffix: "_sec", unit: "seconds" },
  { suffix: "_seconds", unit: "seconds" },
  { suffix: "_millions", unit: "millions" },
  { suffix: "_thousands", unit: "thousands" },
  { suffix: "_usd", unit: "USD" },
  { suffix: "_usdc", unit: "USDC" },
  { suffix: "_xno", unit: "XNO" },
  { suffix: "_sats", unit: "sats" },
];

const SYNONYM_GROUPS = [
  ["revenue", "total_revenue", "total_revenue_usd", "sales", "gross_revenue", "net_revenue"],
  ["price", "amount", "cost", "amount_cents", "price_cents", "unit_price", "total_price"],
  ["cik", "company_cik", "entity_cik", "sec_cik", "issuer_cik"],
  ["ticker", "symbol", "stock_ticker", "trading_symbol"],
  ["balance", "available_balance", "current_balance", "account_balance"],
  ["expires_at", "expiresat", "valid_until", "validuntil", "expiration", "quote_expires_at"],
  ["currency", "asset", "denomination", "unit", "currency_code"],
];

function getByPath(obj, dotPath) {
  if (!obj || typeof obj !== "object" || !dotPath) return undefined;
  const parts = String(dotPath).split(".");
  let cur = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = cur[part];
  }
  return cur;
}

function collectLeafEntries(obj, prefix = "", out = []) {
  if (!obj || typeof obj !== "object") return out;
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => collectLeafEntries(item, `${prefix}[${idx}]`, out));
    return out;
  }
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    out.push({ key: k, path, value: v });
    if (v && typeof v === "object") {
      collectLeafEntries(v, path, out);
    }
  }
  return out;
}


const KNOWN_CIK_ENTITIES = Object.freeze({
  "0000320193": ["apple", "aapl"],
  "0000789019": ["microsoft", "msft"],
  "0001018724": ["amazon", "amzn"],
  "0001652044": ["alphabet", "google", "googl", "goog"],
  "0001045810": ["nvidia", "nvda"],
  "0001326801": ["meta", "facebook"],
  "0001318605": ["tesla", "tsla"],
});

const CORP_SUFFIX_RE = /\b(inc|incorporated|corp|corporation|llc|ltd|limited|plc|co|company|holdings|group)\b/gi;

function normalizeEntityName(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(CORP_SUFFIX_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function entityNamesMatch(a, b) {
  const na = normalizeEntityName(a);
  const nb = normalizeEntityName(b);
  if (!na || !nb) return false;
  return na === nb || na.includes(nb) || nb.includes(na);
}

export function normalizeCik(value) {
  if (value === null || value === undefined) return null;
  const digits = String(value).replace(/\D/g, "");
  if (!digits) return null;
  return digits.padStart(10, "0");
}

function findFirstValue(actual, explicitPath, candidateKeys) {
  if (explicitPath) {
    const v = getByPath(actual, explicitPath);
    if (v !== undefined) return { path: explicitPath, value: v };
  }
  const entries = collectLeafEntries(actual);
  for (const key of candidateKeys) {
    const lower = key.toLowerCase();
    const hit = entries.find((e) => e.key.toLowerCase() === lower && e.value !== null && e.value !== undefined && typeof e.value !== "object");
    if (hit) return { path: hit.path, value: hit.value };
  }
  return null;
}

function normalizeTokenSet(name) {
  return new Set(
    String(name)
      .replace(/([a-z])([A-Z])/g, "$1_$2")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
  );
}

function findRenamedCandidates(missingField, actualEntries) {
  const leaf = missingField.split(".").pop();
  const leafLower = leaf.toLowerCase();
  const targetTokens = normalizeTokenSet(leaf);
  const synGroup = SYNONYM_GROUPS.find((g) => g.includes(leafLower));
  const candidates = [];

  for (const entry of actualEntries) {
    const kLower = entry.key.toLowerCase();
    if (kLower === leafLower) continue;
    let matched = false;
    if (synGroup && synGroup.includes(kLower)) matched = true;
    else if (kLower.includes(leafLower) || leafLower.includes(kLower)) matched = true;
    else {
      const entryTokens = normalizeTokenSet(entry.key);
      let overlap = 0;
      for (const t of targetTokens) {
        if (entryTokens.has(t)) overlap++;
      }
      if (overlap > 0 && overlap / Math.max(targetTokens.size, 1) >= 0.5) matched = true;
    }
    if (matched) candidates.push(entry.path);
  }
  return [...new Set(candidates)];
}

function parseTimestampMs(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    // Heuristic: < 1e12 is epoch seconds, >= 1e12 is epoch milliseconds
    return raw < 1e12 ? raw * 1000 : raw;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      return num < 1e12 ? num * 1000 : num;
    }
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function normalizeUnit(u) {
  if (typeof u !== "string") return "";
  const raw = u.trim();
  const upper = raw.toUpperCase();
  if (CURRENCY_TOKENS.has(upper)) {
    if (upper === "SATS") return "sats";
    if (upper === "CENTS") return "cents";
    if (upper === "DOLLARS") return "dollars";
    return upper;
  }
  const lower = raw.toLowerCase();
  if (lower === "ms" || lower === "millis") return "milliseconds";
  if (lower === "s" || lower === "sec" || lower === "secs") return "seconds";
  return lower;
}

export function checkSemanticCase(testCase, { filePath = "semantic.json", index = 0 } = {}) {
  const findings = [];
  if (!testCase || typeof testCase !== "object") {
    findings.push(makeFinding({
      ruleId: "SEM-000",
      severity: SEVERITY.ERROR,
      category: "semantic",
      path: `${filePath}#/cases/${index}`,
      message: "Semantic check case must be an object",
    }));
    return findings;
  }

  const id = testCase.id || `case-${index + 1}`;
  const base = `${filePath}#/cases/${id}`;
  const httpStatus = testCase.httpStatus ?? testCase.status ?? 200;
  const expected = testCase.expected || {};
  const actual = testCase.actual ?? testCase.response ?? testCase.body;

  if (!actual || typeof actual !== "object") {
    findings.push(makeFinding({
      ruleId: "SEM-000",
      severity: SEVERITY.ERROR,
      category: "semantic",
      path: base,
      message: `Case '${id}' (HTTP ${httpStatus}) has non-object actual payload`,
    }));
    return findings;
  }

  const entries = collectLeafEntries(actual);

  // 1. Wrong company CIK / Entity swap (SEM-001)
  if (expected.cik !== undefined) {
    const expectedCik = normalizeCik(expected.cik);
    const found = findFirstValue(actual, expected.cikPath, ["cik", "company_cik", "entity_cik", "sec_cik", "issuer_cik"]);
    if (!found) {
      findings.push(makeFinding({
        ruleId: "SEM-001",
        severity: SEVERITY.ERROR,
        category: "semantic-entity",
        path: base,
        message: `HTTP ${httpStatus} silent entity failure in '${id}': expected CIK ${expectedCik} not found in payload`,
        details: { expectedCik, actualCik: null },
      }));
    } else {
      const actualCik = normalizeCik(found.value);
      if (actualCik !== expectedCik) {
        findings.push(makeFinding({
          ruleId: "SEM-001",
          severity: SEVERITY.ERROR,
          category: "semantic-entity",
          path: `${base}/${found.path}`,
          message: `HTTP ${httpStatus} wrong company CIK in '${id}': expected ${expectedCik}, received ${actualCik} (raw: '${found.value}')`,
          details: { expectedCik, actualCik, field: found.path },
        }));
      }
    }
  }

  if (expected.ticker !== undefined) {
    const expTicker = String(expected.ticker).trim().toUpperCase();
    const found = findFirstValue(actual, expected.tickerPath, ["ticker", "symbol", "stock_ticker", "trading_symbol"]);
    if (!found || String(found.value).trim().toUpperCase() !== expTicker) {
      findings.push(makeFinding({
        ruleId: "SEM-001",
        severity: SEVERITY.ERROR,
        category: "semantic-entity",
        path: found ? `${base}/${found.path}` : base,
        message: `HTTP ${httpStatus} entity ticker mismatch in '${id}': expected '${expTicker}', received '${found ? found.value : "missing"}'`,
        details: { expectedTicker: expTicker, actualTicker: found?.value ?? null },
      }));
    }
  }

  const expectedEntityNameRaw = expected.entityName ?? expected.entity_name ?? expected.companyName ?? expected.company_name;
  const entityNamePath = expected.entityNamePath ?? expected.entity_name_path ?? null;
  const actualEntityFound = findFirstValue(actual, entityNamePath, ["entity_name", "entityName", "company_name", "companyName", "name", "company", "issuer"]);

  if (expectedEntityNameRaw !== undefined) {
    const actualNameStr = actualEntityFound ? String(actualEntityFound.value) : "";
    if (!actualEntityFound || !entityNamesMatch(String(expectedEntityNameRaw), actualNameStr)) {
      findings.push(makeFinding({
        ruleId: "SEM-001",
        severity: SEVERITY.ERROR,
        category: "semantic-entity",
        path: actualEntityFound ? `${base}/${actualEntityFound.path}` : base,
        message: `HTTP ${httpStatus} entity name mismatch in '${id}': expected '${expectedEntityNameRaw}', received '${actualEntityFound ? actualEntityFound.value : "missing"}'`,
        details: { expectedEntityName: expectedEntityNameRaw, actualEntityName: actualEntityFound?.value ?? null },
      }));
    }
  }

  // Cross-check payload CIK against known SEC entity names (catches internal CIK-vs-entityName contradiction)
  const payloadCikFound = findFirstValue(actual, expected.cikPath, ["cik", "company_cik", "entity_cik", "sec_cik", "issuer_cik"]);
  if (payloadCikFound) {
    const normPayloadCik = normalizeCik(payloadCikFound.value);
    const knownKeywords = normPayloadCik ? KNOWN_CIK_ENTITIES[normPayloadCik] : null;
    if (knownKeywords) {
      if (actualEntityFound) {
        const normActual = normalizeEntityName(String(actualEntityFound.value));
        const matchesKnown = knownKeywords.some((kw) => normActual.includes(kw));
        if (!matchesKnown) {
          findings.push(makeFinding({
            ruleId: "SEM-001",
            severity: SEVERITY.ERROR,
            category: "semantic-entity",
            path: `${base}/${payloadCikFound.path}`,
            message: `HTTP ${httpStatus} CIK-vs-entity contradiction in '${id}': CIK ${normPayloadCik} belongs to ${knownKeywords[0]}, not '${actualEntityFound.value}'`,
            details: { actualCik: normPayloadCik, expectedCanonicalEntity: knownKeywords[0], actualEntityName: actualEntityFound.value },
          }));
        }
      }
      if (expectedEntityNameRaw !== undefined) {
        const normExpected = normalizeEntityName(String(expectedEntityNameRaw));
        const expectedMatchesKnown = knownKeywords.some((kw) => normExpected.includes(kw));
        if (!expectedMatchesKnown && !findings.some((f) => f.ruleId === "SEM-001" && f.path.startsWith(base) && f.message.includes(normPayloadCik))) {
          findings.push(makeFinding({
            ruleId: "SEM-001",
            severity: SEVERITY.ERROR,
            category: "semantic-entity",
            path: `${base}/${payloadCikFound.path}`,
            message: `HTTP ${httpStatus} CIK-vs-expected-entity mismatch in '${id}': expected '${expectedEntityNameRaw}', but payload CIK ${normPayloadCik} belongs to ${knownKeywords[0]}`,
            details: { actualCik: normPayloadCik, expectedEntityName: expectedEntityNameRaw, canonicalCikEntity: knownKeywords[0] },
          }));
        }
      }
    }
  }

  // 2. Renamed fields (SEM-002)
  if (Array.isArray(expected.requiredFields)) {
    for (const fieldPath of expected.requiredFields) {
      const val = getByPath(actual, fieldPath);
      if (val === undefined) {
        const candidates = findRenamedCandidates(fieldPath, entries);
        const hint = candidates.length > 0
          ? `; likely renamed field(s) present: ${candidates.join(", ")}`
          : "";
        findings.push(makeFinding({
          ruleId: "SEM-002",
          severity: SEVERITY.ERROR,
          category: "semantic-schema",
          path: `${base}/${fieldPath}`,
          message: `HTTP ${httpStatus} silent field drift in '${id}': expected field '${fieldPath}' is missing${hint}`,
          details: { missingField: fieldPath, renamedCandidates: candidates },
        }));
      }
    }
  }

  // 3. Unit drift (SEM-003)
  if (expected.currency !== undefined) {
    const expCurr = normalizeUnit(expected.currency);
    const found = findFirstValue(actual, expected.currencyPath, ["currency", "asset", "denomination", "currency_code"]);
    if (!found) {
      findings.push(makeFinding({
        ruleId: "SEM-003",
        severity: SEVERITY.ERROR,
        category: "semantic-unit",
        path: base,
        message: `HTTP ${httpStatus} unit/currency drift in '${id}': expected currency '${expCurr}' not declared in payload`,
      }));
    } else {
      const actCurr = normalizeUnit(String(found.value));
      if (actCurr !== expCurr) {
        findings.push(makeFinding({
          ruleId: "SEM-003",
          severity: SEVERITY.ERROR,
          category: "semantic-unit",
          path: `${base}/${found.path}`,
          message: `HTTP ${httpStatus} currency/asset drift in '${id}': expected '${expCurr}', received '${actCurr}' (keep USD, USDC, XNO, and sats strictly separate)`,
          details: { expectedCurrency: expCurr, actualCurrency: actCurr },
        }));
      }
    }
  }

  if (expected.unit !== undefined) {
    const expUnit = normalizeUnit(expected.unit);
    const found = findFirstValue(actual, expected.unitPath, ["unit", "units", "scale", "denomination"]);
    if (found) {
      const actUnit = normalizeUnit(String(found.value));
      if (actUnit !== expUnit) {
        findings.push(makeFinding({
          ruleId: "SEM-003",
          severity: SEVERITY.ERROR,
          category: "semantic-unit",
          path: `${base}/${found.path}`,
          message: `HTTP ${httpStatus} unit drift in '${id}': expected unit '${expUnit}', received '${actUnit}'`,
          details: { expectedUnit: expUnit, actualUnit: actUnit },
        }));
      }
    } else {
      // Check key suffixes for implicit unit drift (e.g., expected dollars/USD, got amount_cents; expected seconds, got timeout_ms)
      for (const entry of entries) {
        const lower = entry.key.toLowerCase();
        for (const { suffix, unit } of UNIT_SUFFIX_MAP) {
          if (lower.endsWith(suffix) && normalizeUnit(unit) !== expUnit) {
            const conflictPairs = [
              ["USD", "cents"], ["dollars", "cents"], ["cents", "USD"], ["cents", "dollars"],
              ["seconds", "milliseconds"], ["milliseconds", "seconds"],
              ["raw", "millions"], ["millions", "raw"], ["USD", "USDC"], ["USD", "XNO"], ["USD", "sats"],
            ];
            const isConflict = conflictPairs.some(([a, b]) => normalizeUnit(a) === expUnit && normalizeUnit(b) === normalizeUnit(unit));
            if (isConflict) {
              findings.push(makeFinding({
                ruleId: "SEM-003",
                severity: SEVERITY.ERROR,
                category: "semantic-unit",
                path: `${base}/${entry.path}`,
                message: `HTTP ${httpStatus} implicit unit drift in '${id}': expected '${expUnit}', but payload key '${entry.path}' implies '${unit}'`,
                details: { expectedUnit: expUnit, impliedUnit: unit, field: entry.path },
              }));
            }
          }
        }
      }
    }
  }

  if (expected.valuePath !== undefined) {
    const rawVal = getByPath(actual, expected.valuePath);
    const numVal = typeof rawVal === "number" ? rawVal : (typeof rawVal === "string" && rawVal.trim() !== "" ? Number(rawVal) : NaN);
    if (!Number.isFinite(numVal)) {
      findings.push(makeFinding({
        ruleId: "SEM-003",
        severity: SEVERITY.ERROR,
        category: "semantic-unit",
        path: `${base}/${expected.valuePath}`,
        message: `HTTP ${httpStatus} numeric contract failure in '${id}': '${expected.valuePath}' is not a finite number`,
      }));
    } else {
      if (typeof expected.minValue === "number" && numVal < expected.minValue) {
        findings.push(makeFinding({
          ruleId: "SEM-003",
          severity: SEVERITY.ERROR,
          category: "semantic-unit",
          path: `${base}/${expected.valuePath}`,
          message: `HTTP ${httpStatus} magnitude/unit drift in '${id}': '${expected.valuePath}'=${numVal} is below expected minimum ${expected.minValue}`,
          details: { value: numVal, minValue: expected.minValue },
        }));
      }
      if (typeof expected.maxValue === "number" && numVal > expected.maxValue) {
        findings.push(makeFinding({
          ruleId: "SEM-003",
          severity: SEVERITY.ERROR,
          category: "semantic-unit",
          path: `${base}/${expected.valuePath}`,
          message: `HTTP ${httpStatus} magnitude/unit drift in '${id}': '${expected.valuePath}'=${numVal} exceeds expected maximum ${expected.maxValue}`,
          details: { value: numVal, maxValue: expected.maxValue },
        }));
      }
      if (typeof expected.referenceValue === "number" && expected.referenceValue > 0) {
        const maxRatio = typeof expected.maxRatio === "number" ? expected.maxRatio : 5;
        const ratio = numVal / expected.referenceValue;
        if (ratio > maxRatio || ratio < 1 / maxRatio) {
          findings.push(makeFinding({
            ruleId: "SEM-003",
            severity: SEVERITY.ERROR,
            category: "semantic-unit",
            path: `${base}/${expected.valuePath}`,
            message: `HTTP ${httpStatus} order-of-magnitude unit drift in '${id}': '${expected.valuePath}'=${numVal} deviates ${ratio.toFixed(2)}x from reference ${expected.referenceValue}`,
            details: { value: numVal, referenceValue: expected.referenceValue, ratio },
          }));
        }
      }
    }
  }

  // 4. Stale 402 quote (SEM-004)
  const checkQuote = expected.check402Quote === true || httpStatus === 402 || expected.maxQuoteAgeSec !== undefined || expected.quoteCurrency !== undefined || expected.maxQuoteAmount !== undefined;
  if (checkQuote) {
    const nowMs = parseTimestampMs(testCase.now) ?? Date.now();
    const expFound = findFirstValue(actual, expected.expiresAtPath, ["expires_at", "expiresAt", "valid_until", "validUntil", "quote_expires_at", "expiration"]);
    const createdFound = findFirstValue(actual, expected.quotedAtPath, ["quoted_at", "quotedAt", "created_at", "createdAt", "timestamp"]);
    const timeoutFound = findFirstValue(actual, null, ["maxTimeoutSeconds", "ttl_seconds", "ttlSeconds"]);

    let expiresMs = expFound ? parseTimestampMs(expFound.value) : null;
    const createdMs = createdFound ? parseTimestampMs(createdFound.value) : null;

    if (expiresMs === null && createdMs !== null && timeoutFound && Number.isFinite(Number(timeoutFound.value))) {
      expiresMs = createdMs + Number(timeoutFound.value) * 1000;
    }

    if (expiresMs !== null && expiresMs <= nowMs) {
      const staleSec = Math.round((nowMs - expiresMs) / 1000);
      findings.push(makeFinding({
        ruleId: "SEM-004",
        severity: SEVERITY.ERROR,
        category: "semantic-402",
        path: expFound ? `${base}/${expFound.path}` : base,
        message: `Stale 402 payment quote in '${id}' (HTTP ${httpStatus}): quote expired ${staleSec}s ago`,
        details: { expiresMs, nowMs, staleSeconds: staleSec },
      }));
    } else if (expiresMs === null && expected.check402Quote === true) {
      findings.push(makeFinding({
        ruleId: "SEM-004",
        severity: SEVERITY.ERROR,
        category: "semantic-402",
        path: base,
        message: `402 payment quote in '${id}' is missing an expiration timestamp ('expires_at' / 'valid_until')`,
      }));
    }

    if (typeof expected.maxQuoteAgeSec === "number" && createdMs !== null) {
      const ageSec = (nowMs - createdMs) / 1000;
      if (ageSec > expected.maxQuoteAgeSec) {
        findings.push(makeFinding({
          ruleId: "SEM-004",
          severity: SEVERITY.ERROR,
          category: "semantic-402",
          path: createdFound ? `${base}/${createdFound.path}` : base,
          message: `Stale 402 quote in '${id}': quote age ${Math.round(ageSec)}s exceeds maxQuoteAgeSec (${expected.maxQuoteAgeSec}s)`,
          details: { ageSec, maxQuoteAgeSec: expected.maxQuoteAgeSec },
        }));
      }
    }

    if (expected.quoteCurrency !== undefined) {
      const expCurr = normalizeUnit(expected.quoteCurrency);
      const qCurr = findFirstValue(actual, expected.quoteCurrencyPath, ["currency", "asset", "token"]);
      if (!qCurr || normalizeUnit(String(qCurr.value)) !== expCurr) {
        findings.push(makeFinding({
          ruleId: "SEM-004",
          severity: SEVERITY.ERROR,
          category: "semantic-402",
          path: qCurr ? `${base}/${qCurr.path}` : base,
          message: `402 quote currency mismatch in '${id}': expected '${expCurr}', received '${qCurr ? qCurr.value : "missing"}'`,
        }));
      }
    }

    if (typeof expected.maxQuoteAmount === "number") {
      const qAmt = findFirstValue(actual, expected.quoteAmountPath, ["amount", "price", "maxAmountRequired", "total"]);
      const numAmt = qAmt ? Number(qAmt.value) : NaN;
      if (!Number.isFinite(numAmt) || numAmt > expected.maxQuoteAmount) {
        findings.push(makeFinding({
          ruleId: "SEM-004",
          severity: SEVERITY.ERROR,
          category: "semantic-402",
          path: qAmt ? `${base}/${qAmt.path}` : base,
          message: `402 quote amount violation in '${id}': received ${qAmt ? qAmt.value : "missing"} (max allowed ${expected.maxQuoteAmount})`,
          details: { actualAmount: numAmt, maxQuoteAmount: expected.maxQuoteAmount },
        }));
      }
    }
  }

  return findings;
}

export function checkSemanticSpec(input, { filePath = "semantic.json" } = {}) {
  if (!input || typeof input !== "object") {
    return [makeFinding({
      ruleId: "SEM-000",
      severity: SEVERITY.ERROR,
      category: "semantic",
      path: filePath,
      message: "Semantic spec must be a JSON object or array of cases",
    })];
  }
  const cases = Array.isArray(input) ? input : (Array.isArray(input.cases) ? input.cases : [input]);
  const findings = [];
  cases.forEach((c, idx) => {
    findings.push(...checkSemanticCase(c, { filePath, index: idx }));
  });
  return findings;
}
