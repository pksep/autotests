import type { APIRequestContext } from '@playwright/test';
import { ENV } from '../../config';
import { APIPageObject } from '../../lib/APIPage';

export class AuthorizationAPI extends APIPageObject {
  private base = () => ENV.API_BASE_URL + 'api/authorization';

  getCatalog(request: APIRequestContext, accessToken?: string) {
    return this.apiRequest(request, 'GET', this.base() + '/catalog', { accessToken });
  }

  getMyPermissions(request: APIRequestContext, accessToken?: string) {
    return this.apiRequest(request, 'GET', this.base() + '/me', { accessToken });
  }

  getRolePermissions(request: APIRequestContext, roleId: number, accessToken?: string) {
    return this.apiRequest(request, 'GET', this.base() + `/roles/${roleId}`, { accessToken });
  }

  updateRolePermissions(request: APIRequestContext, data: {
    roleId: number; permissionIds: number[]; permissionsVersion: number;
  }, accessToken?: string) {
    return this.apiRequest(request, 'PUT', this.base() + '/roles', { data, accessToken });
  }
}
