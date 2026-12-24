// `kickflip audit [--settings]`: the hub's audit read back, or every change of its settings, however old.
import { auditLines, hubAudit, readAudit, settingLines } from '../shared/audit.mjs';
import { readSettingLines } from '../shared/setting-audit.mjs';

export const hubAuditText = (settings) => (settings ? settingLines(readSettingLines(hubAudit())) : auditLines(readAudit(hubAudit()))).join('\n');
