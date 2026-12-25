import { APIRequestContext, expect } from '@playwright/test';
import { AssembleAPI } from '../../pages/API/APIAssemble';
import { CBEDAPI } from '../../pages/API/APICBED';
import { DetailsAPI } from '../../pages/API/APIDetails';
import { PercentagesAPI, PercentageEntityType } from '../../pages/API/APIPercentages';
import { ProductionTasksAPI } from '../../pages/API/APIProductionTasks';
import { ProductsAPI } from '../../pages/API/APIProducts';
import { StockOrderAPI } from '../../pages/API/APIStockOrder';
import { UsersAPI } from '../../pages/API/APIUsers';
import { WarehouseAPI } from '../../pages/API/APIWarehouse';
import { API_CONST } from '../Constants/APIConstants';
import { getRows, successCodes } from './APIAssertions';
import { eventually, uniqueApiSuffix } from './APITestUtils';

type Row = Record<string, any>;
type Result = { status: number; data: any };
type AssemblyType = Exclude<PercentageEntityType, 'detal'>;
type RegisterCleanup = (label: string, action: (request: APIRequestContext) => Promise<Result>) => void;

const { compressToBase64 } = require('lz-string') as { compressToBase64: (value: string) => string };
const assemble = new AssembleAPI(null);
const cbeds = new CBEDAPI(null);
const details = new DetailsAPI(null);
const percentages = new PercentagesAPI();
const productionTasks = new ProductionTasksAPI(null);
const products = new ProductsAPI(null);
const stockOrders = new StockOrderAPI(null);
const users = new UsersAPI(null);
const warehouse = new WarehouseAPI(null);

function createdId(result: Result, label: string): number {
  expect(successCodes, `${label}: ${JSON.stringify(result.data)}`).toContain(result.status);
  const id = Number(result.data?.data?.id ?? result.data?.id);
  expect(id, label).toBeGreaterThan(0);
  return id;
}

