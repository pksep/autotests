import { test, expect } from '@playwright/test';
import { AuthorizationAPI } from '../../pages/API/APIAuthorization';
import { RolesAPI } from '../../pages/API/APIRoles';
import { expectApiContract, expectClientError, expectStatusIn, successCodes } from '../../lib/helpers/APIAssertions';
import { getAuthToken, uniqueApiSuffix } from '../../lib/helpers/APITestUtils';

const authorization = new AuthorizationAPI(null);
const roles = new RolesAPI(null as any);
type Row = Record<string, any>;
const resource = 'settings.positions';

export const runAuthorizationAPI = () => {
  test.describe('Authorization API: сохранение разрешений и защита от потери изменений', () => {
    test.describe.configure({ timeout: 60000 });
    let token: string;
    let roleId: number;
    let permissionByAction: Map<string, number>;

    test.beforeAll(async ({ request }) => {
      token = await getAuthToken(request);
      const catalog = await authorization.getCatalog(request, token);
      expectApiContract(catalog, { shape: 'array', successCodesOverride: [200] });
      const entry = catalog.data.find((row: Row) => row.code === resource);
      expect(entry, 'Каталог должен содержать права на должности').toBeTruthy();
      permissionByAction = new Map(entry.permissions.map((permission: Row) => [permission.action, Number(permission.id)]));
      for (const action of ['view', 'create']) expect(permissionByAction.get(action)).toBeGreaterThan(0);
    });

    test.beforeEach(async ({ request }) => {
      const created = await roles.createRole(request, {
        name: `API Permission ${uniqueApiSuffix('permission')}`, description: 'API permission fixture',
      }, undefined, token);
      roleId = Number(created.data?.id);
      expectStatusIn(created, [201]);
      expect(roleId).toBeGreaterThan(0);
    });

    test.afterEach(async ({ request }) => {
      if (roleId) expectStatusIn(await roles.deleteRole(request, String(roleId), undefined, token), successCodes);
      roleId = 0;
    });

    const read = async (request: any) => {
      const result = await authorization.getRolePermissions(request, roleId, token);
      expectApiContract(result, { shape: 'object', successCodesOverride: [200] });
      expect(result.data.roleId).toBe(roleId);
      expect(result.data.isSystem).toBe(false);
      expect(Array.isArray(result.data.permissionIds)).toBe(true);
      expect(Number.isInteger(result.data.permissionsVersion)).toBe(true);
      return result.data;
    };

    // These cases verify persisted role settings, not requests made as different users.
    for (const actions of [[], ['view'], ['create'], ['view', 'create']]) {
      test(`сохраняет точный набор разрешений: ${actions.join(', ') || 'нет прав'}`, async ({ request }) => {
        const before = await read(request);
        const permissionIds = actions.map(action => permissionByAction.get(action)!).sort((a, b) => a - b);
        const updated = await authorization.updateRolePermissions(request, {
          roleId, permissionIds, permissionsVersion: before.permissionsVersion,
        }, token);
        expectStatusIn(updated, [200]);
        expect(updated.data.permissionIds).toEqual(permissionIds);
        const saved = await read(request);
        expect(saved.permissionIds).toEqual(permissionIds);
        expect(saved.permissionsVersion).toBe(before.permissionsVersion + 1);
      });
    }

    test('конкурирующие изменения разрешений не перезаписывают сохранённую версию', async ({ request }) => {
      const before = await read(request);
      const payloads = ['view', 'create'].map(action => ({
        roleId, permissionIds: [permissionByAction.get(action)!], permissionsVersion: before.permissionsVersion,
      }));
      const settled = await Promise.all(payloads.map(payload => authorization.updateRolePermissions(request, payload, token).then(
        value => ({ value }), () => ({ value: undefined }),
      )));
      expect(settled.every(result => Boolean(result.value)), 'Каждый запрос должен завершиться HTTP-ответом').toBe(true);
      const responses = settled.map(result => result.value!);
      expect(responses.map(result => result.status).sort()).toEqual([200, 409]);
      const winner = responses.find(result => result.status === 200)!;
      expectClientError(responses.find(result => result.status === 409)!, [409]);
      const saved = await read(request);
      expect(saved.permissionIds).toEqual(winner.data.permissionIds);
      expect(saved.permissionsVersion).toBe(before.permissionsVersion + 1);
      const retry = await authorization.updateRolePermissions(request, payloads[0], token);
      expectClientError(retry, [409]);
      expect(await read(request)).toEqual(saved);
    });

    test('несуществующее разрешение отклоняется без частичного сохранения', async ({ request }) => {
      const before = await read(request);
      const result = await authorization.updateRolePermissions(request, {
        roleId, permissionIds: [permissionByAction.get('view')!, 999999999], permissionsVersion: before.permissionsVersion,
      }, token);
      expectClientError(result, [404]);
      expect(await read(request)).toEqual(before);
    });

    test('изменение разрешений без авторизации отклоняется и сохраняет роль', async ({ request, playwright }) => {
      const before = await read(request);
      const anonymous = await playwright.request.newContext({ ignoreHTTPSErrors: true });
      try {
        const result = await authorization.updateRolePermissions(anonymous, {
          roleId, permissionIds: [], permissionsVersion: before.permissionsVersion,
        });
        expectClientError(result, [401, 403]);
        expect(await read(request)).toEqual(before);
      } finally { await anonymous.dispose(); }
    });
  });
};
