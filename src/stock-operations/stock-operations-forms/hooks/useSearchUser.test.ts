import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useConfig } from '@openmrs/esm-framework';
import { type ConfigObject } from '../../../config-schema';
import { useUsers } from '../../../stock-lookups/stock-lookups.resource';
import useSearchUser from './useSearchUser';

vi.mock('../../../stock-lookups/stock-lookups.resource', () => ({ useUsers: vi.fn() }));

const mockUseConfig = vi.mocked(useConfig<ConfigObject>);

const users = [
  { uuid: 'admin', display: 'admin', roles: [{ display: 'System Developer' }] },
  { uuid: 'daemon', display: 'daemon', roles: [{ display: 'system developer' }] },
  { uuid: 'integration', display: 'integration', roles: [{ role: 'Integration Account' }] },
  { uuid: 'clerk', display: 'clerk', roles: [{ display: 'Inventory Clerk' }] },
  { uuid: 'no-roles', display: 'no-roles' },
];

describe('useSearchUser', () => {
  beforeEach(() => {
    vi.mocked(useUsers).mockReturnValue({
      items: { results: users },
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useUsers>);
  });

  it('lists every user when no role is excluded', () => {
    mockUseConfig.mockReturnValue({ responsiblePersonExcludedRoles: [] } as ConfigObject);

    const { result } = renderHook(() => useSearchUser());

    expect(result.current.userList).toHaveLength(5);
  });

  it('leaves out users holding an excluded role, whatever the case of its name', () => {
    mockUseConfig.mockReturnValue({
      responsiblePersonExcludedRoles: ['System Developer', 'integration account'],
    } as ConfigObject);

    const { result } = renderHook(() => useSearchUser());

    expect(result.current.userList.map((user) => user.uuid)).toEqual(['clerk', 'no-roles']);
  });
});
