// Multipart forms send every value as a string; these helpers convert
// values to the right type before validation runs.

export const toStringArray = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null) return undefined;
  const list = Array.isArray(value) ? value : String(value).split(',');
  return list.map((v) => String(v).trim()).filter(Boolean);
};

// "true" / "false" -> boolean
export const toBoolean = ({ value }: { value: unknown }) => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
};

// Trim strings so whitespace-only input fails @IsNotEmpty.
export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// Emails are compared case-insensitively, so store and look them up in lower case.
export const toLowerTrim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;