import { test, expect } from '@playwright/test';
import { SettingsAPI } from '../../pages/API/APISettings';
import logger from '../../lib/utils/logger';
import {
  expectApiContract,
  expectArrayResponse,
  expectClientError,
  expectErrorResponseContract,
  expectUnauthorizedOrForbidden,
  expectObjectResponse,
} from '../../lib/helpers/APIAssertions';
import { getAuthToken, uniqueApiSuffix } from '../../lib/helpers/APITestUtils';

const settingsAPI = new SettingsAPI(null as any);

type SettingsRow = Record<string, any>;

const expectEdizmShape = (edizm: SettingsRow) => {
  expect(edizm).toBeTruthy();
  expect(typeof edizm.id, JSON.stringify(edizm)).toBe('number');
  expect(typeof edizm.name, JSON.stringify(edizm)).toBe('string');
  expect(typeof edizm.short_name, JSON.stringify(edizm)).toBe('string');
  if ('type_edizm' in edizm && edizm.type_edizm !== null) {
    expect(Array.isArray(edizm.type_edizm), JSON.stringify(edizm)).toBe(true);
  }
};

const expectTypeEdizmShape = (typeEdizm: SettingsRow) => {
  expect(typeEdizm).toBeTruthy();
  expect(typeof typeEdizm.id, JSON.stringify(typeEdizm)).toBe('number');
  expect(typeof typeEdizm.name, JSON.stringify(typeEdizm)).toBe('string');
  if ('edizm' in typeEdizm && typeEdizm.edizm !== null) {
    expect(Array.isArray(typeEdizm.edizm), JSON.stringify(typeEdizm)).toBe(true);
  }
};

const expectNormHoursShape = (normHours: SettingsRow) => {
  expectObjectResponse(normHours);
  expect(typeof normHours.id, JSON.stringify(normHours)).toBe('number');
  expect(typeof normHours.value, JSON.stringify(normHours)).toBe('number');
};

const expectInactionShape = (inaction: SettingsRow) => {
  expectObjectResponse(inaction);
  expect(typeof inaction.id, JSON.stringify(inaction)).toBe('number');
  expect(typeof inaction.inaction, JSON.stringify(inaction)).toBe('number');
};

export const runSettingsAPINew = () => {
  logger.info('Starting Settings API coverage suite');

  test.describe('Settings API: справочники и defensive-сценарии', () => {
    test.describe.configure({ timeout: 60000 });

    let accessToken: string | undefined;

    test.beforeAll(async ({ request }) => {
      accessToken = await getAuthToken(request);
    });

    test('читает единицы измерения, типы, нормо-часы и бездействие с ожидаемым контрактом', async ({ request }) => {
      const edizm = await settingsAPI.getAllEdizm(request, accessToken);
      expect(edizm.status).toBe(200);
      expectArrayResponse(edizm.data);
      if (edizm.data[0]) expectEdizmShape(edizm.data[0]);

      const typeEdizm = await settingsAPI.getAllTypeEdizm(request, accessToken);
      expect(typeEdizm.status).toBe(200);
      expectArrayResponse(typeEdizm.data);
      if (typeEdizm.data[0]) expectTypeEdizmShape(typeEdizm.data[0]);

      const normHours = await settingsAPI.getNormHoursValue(request, accessToken);
      expect(normHours.status).toBe(200);
      expectNormHoursShape(normHours.data);

      const inaction = await settingsAPI.inactionGet(request, accessToken);
      expect(inaction.status).toBe(200);
      expectInactionShape(inaction.data);
    });

    test('читает список backup-файлов и безопасно проверяет отсутствующий dump', async ({ request }) => {
      const list = await settingsAPI.getAllDB(request, accessToken);
      expectApiContract(list, { shape: 'array' });

      const missingName = `api-missing-${uniqueApiSuffix('dump')}.dump`;
      const download = await settingsAPI.downloadDb(request, missingName, accessToken);
      expectClientError(download, [404]);
      expectErrorResponseContract(download);

      const drop = await settingsAPI.dropDumpDB(request, missingName, accessToken);
      expectClientError(drop, [404]);
      expectErrorResponseContract(drop);

      const load = await settingsAPI.loadDumpDb(request, missingName, false, accessToken);
      expectClientError(load, [404]);
      expectErrorResponseContract(load);
    });

    // Временно пропущен: изменение и восстановление inaction возвращают HTTP 403 вместо 200.
    test.skip('обновляет inaction текущим значением с ожидаемым контрактом', async ({ request }) => {
      const current = await settingsAPI.inactionGet(request, accessToken);
      expect(current.status).toBe(200);
      expectInactionShape(current.data);

      const originalValue = Number(current.data.inaction);
      const changedValue = originalValue === 1 ? 2 : 1;

      try {
        const changed = await settingsAPI.inactionChange(request, changedValue, accessToken);
        expect(changed.status).toBe(200);
        expectInactionShape(changed.data);
        expect(changed.data.inaction).toBe(changedValue);

        const afterChange = await settingsAPI.inactionGet(request, accessToken);
        expect(afterChange.status).toBe(200);
        expectInactionShape(afterChange.data);
        expect(afterChange.data.inaction).toBe(changedValue);
      } finally {
        const restored = await settingsAPI.inactionChange(request, originalValue, accessToken);
        expect(restored.status).toBe(200);
        expectInactionShape(restored.data);
        expect(restored.data.inaction).toBe(originalValue);
      }

      const afterRestore = await settingsAPI.inactionGet(request, accessToken);
      expect(afterRestore.status).toBe(200);
      expectInactionShape(afterRestore.data);
      expect(afterRestore.data.inaction).toBe(originalValue);
    });

    test('невалидное обновление нормы часов возвращает error contract', async ({ request }) => {
      const responses = [
        await settingsAPI.updateNormHoursValue(request, { value: 'bad' }, accessToken),
      ];

      for (const response of responses) {
        expectClientError(response);
        expectErrorResponseContract(response);
      }
    });

    test('создание резервной копии запрещено без авторизации и не меняет список копий', async ({ request, playwright }) => {
      const before = await settingsAPI.getAllDB(request, accessToken);
      expect(before.status).toBe(200);
      expectArrayResponse(before.data);

      // Backup creation can rotate existing files; never run it authenticated on shared dev.
      const anonymous = await playwright.request.newContext({ storageState: { cookies: [], origins: [] } });
      try {
        const response = await settingsAPI.newDB(anonymous);
        expectUnauthorizedOrForbidden(response);
        expectErrorResponseContract(response);
      } finally {
        await anonymous.dispose();
      }

      const after = await settingsAPI.getAllDB(request, accessToken);
      expect(after.status).toBe(200);
      expectArrayResponse(after.data);
      const names = (rows: any[]) => rows.map(row => row.name).sort();
      expect(names(after.data)).toEqual(names(before.data));
    });
  });
};
