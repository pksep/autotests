import { test, expect } from '@playwright/test';
import { AuthorizationAPI } from '../../pages/API/APIAuthorization';
import { DetailsAPI } from '../../pages/API/APIDetails';
import { MetaloworkingAPI } from '../../pages/API/APIMetaloworking';
import { OperationAPI } from '../../pages/API/APIOperation';
import { API_CONST } from '../../lib/Constants/APIConstants';
import logger from '../../lib/utils/logger';
import {
  expectApiContract,
  expectStatusIn,
  expectClientError,
  expectValidationError,
  expectErrorResponseContract,
  expectNoServerError,
  expectPaginationContract,
  getCount,
  getRows,
  successCodes,
  expectRowsResponse,
} from '../../lib/helpers/APIAssertions';
import { eventually, getAuthToken } from '../../lib/helpers/APITestUtils';

type ApiResult = {
  status: number;
  data?: any;
};

type ApiRow = Record<string, any>;

const detailsAPI = new DetailsAPI(null);
const metaloworkingAPI = new MetaloworkingAPI(null);
const operationAPI = new OperationAPI(null);
const testUserId = API_CONST.API_TEST_TABEL;

const getQueueData = (data: any): any => {
  return data?.data && typeof data.data === 'object' ? data.data : data;
};

const byParents = (overrides: Record<string, unknown> = {}) => ({
  productIds: [],
  cbedIds: [],
  detalIds: [],
  ...overrides,
});

const byOrder = () => ({
  orderId: null,
  customer: null,
});

const metaloworkingPaginationDto = (overrides: Record<string, unknown> = {}) => ({
  page: 0,
  responsibleUserId: null,
  metalloworkingID: null,
  searchString: '',
  isBan: false,
  childrenByProductionTaskIds: [],
  byParents: byParents(),
  byOrder: byOrder(),
  isDiscontinued: false,
  sort: [],
  ...overrides,
});

const metaloworkingOperationPaginationDto = (operationId: number, overrides: Record<string, unknown> = {}) => ({
  page: 0,
  searchString: '',
  status: 'Все',
  byParents: byParents(),
  sort: [],
  ...overrides,
  operationId,
});

const metaloworkingComingDto = (overrides: Record<string, unknown> = {}) => ({
  page: 0,
  searchString: '',
  filters: 'all',
  parentData: {
    parentType: null,
    parentId: null,
  },
  ...overrides,
});

const detailPaginationDto = (overrides: Record<string, unknown> = {}) => ({
  page: 0,
  searchString: '',
  isSortedByAttention: false,
  isSortedByDate: true,
  isSortedByOwn: false,
  isSortedByOperations: false,
  isDiscontinued: false,
  enableIsDiscontinuedView: false,
  ...overrides,
});

const detailPayload = (suffix: string, overrides: Record<string, unknown> = {}) => ({
  id: null,
  techProcessID: null,
  characteristic: [{ name: 'Масса детали', ez: 'кг', znach: 0 }],
  name: `API Metaloworking Detail ${suffix}`,
  designation: `API-METALOWORKING-DETAIL-${suffix}`,
  discontinued: false,
  responsible: '0',
  description: `Created by Metaloworking API autotest ${suffix}`,
  parametrs: {
    preTime: { ez: 'ч', znach: 0 },
    helperTime: { ez: 'ч', znach: 0 },
    mainTime: { ez: 'ч', znach: 0 },
  },
  attention: false,
  workpiece_characterization: { mass: 0, trash: 0 },
  materialList: [],
  mat_zag: null,
  mat_zag_zam: null,
  docs: null,
  fileBase: [],
  ...overrides,
});