export async function createAssemblyTaskFixture(
  request: APIRequestContext,
  type: AssemblyType,
  token: string,
  registerCleanup: RegisterCleanup,
): Promise<{ work: Row; tasks: Row[]; detailId: number }> {
  const suffix = uniqueApiSuffix(`percent-${type}`);
  const name = `API Percent ${suffix}`;
  const userId = API_CONST.API_TEST_TABEL;
  const common = {
    description: name, responsible: '0', characteristic: [{ name: 'Масса', ez: 'кг', znach: 0 }],
    materialList: [], fileBase: [], attention: false, discontinued: false,
  };
  const detailName = `${name} detail`;
  const detailId = createdId(await details.createDetail(request, {
    ...common, name: detailName, designation: detailName, techProcessID: null,
    parametrs: { preTime: { ez: 'ч', znach: 0 }, helperTime: { ez: 'ч', znach: 0 }, mainTime: { ez: 'ч', znach: 0 } },
    workpiece_characterization: { mass: 0, trash: 0 }, mat_zag: null, mat_zag_zam: null,
  }, userId, token), 'Создать деталь для спецификации');
  registerCleanup(`Деталь ${detailId}`, context => details.deleteDetail(context, String(detailId), userId, token));

  const setStock = (context: APIRequestContext, quantity: number) => warehouse.updateWarehouseItem(
    context, { entityId: detailId, entityType: 'detal', quantity }, token,
  );
  registerCleanup(`Остаток тестовой детали ${detailId}`, async context => {
    const result = await setStock(context, 0);
    if (successCodes.includes(result.status)) {
      const current = await percentages.stock(context, 'detal', detailId, token);
      expect(current.status, 'Прочитать остаток после очистки').toBe(201);
      expect(current.data, 'Остаток и резерв тестовой детали должны быть обнулены').toMatchObject({ quantity: 0, in_kit: 0 });
    }
    return result;
  });
  const stock = await setStock(request, 2);
  expect(stock.status, 'Задать остаток на один набор и одну свободную деталь').toBe(200);

  const component = { id: detailId, name: detailName, designation: detailName, discontinued: false, quantity: 1, measureId: 1 };
  const assembly = {
    ...common, name, designation: name, techProcessID: 'null', listCbed: [], listPokDet: [],
    listDetal: [component],
  };
  const entityId = createdId(type === 'cbed'
    ? await cbeds.createCBED(request, {
      ...assembly, parametrs: [{ name: 'Норма времени на сборку', ez: 'ч', znach: 0 }],
    }, userId, token)
    : await products.createProduct(request, {
      ...assembly, articl: suffix, is_custom: 'false', parametrs: [{ name: 'Норма времени на изделие', ez: 'шт', znach: 0 }],
    }, token), `Создать ${type} со спецификацией`);
  registerCleanup(`${type} ${entityId}`, context => type === 'cbed'
    ? cbeds.banCBED(context, entityId, userId, token)
    : products.deleteProduct(context, entityId, token));

  const quantities = [3, 4];
  const orderId = createdId(await stockOrders.create(request, {
    workersData: { date_order: new Date().toISOString(), number_order: suffix, description: name, type },
    // ЗС на 8 шт. и два ПЗ всего на 7 шт. дают разные знаменатели в общем режиме.
    workersComplect: [{ my_kolvo: 8, shipments_kolvo: 0, object_id: entityId }],
  }, token), 'Создать заказ склада');
  registerCleanup(`Заказ склада ${orderId}`, context => stockOrders.ban(context, orderId, token));

  const activeUsers = await users.getAllUsers(request, true, false, token);
  expect(activeUsers.status, 'Получить сотрудников для операций').toBe(200);
  const employeeId = Number(getRows<Row>(activeUsers.data).find(row => row.id && !row.ban)?.id);
  expect(employeeId, 'Нужен активный сотрудник для назначения операций').toBeGreaterThan(0);

  const readAssembly = async () => {
    const response = await percentages.productionPage(request, type, 0, token, name);
    expect(response.status, 'Получить тестовую сборку из /api/assemble/pagination').toBe(201);
    return getRows<Row>(response.data).find(row => row[type]?.id === entityId);
  };
  const ready = await eventually(readAssembly, row => row?.[type]?.techProcesses?.operations?.some((op: Row) => !op.ban),
    { attempts: 30, intervalMs: 1000 });
  expect(ready, 'Заказ склада должен создать сборку с техпроцессом').toBeDefined();
  const operationPositions = ready![type].techProcesses.operations.filter((op: Row) => !op.ban)
    .map((op: Row) => ({ operationId: op.id, employeeId, equipmentId: null }));

  const taskIds: number[] = [];
  for (const quantity of quantities) {
    const taskId = createdId(await productionTasks.createProductionTask(request, {
      dueDate: new Date(Date.now() + 7 * 86400000).toISOString(), typeWork: 'ass', details_filters: {}, description: name,
      productionOperationPos: [{ id: ready!.id, idx: 0, quantity, operationPositions }],
    }, token), `Создать ПЗ на ${quantity} шт.`);
    taskIds.push(taskId);
    registerCleanup(`ПЗ ${taskId}`, context => productionTasks.banProductionTask(context, taskId, token));
  }

  const emptyList = compressToBase64('[]');
  const readKit = async (context: APIRequestContext) => {
    const response = await assemble.getComplectKitByAssembly(context, ready!.id, token);
    expect(response.status, 'Получить набор тестовой сборки').toBe(200);
    return getRows<Row>(response.data).find(kit => !kit.ban && kit.kolvo_collected === 1);
  };
  registerCleanup(`Набор тестовой сборки ${ready!.id}`, async context => {
    const kit = await readKit(context);
    return kit ? assemble.uncomplectKit(context, kit.id, 1, token) : { status: 204, data: null };
  });
  const kit = await assemble.createAssembleKit(request, {
    assembleId: ready!.id, kolvoCollected: 1, shipmentsIds: [], actionSendlerId: Number(userId),
    listDetal: compressToBase64(JSON.stringify([component])), listCbed: emptyList, listPokDet: emptyList, materialList: emptyList,
  }, token);
  expect(successCodes, 'Создать один набор для проверки исходной потребности ПЗ').toContain(kit.status);

  const fixture = await eventually(async () => {
    const work = await readAssembly();
    const response = await percentages.entityTasks(request, type, entityId, token);
    expect(response.status, 'Получить ПЗ тестовой сборки').toBe(200);
    const tasks = getRows<Row>(response.data).filter(task => task.entityPositionId === work?.id && task.quantity > 0);
    const hasPositions = tasks.every(task => work?.production_operation_pos?.some((pos: Row) =>
      pos.id === task.productionOperationPosId && !pos.ban));
    return work?.collected === 1 && hasPositions && tasks.length === 2 && taskIds.every(id => tasks.some(task => task.id === id))
      ? { work: work!, tasks } : undefined;
  }, Boolean, { attempts: 30, intervalMs: 1000 });
  expect(fixture, 'Оба ПЗ должны появиться в активных позициях одной сборки').toBeDefined();
  expect(fixture!.tasks.map(task => task.quantity).sort((a, b) => a - b)).toEqual(quantities);
  return { ...fixture!, detailId };
}
