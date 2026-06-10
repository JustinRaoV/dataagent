interface RolePermission {
  allowedDomains: string[];
  allowedTables: string[];
  deniedTables: string[];
  hasGeoRaw: boolean;
}

const ROLE_PERMISSIONS: Record<string, RolePermission> = {
  default: {
    allowedDomains: ['driving', 'parking', 'obstacle', 'derived'],
    allowedTables: ['*'],
    deniedTables: ['drive_sec_telemetry', 'parking_sec_telemetry', 'obstacle_frame'],
    hasGeoRaw: false,
  },
  ops: {
    allowedDomains: ['driving', 'parking', 'obstacle', 'derived'],
    allowedTables: ['*'],
    deniedTables: [],
    hasGeoRaw: false,
  },
  algorithm: {
    allowedDomains: ['driving', 'parking', 'obstacle', 'derived'],
    allowedTables: ['*'],
    deniedTables: [],
    hasGeoRaw: true,
  },
  admin: {
    allowedDomains: ['driving', 'parking', 'obstacle', 'derived'],
    allowedTables: ['*'],
    deniedTables: [],
    hasGeoRaw: true,
  },
};

export function getPermission(role: string): RolePermission {
  return ROLE_PERMISSIONS[role] ?? ROLE_PERMISSIONS['default']!;
}

export function canAccessDomain(role: string, domain: string): boolean {
  const perm = getPermission(role);
  return perm.allowedDomains.includes(domain);
}

export function canAccessTable(role: string, tableName: string): boolean {
  const perm = getPermission(role);
  if (perm.deniedTables.includes(tableName)) return false;
  return perm.allowedTables.includes('*') || perm.allowedTables.includes(tableName);
}

export function hasGeoRawAccess(role: string): boolean {
  return getPermission(role).hasGeoRaw;
}

export function filterDomains(role: string, domains: string[]): string[] {
  return domains.filter((d) => canAccessDomain(role, d));
}

export function filterTables(role: string, tables: string[]): string[] {
  return tables.filter((t) => canAccessTable(role, t));
}
