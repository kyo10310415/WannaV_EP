const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const JST_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/;

function legacyToolsEnabled(now = Date.now()) {
  const value = process.env.TOOLS_LEGACY_END_AT?.trim();
  if (!value) return true;
  if (!JST_TIMESTAMP.test(value)) return false;

  const cutoff = Date.parse(value);
  if (!Number.isFinite(cutoff)) return false;
  const localTime = new Date(cutoff + JST_OFFSET_MS).toISOString().slice(0, 19);
  return localTime === value.slice(0, 19) && now < cutoff;
}

module.exports = { legacyToolsEnabled };