const findDetailByDesignation = async (
  request: any,
  designation: string,
  accessToken?: string,
): Promise<ApiRow | undefined> => {
  const response = await eventually(async () => {
    const response = await detailsAPI.getPaginationDetails(
      request,
      detailPaginationDto({ searchString: designation }),
      testUserId,
      accessToken,
    );
    expectNoServerError(response);
    return response;
  }, (response) => getRows<ApiRow>(response.data).some((row) => row.designation === designation && row.ban !== true));

  return response ? getRows<ApiRow>(response.data).find((row) => row.designation === designation && row.ban !== true) : undefined;
};

const createIsolatedDetail = async (request: any, suffix: string, accessToken?: string): Promise<ApiRow> => {
  const payload = detailPayload(suffix);
  const create = await detailsAPI.createDetail(request, payload, testUserId, accessToken);
  expect(successCodes, JSON.stringify(create.data)).toContain(create.status);
  expectNoServerError(create);

  const created = await findDetailByDesignation(request, String(payload.designation), accessToken);
  const id = Number(getQueueData(create.data)?.id ?? created?.id);
  expect(id, JSON.stringify(create.data)).toBeGreaterThan(0);
  return { ...(created as ApiRow), id, designation: String(payload.designation), name: String(payload.name) };
};

const metaloworkingPayload = (suffix: string, detailId: number, overrides: Record<string, unknown> = {}) => ({
  numberOrder: `API-METAL-${suffix}`,
  myKolvo: 1,
  description: `API metaloworking ${suffix}`,
  detalId: detailId,
  actionSendlerId: Number(API_CONST.API_TEST_TABEL),
  ...overrides,
});

const findMetaloworkingByDetail = async (
  request: any,
  detailId: number,
  accessToken?: string,
): Promise<ApiRow | undefined> => {
  const response = await eventually(async () => {
    const response = await metaloworkingAPI.getPagination(
      request,
      metaloworkingPaginationDto({ byParents: byParents({ detalIds: [detailId] }) }),
      accessToken,
    );
    expectNoServerError(response);
    return response;
  }, (response) => getRows<ApiRow>(response.data).some((row) => Number(row.detal_id ?? row.detalId) === detailId));

  return response
    ? getRows<ApiRow>(response.data).find((row) => Number(row.detal_id ?? row.detalId) === detailId)
    : undefined;
};

const waitForMetaloworkingInActivePagination = async (
  request: any,
  metaloworkingId: number,
  detailId: number,
  expectedPresent: boolean,
  accessToken?: string,
): Promise<boolean> => {
  const response = await eventually(async () => {
    const response = await metaloworkingAPI.getPagination(
      request,
      metaloworkingPaginationDto({ byParents: byParents({ detalIds: [detailId] }) }),
      accessToken,
    );
    expectNoServerError(response);
    return response;
  }, (response) => getRows<ApiRow>(response.data).some((row) => Number(row.id) === metaloworkingId) === expectedPresent);

  return Boolean(response);
};

const createIsolatedMetaloworking = async (
  request: any,
  suffix: string,
  accessToken?: string,
): Promise<{ detail: ApiRow; metaloworkingId: number }> => {
  const detail = await createIsolatedDetail(request, suffix, accessToken);
  const create = await metaloworkingAPI.create(request, metaloworkingPayload(suffix, Number(detail.id)), accessToken);
  expect(successCodes, JSON.stringify(create.data)).toContain(create.status);
  expectNoServerError(create);

  const created = await findMetaloworkingByDetail(request, Number(detail.id), accessToken);
  const metaloworkingId = Number(create.data?.id ?? created?.id);
  expect(metaloworkingId, JSON.stringify(create.data)).toBeGreaterThan(0);
  expect(await waitForMetaloworkingInActivePagination(request, metaloworkingId, Number(detail.id), true, accessToken)).toBe(true);
  return { detail, metaloworkingId };
};

