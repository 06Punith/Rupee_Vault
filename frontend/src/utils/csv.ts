import { Role } from '@/types';

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportToCsv(filename: string, rows: Array<Record<string, unknown>>): void {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => headers.map((h) => escapeCsvCell(row[h])).join(',')),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function parseCsvUsers(
  csvText: string,
  allowedRoles: Role[] = [],
  defaultDepartment = ''
): Array<{ name: string; email: string; role: Role; department: string }> {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (!lines.length) return [];

  const startIndex = lines[0].toLowerCase().startsWith('name,') ? 1 : 0;
  const defaultRole: Role = allowedRoles.includes('employee') ? 'employee' : allowedRoles[0] || 'employee';
  return lines
    .slice(startIndex)
    .map((line) => {
      const [name = '', email = '', rawRole = defaultRole, department = defaultDepartment] = line
        .split(',')
        .map((s) => s.trim());
      const role: Role = allowedRoles.includes(rawRole as Role) ? (rawRole as Role) : defaultRole;
      return { name, email, role, department };
    })
    .filter((row) => Boolean(row.name) && Boolean(row.email));
}
