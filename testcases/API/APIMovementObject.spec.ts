import { test, expect } from '@playwright/test';
import { MovementObjectAPI } from '../../pages/API/APIMovementObject';
import {
  expectMissingResource,
  expectNoServerError,
  expectPaginationContract,
  expectValidationError,
  getRows,
  successCodes,
  expectStatusIn,
} from '../../lib/helpers/APIAssertions';
import { getAuthToken } from '../../lib/helpers/APITestUtils';
import logger from '../../lib/utils/logger';

const movementObjectAPI = new MovementObjectAPI(null);

const historyDto = (overrides: Record<string, unknown> = {}) => ({
  byParents: {
    productIds: [],
    cbedIds: [],
    detalIds: [],
    materialIds: [],
  },
  isCheckChildrens: false,
  date: {
    start: '2020-01-01T00:00:00.000Z',
    end: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  },
  page: 0,
  ...overrides,
});

export const runMovementObjectAPINew = () => {
  logger.info('Starting Movement Object API coverage suite');

  test.describe('Movement Object API: история перемещений', () => {
    test.describe.configure({ timeout: 90000 });

    let accessToken: string;

    test.beforeAll(async ({ request }) => {
      accessToken = await getAuthToken(request);
    });

    test('читает историю перемещений с пагинацией', async ({ request }) => {
      const response = await movementObjectAPI.getObjectsHistory(request, historyDto(), accessToken);

      expectNoServerError(response);
      expect(successCodes, JSON.stringify(response.data)).toContain(response.status);
      expectPaginationContract(response.data);
    });

    test('история несуществующей детали пуста и не содержит чужих перемещений', async ({ request }) => {
      const history = await movementObjectAPI.getObjectsHistory(request, historyDto({
        byParents: { productIds: [], cbedIds: [], detalIds: [999999999], materialIds: [] },
      }), accessToken);
      expectStatusIn(history, successCodes);
      expectPaginationContract(history.data);
      expect(history.data.count).toBe(0);
      expect(getRows(history.data)).toEqual([]);
    });

    test('пустой фильтр по родителям возвращает валидную пагинацию без 5xx', async ({ request }) => {
      const response = await movementObjectAPI.getObjectsHistory(
        request,
        historyDto({ byParents: { productIds: [999999999], cbedIds: [], detalIds: [], materialIds: [] } }),
        accessToken,
      );

      expectNoServerError(response);
      expectStatusIn(response, successCodes);
      expectPaginationContract(response.data);
    });

    test.describe('Movement Object API: defensive-сценарии', () => {
      test('отклоняет несуществующее перемещение без 5xx и без ложного успеха', async ({ request }) => {
        const response = await movementObjectAPI.getOneMovementObject(request, 999999999, accessToken);
        expectMissingResource(response);
      });


      test('отклоняет невалидный payload истории перемещений как validation error', async ({ request }) => {
        const response = await movementObjectAPI.getObjectsHistory(
          request,
          {
            byParents: 'bad-parents',
            isCheckChildrens: 'yes',
            date: { start: 'bad-date', end: 'also-bad' },
            page: -1,
          },
          accessToken,
        );

        expectValidationError(response);
      });
    });
  });
};
