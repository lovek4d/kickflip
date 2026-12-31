// The words of the line a resume writes (hub-lines.mjs builder-rerun).
import path from 'node:path';

// Why a build resumed, from its rerun mark (build-resume.mjs markRerun): from, who or what sent it back; hit, what its
// land or check hit, by the refusal's own fields (checks.mjs landRefusal), files by name; text, the mark's words, for one
// that keeps none.
export const resumedWhy = ({ from, hit, text }, run = from === 'land' ? 'merge' : from) => (from === 'orchestrator' ? 'sent back by the orchestrator'
  : hit?.files ? `its ${run} conflicts with ${hit.base} in ${hit.files.map((f) => path.basename(f)).join(', ')}`
    : hit?.tests ? `its ${run} failed on ${hit.tests.length} test${hit.tests.length === 1 ? '' : 's'}: ${hit.tests.join('; ')}`
      : hit?.error ? `its ${run} failed: ${hit.error}` : text);
