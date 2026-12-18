import { IdeaImageFetcher } from '../src/ideas/idea-images.fetcher.js';
import { FakeImages } from './fake-images.js';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Role } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { hashPassword } from '../src/auth/password.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ShopifyCatalog } from '../src/listings/shopify-catalog.js';
import { setupApp } from '../src/setup-app.js';
import { FxSource } from '../src/analytics/fx.service.js';
import { ShopifyQl } from '../src/analytics/shopifyql.js';
import { FakeFxSource, FakeShopifyQl } from './fake-analytics.js';
import { FelineIdeasClient } from '../src/ideas/feline-ideas.client.js';
import { ListIdeasClient } from '../src/list-ideas/list-ideas.client.js';
import { FakeListIdeas } from './fake-list-ideas.js';
import { FakeBoardArchive } from './fake-board-archive.js';
import { FakeAiImage } from './fake-ai-image.js';
import { AiImageClient } from '../src/board-archive/ai-image.client.js';
import { BoardArchiveClient } from '../src/board-archive/board-archive.client.js';
import { FakeCatalog } from './fake-catalog.js';
import { FakeCollections } from './fake-collections.js';
import { FakeMenus } from './fake-menus.js';
import { ShopifyMenus } from '../src/menus/shopify-menus.js';
import { ShopifyCollections } from '../src/collections/shopify-collections.js';
import { FakeFeline, felineClientFrom } from './fake-feline.js';
import {
  ShopifyAuthError,
  ShopifyClient,
  type StoreInspection,
  type TokenResult,
} from '../src/stores/shopify.client.js';

/** Shopify giả: secret "bad" = sai thông tin; domain chứa "partial" = thiếu scope. */
export class FakeShopify {
  calls: string[] = [];
  failAuthFor = new Set<string>();
  /** Token đã bị Shopify thu hồi (readStore từ chối). */
  revoked = new Set<string>();
  ordersToday = 3;
  /** Quyền app không được cấp. */
  withoutScopes = new Set<string>();
  private seq = 0;

  reset() {
    this.calls = [];
    this.failAuthFor.clear();
    this.revoked.clear();
    this.ordersToday = 3;
    this.withoutScopes.clear();
  }

  async requestToken(domain: string, _clientId: string, secret: string): Promise<TokenResult> {
    this.calls.push(`token:${domain}`);
    if (secret === 'bad' || this.failAuthFor.has(domain)) throw new ShopifyAuthError('Client ID hoặc Client Secret không đúng');
    return { accessToken: `shpat_${domain}_${++this.seq}`, expiresAt: new Date(Date.now() + 86_399_000) };
  }

  async inspect(domain: string, clientId: string, secret: string): Promise<StoreInspection> {
    const token = await this.requestToken(domain, clientId, secret);
    return { token, ...(await this.readStore(domain, token.accessToken)) };
  }

  async readStore(domain: string, token: string): Promise<Omit<StoreInspection, 'token'>> {
    this.calls.push(`read:${domain}`);
    if (this.revoked.has(token)) throw new ShopifyAuthError('Shopify từ chối access token');
    const partial = domain.includes('partial');
    return {
      shopName: `Shop ${domain}`,
      currency: 'USD',
      timezone: 'Asia/Ho_Chi_Minh',
      grantedScopes: partial ? ['write_products'] : ['write_products', 'write_publications', 'write_files', 'write_metaobjects', 'read_themes', 'read_orders', 'read_reports', 'write_inventory', 'read_locations', 'write_online_store_navigation'].filter((x) => !this.withoutScopes.has(x)),
      missingScopes: partial ? ['write_publications', 'write_files', 'write_metaobjects', 'read_themes', 'read_orders', 'read_reports'] : [],
      productsCount: 12,
      ordersToday: this.ordersToday,
      themeName: 'Main theme',
    };
  }
}

export interface TestContext {
  app: INestApplication;
  prisma: PrismaService;
  shopify: FakeShopify;
  catalog: FakeCatalog;
  collections: FakeCollections;
  menus: FakeMenus;
  ql: FakeShopifyQl;
  feline: FakeFeline;
  images: FakeImages;
  listIdeas: FakeListIdeas;
  board: FakeBoardArchive;
  ai: FakeAiImage;
}

export async function createTestApp(): Promise<TestContext> {
  const shopify = new FakeShopify();
  const catalog = new FakeCatalog();
  const collections = new FakeCollections();
  const menus = new FakeMenus(collections);
  const ql = new FakeShopifyQl();
  const feline = new FakeFeline();
  const images = new FakeImages();
  const listIdeas = new FakeListIdeas();
  listIdeas.reset();
  const board = new FakeBoardArchive();
  await board.reset();
  const ai = new FakeAiImage();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ShopifyClient)
    .useValue(shopify)
    .overrideProvider(ShopifyCatalog)
    .useValue(catalog)
    .overrideProvider(ShopifyCollections)
    .useValue(collections)
    .overrideProvider(ShopifyMenus)
    .useValue(menus)
    .overrideProvider(ShopifyQl)
    .useValue(ql)
    .overrideProvider(FxSource)
    .useValue(new FakeFxSource())
    .overrideProvider(FelineIdeasClient)
    .useValue(felineClientFrom(feline))
    .overrideProvider(IdeaImageFetcher)
    .useValue(images)
    .overrideProvider(ListIdeasClient)
    .useValue(listIdeas)
    .overrideProvider(BoardArchiveClient)
    .useValue(board)
    .overrideProvider(AiImageClient)
    .useValue(ai)
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  setupApp(app);
  await app.init();
  return { app, prisma: app.get(PrismaService), shopify, catalog, collections, menus, ql, feline, images, listIdeas, board, ai };
}

export async function resetDb(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE mockup_renders, mockup_designs, mockup_scenes, archive_refreshes, archive_images, archive_cards, archive_boards, archive_runs, list_idea_crawl_items, list_idea_crawls, list_idea_products, list_idea_shops, audit_logs, listing_batch_items, listing_batches, idea_images, idea_products, idea_stores, idea_sync_runs, analytics_daily, analytics_breakdowns, fx_rates, listing_targets, listings, uploads, banned_keywords, templates, stores, users RESTART IDENTITY CASCADE');
}

export async function createUser(
  prisma: PrismaService,
  opts: { email: string; role?: Role; password?: string; mustChangePassword?: boolean; name?: string },
) {
  return prisma.user.create({
    data: {
      email: opts.email,
      name: opts.name ?? opts.email.split('@')[0]!,
      role: opts.role ?? 'USER',
      passwordHash: await hashPassword(opts.password ?? 'Password-123'),
      mustChangePassword: opts.mustChangePassword ?? false,
    },
  });
}

/** Agent giữ cookie phiên giữa các request. */
export async function loginAs(app: INestApplication, email: string, password = 'Password-123') {
  const agent = request.agent(app.getHttpServer());
  const res = await agent.post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`Đăng nhập ${email} thất bại: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}
