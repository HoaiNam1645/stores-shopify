import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma, Store } from '@prisma/client';
import { StoreAccessService } from '../access/store-access.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CryptoService } from '../common/crypto.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  normalizeDomain,
  ShopifyAuthError,
  ShopifyClient,
  ShopifyRequestError,
  type StoreInspection,
} from './shopify.client.js';
import type { CreateStoreDto, UpdateStoreDto, VerifyStoreDto } from './stores.dto.js';

export interface StoreView {
  id: string;
  name: string;
  domain: string;
  status: Store['status'];
  shopName: string | null;
  currency: string | null;
  timezone: string | null;
  themeName: string | null;
  missingScopes: string[];
  productsCount: number | null;
  ordersToday: number | null;
  lastCheckedAt: Date | null;
  lastError: string | null;
  createdAt: Date;
  /** Chỉ Admin */
  clientIdPreview?: string;
  grantedScopes?: string[];
  tokenExpiresAt?: Date | null;
  memberCount?: number;
}

export type InspectionView = Omit<StoreInspection, 'token'> & { domain: string };

const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;

@Injectable()
export class StoresService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly shopify: ShopifyClient,
    private readonly audit: AuditService,
    private readonly access: StoreAccessService,
  ) {}

  toView(store: Store, admin: boolean): StoreView {
    const view: StoreView = {
      id: store.id,
      name: store.name,
      domain: store.domain,
      status: store.status,
      shopName: store.shopName,
      currency: store.currency,
      timezone: store.timezone,
      themeName: store.themeName,
      missingScopes: store.missingScopes,
      productsCount: store.productsCount,
      ordersToday: store.ordersToday,
      lastCheckedAt: store.lastCheckedAt,
      lastError: store.lastError,
      createdAt: store.createdAt,
    };
    if (admin) {
      view.clientIdPreview = `••••${store.clientId.slice(-4)}`;
      view.grantedScopes = store.grantedScopes;
      view.tokenExpiresAt = store.tokenExpiresAt;
    }
    return view;
  }

  /** Admin: mọi store, kèm số User được gán. User: chỉ store được gán. */
  async listFor(user: AuthUser): Promise<StoreView[]> {
    const admin = user.role === 'ADMIN';
    const stores = await this.prisma.store.findMany({
      where: this.access.storeFilter(user),
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { members: true } } },
    });
    return stores.map(({ _count, ...s }) => {
      const view = this.toView(s, admin);
      if (admin) view.memberCount = _count.members;
      return view;
    });
  }

  async get(id: string): Promise<Store> {
    const store = await this.prisma.store.findUnique({ where: { id } });
    if (!store) throw new NotFoundException('Không tìm thấy store');
    return store;
  }

  /** Kiểm tra kết nối mà không lưu. */
  async verify(dto: VerifyStoreDto): Promise<InspectionView> {
    const domain = this.domainOrThrow(dto.domain);
    const { token: _token, ...rest } = await this.inspectOrThrow(domain, dto.clientId, dto.clientSecret);
    return { domain, ...rest };
  }

  async create(dto: CreateStoreDto, actorId: string): Promise<Store> {
    const domain = this.domainOrThrow(dto.domain);
    if (await this.prisma.store.findUnique({ where: { domain } })) {
      throw new ConflictException(`Store ${domain} đã có trong hệ thống`);
    }
    const info = await this.inspectOrThrow(domain, dto.clientId, dto.clientSecret);
    const store = await this.prisma.store.create({
      data: {
        name: dto.name,
        domain,
        clientId: dto.clientId,
        clientSecretEnc: this.crypto.encrypt(dto.clientSecret),
        ...this.inspectionData(info),
      },
    });
    await this.audit.record({ actorId, action: 'store.created', targetType: 'store', targetId: store.id, meta: { domain } });
    return store;
  }

  async update(id: string, dto: UpdateStoreDto, actorId: string): Promise<Store> {
    const store = await this.get(id);
    const data: Prisma.StoreUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;

    const credentialsChanged =
      (dto.clientId !== undefined && dto.clientId !== store.clientId) || dto.clientSecret !== undefined;
    if (credentialsChanged) {
      const clientId = dto.clientId ?? store.clientId;
      const secret = dto.clientSecret ?? this.crypto.decrypt(store.clientSecretEnc);
      const info = await this.inspectOrThrow(store.domain, clientId, secret);
      data.clientId = clientId;
      data.clientSecretEnc = this.crypto.encrypt(secret);
      Object.assign(data, this.inspectionData(info));
    }

    const updated = await this.prisma.store.update({ where: { id }, data });
    await this.audit.record({
      actorId,
      action: 'store.updated',
      targetType: 'store',
      targetId: id,
      meta: { name: dto.name ?? null, credentialsChanged },
    });
    return updated;
  }

  async remove(id: string, actorId: string): Promise<void> {
    const store = await this.get(id);
    await this.prisma.store.delete({ where: { id } });
    await this.audit.record({ actorId, action: 'store.deleted', targetType: 'store', targetId: id, meta: { domain: store.domain } });
  }

  /** Kiểm tra lại kết nối và cập nhật số liệu. Lỗi xác thực được lưu vào trạng thái, không ném ra. */
  async recheck(id: string, actorId: string): Promise<Store> {
    const store = await this.get(id);
    const secret = this.crypto.decrypt(store.clientSecretEnc);
    let data: Prisma.StoreUpdateInput;
    try {
      const info = await this.shopify.inspect(store.domain, store.clientId, secret);
      data = this.inspectionData(info);
    } catch (err) {
      if (err instanceof ShopifyAuthError) {
        data = { status: 'TOKEN_ERROR', lastError: err.message, lastCheckedAt: new Date(), accessTokenEnc: null, tokenExpiresAt: null };
      } else if (err instanceof ShopifyRequestError) {
        data = { lastError: err.message, lastCheckedAt: new Date() };
      } else {
        throw err;
      }
    }
    const updated = await this.prisma.store.update({ where: { id }, data });
    await this.audit.record({ actorId, action: 'store.rechecked', targetType: 'store', targetId: id, meta: { status: updated.status } });
    return updated;
  }

  /**
   * Làm mới trạng thái và số liệu cho job định kỳ: dùng lại token còn hạn, token bị từ chối thì xin lại một lần.
   * Không ghi audit (chạy mỗi vài phút). Lỗi được lưu vào trạng thái store, không ném ra.
   */
  async sync(id: string): Promise<Store> {
    const store = await this.get(id);
    let data: Prisma.StoreUpdateInput;
    try {
      let cached = this.cachedToken(store);
      let token = cached ?? (await this.requestAndStoreToken(store));
      let info: Omit<StoreInspection, 'token'>;
      try {
        info = await this.shopify.readStore(store.domain, token);
      } catch (err) {
        if (!(err instanceof ShopifyAuthError) || !cached) throw err;
        cached = null;
        token = await this.requestAndStoreToken(store);
        info = await this.shopify.readStore(store.domain, token);
      }
      data = { status: 'CONNECTED', ...info, lastCheckedAt: new Date(), lastError: null };
    } catch (err) {
      if (err instanceof ShopifyAuthError) {
        data = { status: 'TOKEN_ERROR', lastError: err.message, lastCheckedAt: new Date(), accessTokenEnc: null, tokenExpiresAt: null };
      } else if (err instanceof ShopifyRequestError) {
        data = { lastError: err.message, lastCheckedAt: new Date() };
      } else {
        throw err;
      }
    }
    return this.prisma.store.update({ where: { id }, data });
  }

  private cachedToken(store: Store): string | null {
    if (!store.accessTokenEnc) return null;
    if (store.tokenExpiresAt && store.tokenExpiresAt.getTime() - Date.now() <= TOKEN_REFRESH_MARGIN_MS) return null;
    return this.crypto.decrypt(store.accessTokenEnc);
  }

  private async requestAndStoreToken(store: Store): Promise<string> {
    const token = await this.shopify.requestToken(store.domain, store.clientId, this.crypto.decrypt(store.clientSecretEnc));
    await this.prisma.store.update({
      where: { id: store.id },
      data: { accessTokenEnc: this.crypto.encrypt(token.accessToken), tokenExpiresAt: token.expiresAt },
    });
    return token.accessToken;
  }

  async revealCredentials(id: string, actorId: string): Promise<{ clientId: string; clientSecret: string }> {
    const store = await this.get(id);
    await this.audit.record({ actorId, action: 'store.credentials_viewed', targetType: 'store', targetId: id });
    return { clientId: store.clientId, clientSecret: this.crypto.decrypt(store.clientSecretEnc) };
  }

  /** Access token còn hạn; tự lấy token mới nếu sắp hết hạn. Dùng cho các module gọi Shopify sau này. */
  async getAccessToken(id: string): Promise<{ domain: string; token: string }> {
    const store = await this.get(id);
    const fresh =
      store.accessTokenEnc &&
      (!store.tokenExpiresAt || store.tokenExpiresAt.getTime() - Date.now() > TOKEN_REFRESH_MARGIN_MS);
    if (fresh) return { domain: store.domain, token: this.crypto.decrypt(store.accessTokenEnc!) };

    try {
      const token = await this.shopify.requestToken(store.domain, store.clientId, this.crypto.decrypt(store.clientSecretEnc));
      await this.prisma.store.update({
        where: { id },
        data: { accessTokenEnc: this.crypto.encrypt(token.accessToken), tokenExpiresAt: token.expiresAt, status: 'CONNECTED', lastError: null },
      });
      return { domain: store.domain, token: token.accessToken };
    } catch (err) {
      if (err instanceof ShopifyAuthError) {
        await this.prisma.store.update({ where: { id }, data: { status: 'TOKEN_ERROR', lastError: err.message } });
      }
      throw err;
    }
  }

  private domainOrThrow(input: string): string {
    const domain = normalizeDomain(input);
    if (!domain) throw new BadRequestException('Domain phải có dạng ten-store.myshopify.com');
    return domain;
  }

  private async inspectOrThrow(domain: string, clientId: string, secret: string): Promise<StoreInspection> {
    try {
      return await this.shopify.inspect(domain, clientId, secret);
    } catch (err) {
      if (err instanceof ShopifyAuthError) throw new UnprocessableEntityException(err.message);
      if (err instanceof ShopifyRequestError) throw new BadGatewayException(err.message);
      throw err;
    }
  }

  private inspectionData(info: StoreInspection) {
    return {
      status: 'CONNECTED' as const,
      accessTokenEnc: this.crypto.encrypt(info.token.accessToken),
      tokenExpiresAt: info.token.expiresAt,
      shopName: info.shopName,
      currency: info.currency,
      timezone: info.timezone,
      themeName: info.themeName,
      grantedScopes: info.grantedScopes,
      missingScopes: info.missingScopes,
      productsCount: info.productsCount,
      ordersToday: info.ordersToday,
      lastCheckedAt: new Date(),
      lastError: null,
    };
  }
}
