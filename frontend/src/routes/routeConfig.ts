import { Role, RoleDefinition } from '@/types';

export function getRoleDefaultHome(role: Role | undefined, roleDefinitions: RoleDefinition[]): string {
  if (!role) return '/';
  const found = roleDefinitions.find((r) => r.role === role);
  return found?.defaultHome || '/';
}
