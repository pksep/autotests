import { APIRequestContext, expect, test } from '@playwright/test';
import { AuthAPI } from '../../pages/API/APIAuth';
import { CBEDAPI } from '../../pages/API/APICBED';
import { CompaniesAPI } from '../../pages/API/APICompanies';
import { DetailsAPI } from '../../pages/API/APIDetails';
import { Neo4jAPI } from '../../pages/API/APINeo4j';
import { ProductsAPI } from '../../pages/API/APIProducts';
import { ShipmentsAPI } from '../../pages/API/APIShipments';
import { expectStatusIn, getRows, successCodes } from '../../lib/helpers/APIAssertions';
import { eventually, getAuthToken, uniqueApiSuffix } from '../../lib/helpers/APITestUtils';

type Row = Record<string, any>;
type Result = { status: number; data: any };
type CatalogType = 'detal' | 'cbed' | 'product';
type Entity = { id: number; name: string; designation: string };

const details = new DetailsAPI(null);
const cbeds = new CBEDAPI(null);
const products = new ProductsAPI(null as any);
const companies = new CompaniesAPI(null);
const shipments = new ShipmentsAPI(null as any);
const neo4j = new Neo4jAPI(null);

const catalogPagination = (designation: string) => ({
  page: 0, searchString: designation, isSortedByAttention: false, isSortedByDate: true,
  isSortedByOwn: false, isSortedByOperations: false, isDiscontinued: false,
  enableIsDiscontinuedView: false,
});
const shipmentPagination = (name: string) => ({
  offset: 0, status: [], dateRange: null, companyId: null, searchStr: name,
  attributes: [], sort: [],
});
const specification = (entity: Entity, quantity: number) => ({
  ...entity, quantity, measureId: 1, discontinued: false,
});
const checked = (response: Result): any => {
  expectStatusIn(response, successCodes);
  return response.data;
};

/** Own fixtures only. Register writes before sending them so cleanup can recover queued IDs. */
class ParentOrderFixture {
  private catalogs: { type: CatalogType; payload: Row; id?: number }[] = [];
  private orders: { description: string; product: Entity; id?: number; archived?: boolean }[] = [];
  private buyerId?: number;
  private buyerName?: string;
  constructor(private request: APIRequestContext, private token: string, private userId: string) {}

  private async findCatalog(type: CatalogType, designation: string): Promise<Row | undefined> {
    const dto = catalogPagination(designation);
    const response = type === 'product'
      ? await products.getAllProducts(this.request, dto, this.token)
      : type === 'cbed'
        ? await cbeds.getCBEDPagination(this.request, { ...dto, listCbed: '[]', idsToIgnore: [] }, this.userId, this.token)
        : await details.getPaginationDetails(this.request, { ...dto, listCbed: [], listDetal: [] }, this.userId, this.token);
    return getRows<Row>(checked(response)).find(row => row.designation === designation && row.ban !== true);
  }

  async catalog(type: CatalogType, payload: Row): Promise<Entity> {
    const entry = { type, payload, id: undefined as number | undefined };
    this.catalogs.push(entry);
    let writeError: unknown;
    let response: Result | undefined;
    try {
      response = type === 'product'
        ? await products.createProduct(this.request, payload, this.token)
        : type === 'cbed'
          ? await cbeds.createCBED(this.request, payload, this.userId, this.token)
          : await details.createDetail(this.request, payload, this.userId, this.token);
    } catch (error) { writeError = error; }
    if (response) {
      const data = checked(response);
      const id = Number(data?.data?.id ?? data?.id);
      if (id > 0) entry.id = id;
    }
    const row = await eventually(() => this.findCatalog(type, payload.designation), row => Boolean(row?.id),
      { attempts: 30, intervalMs: 1000 });
    if (!row && writeError) throw writeError;
    expect(row, `Created ${type} ${payload.designation} must become available`).toBeTruthy();
    entry.id = Number(row!.id);
    return { id: entry.id, name: payload.name, designation: payload.designation };
  }

