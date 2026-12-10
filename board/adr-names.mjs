// An ADR is named by the minute it was written, docs/adr/YYYY-MM-DD-HHMM-<slug>.md, so parallel builds never take the
// same name. A land refuses a branch adding one named with a number instead (0181-<slug>.md).
import { fail } from './checks.mjs';

// added: the files the branch adds under docs/adr.
export function refuseNumberedAdr(added) {
  const numbered = added.find((f) => /^docs\/adr\/\d{4}-(?!\d{2}-\d{2}-\d{4}-)/.test(f));
  if (numbered) fail(`land: ${numbered} is named with a number; name it docs/adr/YYYY-MM-DD-HHMM-${numbered.replace(/^docs\/adr\/\d{4}-/, '')}, the time you wrote it, and land again`);
}
