// Form multipart mengirim semua nilai sebagai string.
// Helper ini mengubahnya ke tipe yang benar sebelum divalidasi.

// "Proyektor, AC" atau ['Proyektor', 'AC'] menjadi ['Proyektor', 'AC']
export const toStringArray = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null) return undefined;
  const list = Array.isArray(value) ? value : String(value).split(',');
  return list.map((v) => String(v).trim()).filter(Boolean);
};

// "true" / "false" menjadi boolean
export const toBoolean = ({ value }: { value: unknown }) => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
};