const archiveIsolatedMetaloworking = async (
  request: any,
  fixture: { detail?: ApiRow; metaloworkingId?: number },
  accessToken?: string,
) => {
  if (fixture.metaloworkingId) {
    const archiveMetaloworking = await metaloworkingAPI.delete(request, fixture.metaloworkingId, accessToken);
    const contentType = String(archiveMetaloworking.headers?.['content-type'] || '');
    if (fixture.detail?.id && successCodes.includes(archiveMetaloworking.status) && contentType.includes('application/json')) {
      expect(
        await waitForMetaloworkingInActivePagination(
          request,
          fixture.metaloworkingId,
          Number(fixture.detail.id),
          false,
          accessToken,
        ),
      ).toBe(true);
    }
  }
  if (fixture.detail?.id) {
    const archiveDetail = await detailsAPI.deleteDetail(request, String(fixture.detail.id), testUserId, accessToken);
    expectNoServerError(archiveDetail);
  }
};

export const runMetaloworkingAPINew = () => {
  logger.info('Starting Metaloworking API coverage suite');

  test.describe('Metaloworking API: контракты чтения и пагинации', () => {
    test.describe.configure({ timeout: 90000 });

    let accessToken: string | undefined;

    test.beforeAll(async ({ request }) => {
      accessToken = await getAuthToken(request);
    });

    const existingMetalOperationId = async (request: Parameters<typeof operationAPI.getTypeOperations>[0]) => {
      const types = await operationAPI.getTypeOperations(request, true, accessToken);
      expectApiContract(types, { shape: 'array' });
      const type = getRows<ApiRow>(types.data).find(row => row.metaloworking === true && row.ban !== true && Number(row.id) > 0);
      expect(type, 'Для проверки списка нужен действующий тип операции металлообработки').toBeTruthy();
      return Number(type!.id);
    };

    test('возвращает основную страницу металлообработки без серверных ошибок', async ({ request }) => {
      const response = await metaloworkingAPI.getPagination(request, metaloworkingPaginationDto(), accessToken);

      expectNoServerError(response);
      expect(successCodes).toContain(response.status);
      expect(getCount(response.data), JSON.stringify(response.data)).toBeGreaterThanOrEqual(0);
      expectRowsResponse(response.data);
    });

    test('возвращает страницы прихода, операций и комплектации металлообработки', async ({ request }) => {
      const operationId = await existingMetalOperationId(request);
      const coming = await metaloworkingAPI.getComingPagination(request, metaloworkingComingDto(), accessToken);
      expectApiContract(coming, { shape: 'pagination' });

      const operations = await metaloworkingAPI.getOperationPagination(
        request,
        metaloworkingOperationPaginationDto(operationId),
        accessToken,
      );
      expectApiContract(operations, { shape: 'pagination' });

      const complectation = await metaloworkingAPI.getComplectationOperationPagination(
        request,
        metaloworkingOperationPaginationDto(operationId),
        accessToken,
      );
      expectApiContract(complectation, { shape: 'pagination' });
    });

    test('пагинации металлообработки возвращают пустую далёкую страницу', async ({ request }) => {
      const operationId = await existingMetalOperationId(request);
      const main = await metaloworkingAPI.getPagination(
        request,
        metaloworkingPaginationDto({ page: 999999 }),
        accessToken,
      );
      expectNoServerError(main);
      expect(successCodes).toContain(main.status);
      expectPaginationContract(main.data);
      expect(getRows(main.data)).toEqual([]);

      const operations = await metaloworkingAPI.getOperationPagination(
        request,
        metaloworkingOperationPaginationDto(operationId, { page: 999999 }),
        accessToken,
      );
      expectNoServerError(operations);
      expect(successCodes).toContain(operations.status);
      expectPaginationContract(operations.data);
      expect(getRows(operations.data)).toEqual([]);
    });

    test('пагинации прихода и операций возвращают count=0 при поиске без совпадений', async ({ request }) => {
      const operationId = await existingMetalOperationId(request);
      const noMatch = 'api-metaloworking-no-match-999999999';
      const coming = await metaloworkingAPI.getComingPagination(
        request,
        metaloworkingComingDto({ searchString: noMatch }),
        accessToken,
      );
      expectNoServerError(coming);
      expect(successCodes).toContain(coming.status);
      expectPaginationContract(coming.data);
      expect(getCount(coming.data)).toBe(0);
      expect(getRows(coming.data)).toEqual([]);

      const operations = await metaloworkingAPI.getOperationPagination(
        request,
        metaloworkingOperationPaginationDto(operationId, { searchString: noMatch }),
        accessToken,
      );
      expectNoServerError(operations);
      expect(successCodes).toContain(operations.status);
      expectPaginationContract(operations.data);
      expect(getCount(operations.data)).toBe(0);
      expect(getRows(operations.data)).toEqual([]);
    });
  });

  test.describe('Metaloworking API: defensive-сценарии', () => {
    test.describe.configure({ timeout: 60000 });

    let accessToken: string | undefined;

    test.beforeAll(async ({ request }) => {
      accessToken = await getAuthToken(request);
    });

    test('поиск с защитными searchString payload не приводит к 5xx', async ({ request }) => {
      const cases = [
        API_CONST.API_TEST_EDGE_CASES.SQL_INJECTION_USERNAME,
        API_CONST.API_TEST_EDGE_CASES.XSS_PAYLOAD,
        API_CONST.API_TEST_EDGE_CASES.SPECIAL_CHARACTERS,
      ];

      for (const searchString of cases) {
        const response = await metaloworkingAPI.getPagination(
          request,
          metaloworkingPaginationDto({ searchString }),
          accessToken,
        );
        expectNoServerError(response);
      }
    });

    test('несуществующие id и невалидные мутации не приводят к серверным ошибкам', async ({ request }) => {
      const byId = await metaloworkingAPI.getById(request, 999999999, accessToken);
      expectNoServerError(byId);

      const byDetail = await metaloworkingAPI.getByDetalLight(request, 999999999, accessToken);
      expectNoServerError(byDetail);

      const invalidCreate = await metaloworkingAPI.create(
        request,
        { numberOrder: '', myKolvo: 0, description: '', detalId: null },
        accessToken,
      );
      expectClientError(invalidCreate);

      const invalidUpdate = await metaloworkingAPI.update(
        request,
        { id: 999999999, numberOrder: '', myKolvo: 0, description: '', detalId: 999999999 },
        accessToken,
      );
      expectClientError(invalidUpdate, [400, 404, 422]);

      const permissions = await new AuthorizationAPI(null).getMyPermissions(request, accessToken);
      expectStatusIn(permissions, [200]);
      const canUpdate = permissions.data.permissions.some((permission: ApiRow) =>
        permission.resource_code === 'production.metalworking' && permission.action === 'update');
      const comback = await metaloworkingAPI.comback(request, 999999999, accessToken);
      if (canUpdate) {
        expectClientError(comback, [400, 404]);
      } else {
        expectClientError(comback, [403]);
        expect(comback.data).toMatchObject({ code: 'PERMISSION_DENIED', requiredPermissions: [{ resource: 'production.metalworking', action: 'update' }] });
      }

    });

    test('пустая заявка на заготовки отклоняется валидацией при наличии права создания', async ({ request }) => {
      const shapeBid = await metaloworkingAPI.createShapeBid(request, [], accessToken);
      if (shapeBid.status === 403) {
        expect(shapeBid.data).toMatchObject({ code: 'PERMISSION_DENIED', requirementMode: 'anyOf' });
        expect(shapeBid.data.requiredPermissions).toEqual([
          { resource: 'production.metalworking', action: 'create' },
          { resource: 'warehouse.metalworking-orders', action: 'create' },
        ]);
        test.skip(true, 'У тестовой учетной записи нет права создания заявки; проверка валидации не выполнена.');
      }
      expectValidationError(shapeBid);
      expectErrorResponseContract(shapeBid);
    });
  });
};
