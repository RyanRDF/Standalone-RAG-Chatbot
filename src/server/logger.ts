type LogLevel = 'info' | 'warn' | 'error';

export function log(level: LogLevel, event: string, fields: Record<string, unknown> = {}) {
  const sanitized = redact(fields) as Record<string, unknown>;
  const record = JSON.stringify({ timestamp: new Date().toISOString(), level, event, ...sanitized });
  if (level === 'error') console.error(record);
  else if (level === 'warn') console.warn(record);
  else console.info(record);
}

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [
    key,
    /authorization|cookie|password|token|secret|api.?key/i.test(key) ? '[REDACTED]' : redact(item),
  ]));
}
