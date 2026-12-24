export const SEVERITY = Object.freeze({
  ERROR: "error",
  WARNING: "warning",
  INFO: "info",
});

export const EXIT_CODES = Object.freeze({
  PASS: 0,
  FAIL: 1,
  USAGE_ERROR: 2,
});

export function makeFinding({ ruleId, severity = SEVERITY.ERROR, category, message, path = "", details = undefined }) {
  const f = { ruleId, severity, category, message };
  if (path) f.path = path;
  if (details !== undefined) f.details = details;
  return f;
}

export function summarizeFindings(findings, { failOnWarn = false } = {}) {
  let errors = 0;
  let warnings = 0;
  let infos = 0;
  for (const f of findings) {
    if (f.severity === SEVERITY.ERROR) errors++;
    else if (f.severity === SEVERITY.WARNING) warnings++;
    else infos++;
  }
  const passed = errors === 0 && (!failOnWarn || warnings === 0);
  return {
    passed,
    errors,
    warnings,
    infos,
    total: findings.length,
    exitCode: passed ? EXIT_CODES.PASS : EXIT_CODES.FAIL,
  };
}
