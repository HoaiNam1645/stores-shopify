import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { Store } from '@prisma/client';
import { z } from 'zod';
import { StoreAccessService } from '../access/store-access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { parseOrThrow } from '../common/zod.js';
import { ShopifyUserError } from '../listings/shopify-catalog.js';
import { ShopifyAuthError, ShopifyRequestError } from '../stores/shopify.client.js';
import { StoresService } from '../stores/stores.service.js';
import { buildItems, countItems, flatten, menuHash, menuItemsSchema, type Menu, type MenuItemInput } from './menu-tree.js';
import { ShopifyMenus, type CollectionStatus } from './shopify-menus.js';

/** Chỉ màn Menu cần: cố ý không nằm trong REQUIRED_SCOPES, PUBLISH_SCOPES để store đang chạy không bị coi là thiếu quyền. */
export const READ_SCOPE = 'read_online_store_navigation';
export const WRITE_SCOPE = 'write_online_store_navigation';

const title = z.string().trim().min(1, 'Nhập tên menu').max(255);
const handle = z.string().trim().max(255).regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/, 'Handle chỉ gồm chữ thường, số và dấu -');
const createSchema = z.object({ title, handle, items: menuItemsSchema });
const updateSchema = z.object({ hash: z.string().regex(/^[0-9a-f]{64}$/, 'Thiếu dấu vân tay của menu, tải lại trang'), title, handle: handle.optional(), items: menuItemsSchema });

const gid = (id: string) => `gid://shopify/Menu/${id}`;
type Session = { store: Store; domain: string; token: string };

@Injectable()
export class MenusService {
  constructor(
    private readonly access: StoreAccessService,
    private readonly stores: StoresService,
    private readonly shop: ShopifyMenus,
    private readonly audit: AuditService,
  ) {}