  async buyer(suffix: string): Promise<void> {
    this.buyerName = `ERP950 buyer ${suffix}`;
    const data = checked(await companies.createCompany(this.request, {
      name: this.buyerName, inn: `75${Math.floor(100000000 + Math.random() * 899999999)}`,
      kpp: `74${Math.floor(1000000 + Math.random() * 8999999)}`, address: 'API ERP950 fixture',
      description: suffix, type: ['buyer'], email: `erp950-${suffix}@example.test`,
      phone: '+375291112233', contactIds: [], materialIds: [], attention: false,
    }, this.token));
    this.buyerId = Number(data?.id);
    expect(this.buyerId).toBeGreaterThan(0);
  }

  private async findOrder(entry: { description: string; product: Entity }): Promise<Row | undefined> {
    const response = await shipments.getAllShipments(this.request, shipmentPagination(entry.product.name), this.token);
    return getRows<Row>(checked(response)).find(row => row.description === entry.description &&
      Number(row.productId) === entry.product.id);
  }

  async order(product: Entity, quantity: number, description: string): Promise<number> {
    const entry = { product, description, id: undefined as number | undefined };
    this.orders.push(entry);
    let writeError: unknown;
    let response: Result | undefined;
    try {
      response = await shipments.createShipment(this.request, {
        dateOrder: new Date().toISOString(), dateShipments: new Date(Date.now() + 7 * 86400000).toISOString(),
        kol: quantity, bron: false, base: '', buyer: this.buyerId, isCustomProduct: false,
        description, nameCustomProduct: '', managerId: Number(this.userId), documentsData: '[]', product,
      }, this.token);
    } catch (error) { writeError = error; }
    if (response) {
      const data = checked(response);
      const id = Number(data?.data?.id ?? data?.id);
      if (id > 0) entry.id = id;
    }
    const row = await eventually(async () => entry.id
      ? checked(await shipments.getShipmentById(this.request, entry.id, this.token))
      : await this.findOrder(entry), row => Boolean(row?.id) && row?.description === description &&
        Number(row?.productId) === product.id && Number(row?.kol) === quantity,
    { attempts: 30, intervalMs: 1000 });
    if (!row && writeError) throw writeError;
    expect(row, `Created order ${description} must finish initialization`).toBeTruthy();
    entry.id = Number(row!.id);
    return entry.id;
  }

  async archiveOrder(id: number): Promise<void> {
    const entry = this.orders.find(order => order.id === id)!;
    checked(await shipments.deleteShipment(this.request, id, this.token));
    const archived = await eventually(async () => checked(await shipments.getShipmentById(this.request, id, this.token)),
      row => row?.status === 'Удалено' && row?.ban !== false, { attempts: 30, intervalMs: 1000 });
    expect(archived, `Fixture order ${id} must be archived`).toBeTruthy();
    entry.archived = true;
  }

  async cleanup(): Promise<void> {
    const failures: string[] = [];
    const attempt = async (label: string, action: () => Promise<void>) => {
      try { await action(); } catch (error) { failures.push(`${label}: ${String(error)}`); }
    };
    for (const entry of [...this.orders].reverse()) {
      await attempt(`order ${entry.description}`, async () => {
        if (entry.archived) return;
        if (!entry.id) entry.id = Number((await eventually(() => this.findOrder(entry), row => Boolean(row?.id),
          { attempts: 10, intervalMs: 1000 }))?.id) || undefined;
        if (entry.id) await this.archiveOrder(entry.id);
      });
    }
    for (const entry of [...this.catalogs].reverse()) {
      await attempt(`${entry.type} ${entry.payload.designation}`, async () => {
        if (!entry.id) entry.id = Number((await this.findCatalog(entry.type, entry.payload.designation))?.id) || undefined;
        if (!entry.id) return;
        const archive = () => entry.type === 'product'
          ? products.deleteProduct(this.request, entry.id!, this.token)
          : entry.type === 'cbed' ? cbeds.banCBED(this.request, entry.id!, this.userId, this.token)
            : details.deleteDetail(this.request, String(entry.id), this.userId, this.token);
        checked(await archive());
        const archived = await eventually(async () => {
          const response = entry.type === 'product'
            ? await products.getProductById(this.request, entry.id!, this.token)
            : entry.type === 'cbed' ? await cbeds.getOneCBED(this.request, entry.id!, this.token)
              : await details.getAttributeById(this.request, String(entry.id), ['id', 'ban'], this.token);
          return checked(response);
        }, row => row?.ban === true, { attempts: 20, intervalMs: 1000 });
        expect(archived, `Fixture ${entry.type}:${entry.id} must be archived`).toBeTruthy();
      });
    }
    if (this.buyerName) await attempt(`buyer ${this.buyerName}`, async () => {
      if (!this.buyerId) {
        const response = await companies.getCompaniesPagination(this.request, {
          page: 0, searchString: this.buyerName, isSortedByAttention: false, isSortedByDate: true,
          filterByTypes: [], isFilteredByInboundSupplier: false, isBan: false,
          filterByEntities: { materialIds: [], equipmentIds: [], instrumentIds: [], inventaryIds: [] },
        }, this.token);
        this.buyerId = Number(getRows<Row>(checked(response)).find(row => row.name === this.buyerName)?.id) || undefined;
      }
      if (!this.buyerId) return;
      checked(await companies.banCompany(this.request, this.buyerId, this.token));
      const archived = checked(await companies.getCompanyById(this.request, this.buyerId, this.token));
      expect(archived?.ban, 'Fixture buyer must be archived').toBe(true);
    });
    expect(failures, 'All ERP950 fixtures must be archived').toEqual([]);
  }
}