  async list(storeId: string, actor: AuthUser) {
    return this.on(storeId, actor, 'read', async (s) => {
      const menus = await this.shop.list(s.domain, s.token);
      const rank = (m: { handle: string; isDefault: boolean }) => (m.handle === 'main-menu' ? 0 : m.isDefault ? 1 : 2);
      return { menus: menus.sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title)), canWrite: s.store.grantedScopes.includes(WRITE_SCOPE) };
    });
  }

  async get(storeId: string, id: string, actor: AuthUser) {
    return this.on(storeId, actor, 'read', async (s) => ({ ...(await this.view(s, gid(id))), canWrite: s.store.grantedScopes.includes(WRITE_SCOPE) }));
  }

  async create(storeId: string, body: unknown, actor: AuthUser) {
    const dto = parseOrThrow(createSchema, body);
    const { items, errors } = buildItems(dto.items as MenuItemInput[], []);
    if (errors.length) throw new BadRequestException(errors);
    return this.on(storeId, actor, 'write', async (s) => {
      let id: string;
      try {
        id = await this.shop.create(s.domain, s.token, { title: dto.title, handle: dto.handle, items });
      } catch (err) {
        if (err instanceof ShopifyRequestError && err.uncertain) {
          throw new BadGatewayException(`${err.message}. Không rõ Shopify đã tạo menu chưa: mở danh sách Menu kiểm tra trước khi bấm tạo lại.`);
        }
        throw err;
      }
      // Đã tạo xong trên store: lỗi từ đây chỉ là cảnh báo. Báo thất bại thì người dùng bấm lại, ra menu thứ hai.
      await this.record('menu.create', s, id, dto.title, actor, { handle: dto.handle, added: countItems(items) });
      return { id, ...(await this.viewQuietly(s, id, 'Đã tạo menu')) };
    });
  }

  async update(storeId: string, id: string, body: unknown, actor: AuthUser) {
    const dto = parseOrThrow(updateSchema, body);
    return this.on(storeId, actor, 'write', async (s) => {
      const cur = await this.detail(s, gid(id));
      if (menuHash(cur) !== dto.hash) throw new ConflictException('Menu đã thay đổi trên Shopify. Tải lại trang rồi sửa lại.');
      const newHandle = dto.handle !== undefined && dto.handle !== cur.handle ? dto.handle : undefined;
      if (newHandle && cur.isDefault) throw new BadRequestException(['Menu mặc định của Shopify không đổi được handle']);
      const { items, diff, errors } = buildItems(dto.items as MenuItemInput[], cur.items);
      if (errors.length) throw new BadRequestException(errors);
      try {
        await this.shop.update(s.domain, s.token, cur.id, { title: dto.title, ...(newHandle ? { handle: newHandle } : {}), items });
      } catch (err) {
        if (err instanceof ShopifyRequestError && err.uncertain) {
          throw new BadGatewayException(`${err.message}. Không rõ Shopify đã lưu menu chưa: tải lại trang kiểm tra trước khi lưu lại.`);
        }
        throw err;
      }
      await this.record('menu.update', s, cur.id, dto.title, actor, { handle: newHandle ?? cur.handle, ...diff });
      return this.viewQuietly(s, cur.id, 'Đã lưu menu');
    });
  }

  async remove(storeId: string, id: string, actor: AuthUser) {
    return this.on(storeId, actor, 'write', async (s) => {
      const cur = await this.detail(s, gid(id));
      if (cur.isDefault) throw new UnprocessableEntityException('Menu mặc định của Shopify không xoá được');
      await this.shop.remove(s.domain, s.token, cur.id);
      await this.record('menu.delete', s, cur.id, cur.title, actor, { handle: cur.handle, removed: countItems(cur.items) });
      return { ok: true };
    });
  }

  // ---------------------------------------------------------------- nội bộ

  private async on<T>(storeId: string, actor: AuthUser, mode: 'read' | 'write', fn: (s: Session) => Promise<T>): Promise<T> {
    await this.access.assertAccess(actor, storeId);
    const store = await this.stores.get(storeId);
    if (store.status !== 'CONNECTED') throw new UnprocessableEntityException(`${store.name}: mất kết nối Shopify, Admin cần kiểm tra lại store`);
    const has = (scope: string) => store.grantedScopes.includes(scope);
    if (!has(WRITE_SCOPE) && (mode === 'write' || !has(READ_SCOPE))) throw this.missingScope(store);
    try {
      const { domain, token } = await this.stores.getAccessToken(storeId);
      return await fn({ store, domain, token });
    } catch (err) {
      if (err instanceof ShopifyUserError) throw new UnprocessableEntityException(`Shopify từ chối: ${err.message}`);
      // Quyền vừa bị gỡ trên Shopify, danh sách quyền lưu ở đây chưa kịp cập nhật.
      if (err instanceof ShopifyRequestError && /access denied/i.test(err.message)) throw this.missingScope(store);
      if (err instanceof ShopifyAuthError || err instanceof ShopifyRequestError) throw new BadGatewayException(err.message);
      throw err;
    }
  }

  private missingScope(store: Store) {
    return new ForbiddenException({
      statusCode: 403,
      code: 'MENU_SCOPE_MISSING',
      message: `${store.name}: app Shopify chưa có quyền sửa menu. Admin thêm scope ${READ_SCOPE} và ${WRITE_SCOPE} cho app, duyệt quyền trên store, rồi bấm “Kiểm tra lại” ở trang Store.`,
    });
  }

  private async detail(s: Session, id: string): Promise<Menu> {
    const m = await this.shop.detail(s.domain, s.token, id);
    if (!m) throw new NotFoundException('Không tìm thấy menu trên store (có thể đã bị xoá)');
    return m;
  }

  private async view(s: Session, id: string) {
    const menu = await this.detail(s, id);
    const ids = [...new Set(flatten(menu.items).flatMap((i) => (i.type === 'COLLECTION' && i.resourceId ? [i.resourceId] : [])))];
    // Chỉ để cảnh báo: không đọc được thì vẫn mở menu.
    const collections: Record<string, CollectionStatus | null> = await this.shop.collections(s.domain, s.token, ids).catch(() => ({}));
    return { menu: { ...menu, hash: menuHash(menu) }, collections };
  }

  private async viewQuietly(s: Session, id: string, done: string) {
    const v = await this.view(s, id).catch(() => null);
    return v ? { ...v, warning: null } : { menu: null, collections: {}, warning: `${done} nhưng chưa đọc lại được từ Shopify. Tải lại trang sau ít giây.` };
  }

  private record(action: string, s: Session, id: string, menuTitle: string, actor: AuthUser, meta: Record<string, string | number>) {
    return this.audit.record({ actorId: actor.id, action, targetType: 'menu', targetId: id, meta: { store: s.domain, title: menuTitle, ...meta } });
  }
}