export const runShipmentParentAttributionAPI = () => {
  test.describe('ERP-950: принадлежность заказов родителю общей детали', () => {
    let fixture: ParentOrderFixture | undefined;
    test.afterEach(async () => {
      test.setTimeout(240000);
      await fixture?.cleanup();
      fixture = undefined;
    });

    test('ERP-950: изолированный API-регресс заказов, дерева и общего дефицита', async ({ request }) => {
      test.setTimeout(240000);
      const token = await getAuthToken(request);
      const identity = await new AuthAPI().checkToken(request, token);
      expect(identity.status).toBe(201);
      const userId = Number(identity.data?.user?.id);
      expect(userId, 'Authenticated user ID is required for fixture ownership').toBeGreaterThan(0);
      fixture = new ParentOrderFixture(request, token, String(userId));
      const suffix = uniqueApiSuffix('erp950');
      const named = (label: string) => ({ id: null, name: `${suffix}-${label}`, designation: `${suffix}-${label}`,
        description: suffix, responsible: '0' });
      let detail: Entity;
      const assemblies: Entity[] = [];
      const items: Entity[] = [];
      const orders: number[] = [];

      await test.step('Создать общую деталь, три сборки, два изделия и свои заказы', async () => {
        detail = await fixture!.catalog('detal', {
          ...named('detail'), techProcessID: null, discontinued: false,
          characteristic: [{ name: 'Масса детали', ez: 'кг', znach: 0 }],
          parametrs: { preTime: { ez: 'ч', znach: 0 }, helperTime: { ez: 'ч', znach: 0 }, mainTime: { ez: 'ч', znach: 0 } },
          attention: false, workpiece_characterization: { mass: 0, trash: 0 }, materialList: [],
          mat_zag: null, mat_zag_zam: null, docs: null, fileBase: [],
        });
        for (let index = 0; index < 3; index++) assemblies.push(await fixture!.catalog('cbed', {
          ...named(`assembly-${index}`), techProcessID: 'null',
          characteristic: [{ name: 'Масса сборки', ez: 'кг', znach: 0 }],
          parametrs: [{ ez: 'ч', name: 'Норма времени на сборку', znach: 0 }],
          listDetal: [specification(detail, index + 2)], listCbed: [], listPokDet: [], materialList: [],
          fileBase: '[]', attention: 'false', docs: null, discontinued: 'false',
        }));
        for (let index = 0; index < 2; index++) items.push(await fixture!.catalog('product', {
          ...named(`product-${index}`), articl: `${suffix}-${index}`, responsible: '',
          parametrs: [{ ez: 'шт', name: 'Норма времени на изделие', znach: 0 }],
          characteristic: [{ ez: 'шт', name: 'Рекомендуемый остаток', znach: 0 }, { ez: 'шт', name: 'Минимальный остаток', znach: 0 }],
          listDetal: [], listPokDet: [], materialList: [], listCbed: [specification(assemblies[index], 1)],
          techProcessID: 'null', fileBase: [], attention: false, is_custom: 'false', discontinued: false,
        }));
        await fixture!.buyer(suffix);
        for (let index = 0; index < 2; index++) orders.push(await fixture!.order(items[index], index + 2, `${suffix}-order-${index}`));
      });

      const query = async (entityType: string, entityId: number, overrides: Row = {}): Promise<Row[]> => {
        const response = await shipments.getItemsByEntity(request, entityType, entityId, token,
          { childType: 'detal', childId: detail.id, ...overrides });
        expectStatusIn(response, [201]);
        expect(Array.isArray(response.data)).toBe(true);
        return response.data;
      };
      const ids = (rows: Row[]) => rows.map(row => Number(row.id)).sort((a, b) => a - b);
      const metrics = (rows: Row[]) => rows.map(row => ({ id: Number(row.id), need: row.needForOrder, deficit: row.deficitForOrder }));
      let baseline: Row[];

      await test.step('Дождаться связей заказов и проверить общую потребность 4 и 9 без остатков', async () => {
        const ready = await eventually(() => query('detal', detail.id), rows => ids(rows).join() === [...orders].sort((a, b) => a - b).join() &&
          rows.every(row => Number(row.needForOrder) === (Number(row.id) === orders[0] ? 4 : 9)),
        { attempts: 40, intervalMs: 1000 });
        expect(ready, 'Both own orders and calculated detail demand must become available').toBeTruthy();
        baseline = ready!;
        for (const row of baseline) expect(Number(row.deficitForOrder)).toBe(-Number(row.needForOrder));
      });

      await test.step('Каждый родитель возвращает только свой заказ и сохраняет расчёт общей детали', async () => {
        for (let index = 0; index < 2; index++) {
          for (const [type, parent] of [['cbed', assemblies[index]], ['product', items[index]]] as const) {
            const rows = await query(type, parent.id);
            expect(ids(rows)).toEqual([orders[index]]);
            expect(metrics(rows)).toEqual(metrics(baseline.filter(row => Number(row.id) === orders[index])));
            for (const row of rows) {
              expect(row.entityType).toBe(type);
              expect(Number(row.entityId)).toBe(parent.id);
            }
          }
          expect(ids(await query('cbed', assemblies[index].id, { childType: 'cbed', childId: assemblies[index].id }))).toEqual([orders[index]]);
          expect(ids(await query('cbed', assemblies[index].id, { shipmentId: orders[index] }))).toEqual([orders[index]]);
          expect(await query('cbed', assemblies[index].id, { shipmentId: orders[1 - index] })).toEqual([]);
        }
        expect(await query('cbed', assemblies[2].id)).toEqual([]);
        expect(await query('cbed', assemblies[2].id, { childType: 'cbed', childId: assemblies[2].id })).toEqual([]);
      });

      const expectedTree = (index: number) => ({ itemId: items[index].id, itemType: 'Product', isRelative: false,
        childrens: [{ itemId: assemblies[index].id, itemType: 'Cbed', isRelative: true,
          childrens: [{ itemId: detail.id, itemType: 'Detal', isRelative: false, childrens: [] }] }] });
      await test.step('Дерево содержит только два действительных пути заказов', async () => {
        const ready = await eventually(async () => checked(await neo4j.getRelativesStairs(request, 'detal', detail.id, token)),
          data => Array.isArray(data?.shipments) && data.shipments.length === 2,
        { attempts: 30, intervalMs: 1000 });
        expect(ready?.shipments).toEqual(expect.arrayContaining([expectedTree(0), expectedTree(1)]));
        expect(ready?.shipments).toHaveLength(2);
      });

      await test.step('Архивный заказ исчезает из выдачи родителя и дерева', async () => {
        await fixture!.archiveOrder(orders[0]);
        const ready = await eventually(() => query('detal', detail.id), rows => ids(rows).join() === String(orders[1]),
          { attempts: 30, intervalMs: 1000 });
        expect(ids(ready ?? [])).toEqual([orders[1]]);
        expect(await query('cbed', assemblies[0].id)).toEqual([]);
        expect(await query('cbed', assemblies[0].id, { shipmentId: orders[0] })).toEqual([]);
        const tree = await eventually(async () => checked(await neo4j.getRelativesStairs(request, 'detal', detail.id, token)),
          data => data?.shipments?.length === 1 && Number(data.shipments[0].itemId) === items[1].id,
        { attempts: 30, intervalMs: 1000 });
        expect(tree?.shipments).toEqual([expectedTree(1)]);
      });
    });
  });
};
