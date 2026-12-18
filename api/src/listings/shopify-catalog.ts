import { Injectable } from '@nestjs/common';
import { ShopifyClient, ShopifyRequestError, type GraphqlResult } from '../stores/shopify.client.js';
import { BRAND_NAME, BRAND_SLUG } from '../common/brand.js';

/** Lỗi nghiệp vụ Shopify trả về (userErrors): sai dữ liệu, handle trùng… Thông báo hiển thị được cho người dùng. */
export class ShopifyUserError extends Error {
  constructor(
    message: string,
    public readonly codes: string[] = [],
  ) {
    super(message);
  }
}

export const LISTING_NS = BRAND_SLUG;
export const LISTING_ID_KEY = 'listing_id';
export const PERSONALIZATION_KEY = 'personalization';

export interface StagedFile {
  filename: string;
  mimeType: string;
  data: Buffer;
}

export interface MediaState {
  id: string;
  status: 'UPLOADED' | 'PROCESSING' | 'READY' | 'FAILED';
  errors: string[];
}

export interface ShopProductState {
  status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED' | 'UNLISTED';
  title: string;
  handle: string;
}

export interface ProductInfo {
  id: string;
  handle: string;
  onlineStoreUrl: string | null;
}

export interface ReviewDefinition {
  fields: Set<string>;
}

export interface ProductReviewReference {
  id: string;
  handle: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Các lệnh Shopify dùng khi đăng sản phẩm. Mọi truy vấn ở đây đã chạy thử trên store thật (API 2026-10):
 * - customId cần metafield definition kiểu "id"; KHÔNG gửi metafields trong productSet (METAFIELD_MISMATCH),
 *   Shopify tự ghi macor.listing_id từ identifier.
 * - productSet bất đồng bộ + productOperation; ảnh đã lên dùng lại theo id thì không bị nhân đôi.
 * - collectionAddProducts không còn ở 2026-10: dùng productUpdate.collectionsToJoin (chỉ thêm, không gỡ).
 */
@Injectable()
export class ShopifyCatalog {
  /** Store đã có đủ metafield definition (khỏi kiểm tra lại mỗi lần đăng). */
  private readonly definitionsReady = new Set<string>();
  private readonly publicationCache = new Map<string, { id: string | null; at: number }>();

  private readonly locationCache = new Map<string, { location: { id: string; name: string } | null; at: number }>();

  constructor(private readonly client: ShopifyClient) {}

  /** Chạy GraphQL, ném lỗi rõ ràng khi có lỗi cấp truy vấn. */
  async q<T>(domain: string, token: string, query: string, variables?: Record<string, unknown>, opts?: { once?: boolean }): Promise<T> {
    const r: GraphqlResult<T> = await this.client.graphql<T>(domain, token, query, variables, opts);
    if (r.errors.length || !r.data) throw new ShopifyRequestError(r.errors.map((e) => e.message).join('; ') || 'Shopify không trả dữ liệu');
    return r.data;
  }

  userErrors(errs: { message: string; code?: string | null; field?: string[] | null }[] | undefined) {
    if (errs?.length) throw new ShopifyUserError(errs.map((e) => e.message).join('; '), errs.map((e) => e.code ?? '').filter(Boolean));
  }

  /** Tạo 2 metafield definition nếu store chưa có. */
  async ensureDefinitions(domain: string, token: string): Promise<void> {
    if (this.definitionsReady.has(domain)) return;
    const d = await this.q<{ metafieldDefinitions: { nodes: { key: string; type: { name: string } }[] } }>(
      domain,
      token,
      `query { metafieldDefinitions(first: 20, ownerType: PRODUCT, namespace: "${LISTING_NS}") { nodes { key type { name } } } }`,
    );
    const have = new Map(d.metafieldDefinitions.nodes.map((n) => [n.key, n.type.name]));
    const wanted = [
      { key: LISTING_ID_KEY, type: 'id', name: `${BRAND_NAME}: mã lượt đăng`, description: `Khoá chống tạo trùng khi ${BRAND_NAME} đăng lại` },
      { key: PERSONALIZATION_KEY, type: 'json', name: `${BRAND_NAME}: form cá nhân hoá`, description: 'Cấu hình form cá nhân hoá cho block mc-personalize' },
    ];
    for (const w of wanted) {
      const existing = have.get(w.key);
      if (existing === w.type) continue;
      if (existing) throw new ShopifyUserError(`Metafield ${LISTING_NS}.${w.key} trên store đang là kiểu ${existing}, cần kiểu ${w.type}. Xoá định nghĩa cũ trong Shopify admin rồi thử lại.`);
      const r = await this.q<{ metafieldDefinitionCreate: { userErrors: { message: string; code: string }[] } }>(
        domain,
        token,
        'mutation($d: MetafieldDefinitionInput!) { metafieldDefinitionCreate(definition: $d) { userErrors { message code } } }',
        { d: { namespace: LISTING_NS, key: w.key, type: w.type, name: w.name, description: w.description, ownerType: 'PRODUCT' } },
      );
      // TAKEN = vừa được tạo song song: coi như đã có.
      const errs = r.metafieldDefinitionCreate.userErrors.filter((e) => e.code !== 'TAKEN');
      this.userErrors(errs);
    }
    this.definitionsReady.add(domain);
  }

  /** Publication của kênh Online Store (nhận diện qua handle kênh, không qua tên). Cache 10 phút. */
  async onlineStorePublication(domain: string, token: string): Promise<string | null> {
    const hit = this.publicationCache.get(domain);
    if (hit && Date.now() - hit.at < 600_000) return hit.id;
    const d = await this.q<{ publications: { nodes: { id: string; channels: { nodes: { handle: string }[] } }[] } }>(
      domain,
      token,
      '{ publications(first: 50) { nodes { id channels(first: 5) { nodes { handle } } } } }',
    );
    const id = d.publications.nodes.find((p) => p.channels.nodes.some((c) => c.handle === 'online_store'))?.id ?? null;
    this.publicationCache.set(domain, { id, at: Date.now() });
    return id;
  }

  /** Kho hàng mặc định của store (nơi ghi số lượng). Cache 10 phút. */
  async defaultLocation(domain: string, token: string): Promise<{ id: string; name: string } | null> {
    const hit = this.locationCache.get(domain);
    if (hit && Date.now() - hit.at < 600_000) return hit.location;
    const d = await this.q<{ location: { id: string; name: string } | null }>(domain, token, '{ location { id name } }');
    this.locationCache.set(domain, { location: d.location, at: Date.now() });
    return d.location;
  }

  /**
   * Collection theo handle. smart = collection tự động (có điều kiện): không dùng collectionsToJoin được,
   * sản phẩm tự vào nếu khớp điều kiện.
   */
  async collectionsByHandle(domain: string, token: string, handles: string[]): Promise<{ found: { handle: string; id: string; title: string; smart: boolean }[]; missing: string[] }> {
    const found: { handle: string; id: string; title: string; smart: boolean }[] = [];
    const missing: string[] = [];
    // Gộp nhiều handle trong một truy vấn bằng alias.
    for (let i = 0; i < handles.length; i += 20) {
      const chunk = handles.slice(i, i + 20);
      const query = `query(${chunk.map((_, j) => `$h${j}: String!`).join(', ')}) { ${chunk
        .map((_, j) => `c${j}: collectionByIdentifier(identifier: { handle: $h${j} }) { id title sources { __typename ... on CollectionConditionsSource { inclusion { conditions { id } } } } ruleSet { appliedDisjunctively } }`)
        .join(' ')} }`;
      const d = await this.q<Record<string, { id: string; title: string; ruleSet: unknown; sources: { inclusion?: { conditions: unknown[] } }[] } | null>>(domain, token, query, Object.fromEntries(chunk.map((h, j) => [`h${j}`, h])));
      chunk.forEach((h, j) => {
        const c = d[`c${j}`];
        if (c) found.push({ handle: h, id: c.id, title: c.title, smart: c.ruleSet !== null || c.sources.some((s) => (s.inclusion?.conditions.length ?? 0) > 0) });
        else missing.push(h);
      });
    }
    return { found, missing };
  }

  /** null = không đọc được theme (thiếu read_themes). */
  async themeTemplateExists(domain: string, token: string, suffix: string): Promise<boolean | null> {
    try {
      const d = await this.q<{ themes: { nodes: { files: { nodes: { filename: string }[] } }[] } }>(
        domain,
        token,
        'query($f: [String!]!) { themes(first: 1, roles: [MAIN]) { nodes { files(first: 5, filenames: $f) { nodes { filename } } } } }',
        { f: [`templates/product.${suffix}.json`, `templates/product.${suffix}.liquid`] },
      );
      return (d.themes.nodes[0]?.files.nodes.length ?? 0) > 0;
    } catch {
      return null;
    }
  }

  /** Sản phẩm đang dùng handle này (nếu có) và mã lượt đăng của nó. */
  async productByHandle(domain: string, token: string, handle: string): Promise<{ id: string; listingId: string | null } | null> {
    const d = await this.q<{ productByIdentifier: { id: string; metafield: { value: string } | null } | null }>(
      domain,
      token,
      `query($h: String!) { productByIdentifier(identifier: { handle: $h }) { id metafield(namespace: "${LISTING_NS}", key: "${LISTING_ID_KEY}") { value } } }`,
      { h: handle },
    );
    const p = d.productByIdentifier;
    return p ? { id: p.id, listingId: p.metafield?.value ?? null } : null;
  }

  async productByListing(domain: string, token: string, listingId: string): Promise<ProductInfo | null> {
    const d = await this.q<{ productByIdentifier: ProductInfo | null }>(
      domain,
      token,
      `query($v: String!) { productByIdentifier(identifier: { customId: { namespace: "${LISTING_NS}", key: "${LISTING_ID_KEY}", value: $v } }) { id handle onlineStoreUrl } }`,
      { v: listingId },
    );
    return d.productByIdentifier;
  }

  /** Tải ảnh lên vùng tạm của Shopify; trả resourceUrl dùng làm originalSource. */
  async stageImages(domain: string, token: string, files: StagedFile[]): Promise<string[]> {
    if (!files.length) return [];
    const d = await this.q<{ stagedUploadsCreate: { stagedTargets: { url: string; resourceUrl: string; parameters: { name: string; value: string }[] }[]; userErrors: { message: string }[] } }>(
      domain,
      token,
      'mutation($i: [StagedUploadInput!]!) { stagedUploadsCreate(input: $i) { stagedTargets { url resourceUrl parameters { name value } } userErrors { message } } }',
      { i: files.map((f) => ({ resource: 'IMAGE', filename: f.filename, mimeType: f.mimeType, httpMethod: 'POST' })) },
    );
    this.userErrors(d.stagedUploadsCreate.userErrors);
    const targets = d.stagedUploadsCreate.stagedTargets;
    await Promise.all(
      files.map(async (f, i) => {
        const t = targets[i]!;
        const form = new FormData();
        for (const p of t.parameters) form.append(p.name, p.value);
        form.append('file', new Blob([new Uint8Array(f.data)], { type: f.mimeType }), f.filename);
        for (let attempt = 1; ; attempt++) {
          try {
            const res = await fetch(t.url, { method: 'POST', body: form, signal: AbortSignal.timeout(120_000) });
            if (res.ok) return;
            if (attempt >= 3 || res.status < 500) throw new ShopifyRequestError(`Tải ảnh ${f.filename} lên Shopify thất bại (${res.status})`);
          } catch (err) {
            if (err instanceof ShopifyRequestError) throw err;
            if (attempt >= 3) throw new ShopifyRequestError(`Không tải được ảnh ${f.filename} lên Shopify`);
          }
          await sleep(1000 * attempt);
        }
      }),
    );
    return targets.map((t) => t.resourceUrl);
  }

  /** productSet bất đồng bộ theo customId, chờ xong. Trả id sản phẩm. */
  async productSet(domain: string, token: string, input: Record<string, unknown>, listingId: string, timeoutMs = 300_000): Promise<string> {
    const d = await this.q<{ productSet: { productSetOperation: { id: string } | null; userErrors: { message: string; code: string; field: string[] }[] } }>(
      domain,
      token,
      'mutation($input: ProductSetInput!, $id: ProductSetIdentifiers) { productSet(input: $input, identifier: $id, synchronous: false) { productSetOperation { id } userErrors { code field message } } }',
      { input, id: { customId: { namespace: LISTING_NS, key: LISTING_ID_KEY, value: listingId } } },
    );
    this.userErrors(d.productSet.userErrors);
    const opId = d.productSet.productSetOperation?.id;
    if (!opId) throw new ShopifyRequestError('Shopify không trả mã thao tác productSet');
    const started = Date.now();
    for (let wait = 800; ; wait = Math.min(5000, wait * 1.5)) {
      await sleep(wait);
      const op = await this.q<{ productOperation: { status: string; product: { id: string } | null; userErrors?: { message: string; code: string }[] } | null }>(
        domain,
        token,
        'query($id: ID!) { productOperation(id: $id) { status product { id } ... on ProductSetOperation { userErrors { code message } } } }',
        { id: opId },
      );
      const o = op.productOperation;
      if (o?.status === 'COMPLETE') {
        this.userErrors(o.userErrors);
        if (!o.product) throw new ShopifyRequestError('Shopify báo xong nhưng không có sản phẩm');
        return o.product.id;
      }
      if (Date.now() - started > timeoutMs) throw new ShopifyRequestError('Shopify xử lý quá lâu (quá 5 phút). Thử lại sau; thử lại không tạo sản phẩm trùng.');
    }
  }

  /** Chờ mọi ảnh của sản phẩm xử lý xong. Trả danh sách media theo thứ tự trên sản phẩm. */
  async waitMedia(domain: string, token: string, productId: string, timeoutMs = 180_000): Promise<MediaState[]> {
    const started = Date.now();
    for (let wait = 1000; ; wait = Math.min(5000, wait * 1.5)) {
      const d = await this.q<{ product: { media: { nodes: { id: string; status: MediaState['status']; mediaErrors?: { message: string }[] }[] } } | null }>(
        domain,
        token,
        'query($id: ID!) { product(id: $id) { media(first: 250) { nodes { id status ... on MediaImage { mediaErrors { message } } } } } }',
        { id: productId },
      );
      const media = (d.product?.media.nodes ?? []).map((m) => ({ id: m.id, status: m.status, errors: (m.mediaErrors ?? []).map((e) => e.message) }));
      if (media.every((m) => m.status === 'READY' || m.status === 'FAILED')) return media;
      if (Date.now() - started > timeoutMs) return media;
      await sleep(wait);
    }
  }

  async setMetafields(domain: string, token: string, metafields: { ownerId: string; namespace: string; key: string; type: string; value: string }[]): Promise<void> {
    const d = await this.q<{ metafieldsSet: { userErrors: { message: string; code: string }[] } }>(
      domain,
      token,
      'mutation($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { userErrors { field message code } } }',
      { m: metafields },
    );
    this.userErrors(d.metafieldsSet.userErrors);
  }

  /** Kiểm tra data model review mà theme Maconor sử dụng. */
  async reviewDefinition(domain: string, token: string): Promise<ReviewDefinition> {
    const d = await this.q<{
      metaobjectDefinitionByType: { fieldDefinitions: { key: string }[] } | null;
      metafieldDefinitions: { nodes: { key: string; type: { name: string } }[] };
    }>(
      domain,
      token,
      'query { metaobjectDefinitionByType(type: "mc_review") { fieldDefinitions { key } } metafieldDefinitions(first: 10, ownerType: PRODUCT, namespace: "mc_reviews") { nodes { key type { name } } } }',
    );
    const definition = d.metaobjectDefinitionByType;
    if (!definition) throw new ShopifyUserError('Store chưa cài định nghĩa Product review (mc_review). Chạy bộ cài review của theme rồi thử lại.');
    const fields = new Set(definition.fieldDefinitions.map((field) => field.key));
    for (const key of ['author', 'rating', 'body', 'review_date']) {
      if (!fields.has(key)) throw new ShopifyUserError(`Định nghĩa mc_review trên store thiếu trường ${key}. Cập nhật bộ review của theme rồi thử lại.`);
    }
    const metafield = d.metafieldDefinitions.nodes.find((node) => node.key === 'list');
    if (metafield?.type.name !== 'list.metaobject_reference') {
      throw new ShopifyUserError('Store chưa có metafield mc_reviews.list kiểu list.metaobject_reference. Chạy bộ cài review của theme rồi thử lại.');
    }
    return { fields };
  }

  async upsertReview(domain: string, token: string, handle: string, fields: { key: string; value: string }[]): Promise<string> {
    const d = await this.q<{
      metaobjectUpsert: { metaobject: { id: string } | null; userErrors: { message: string; code: string; field: string[] }[] };
    }>(
      domain,
      token,
      'mutation($handle: MetaobjectHandleInput!, $metaobject: MetaobjectUpsertInput!) { metaobjectUpsert(handle: $handle, metaobject: $metaobject) { metaobject { id } userErrors { field message code } } }',
      { handle: { type: 'mc_review', handle }, metaobject: { fields, capabilities: { publishable: { status: 'ACTIVE' } } } },
    );
    this.userErrors(d.metaobjectUpsert.userErrors);
    const id = d.metaobjectUpsert.metaobject?.id;
    if (!id) throw new ShopifyRequestError('Shopify không trả mã review sau khi lưu');
    return id;
  }

  async productReviewReferences(domain: string, token: string, productId: string): Promise<ProductReviewReference[]> {
    const d = await this.q<{
      product: { metafield: { references: { nodes: ({ id: string; handle?: string } | null)[] } } | null } | null;
    }>(
      domain,
      token,
      'query($id: ID!) { product(id: $id) { metafield(namespace: "mc_reviews", key: "list") { references(first: 250) { nodes { ... on Metaobject { id handle } } } } } }',
      { id: productId },
    );
    return (d.product?.metafield?.references.nodes ?? []).filter((node): node is { id: string; handle: string } => !!node?.id && typeof node.handle === 'string');
  }

  async joinCollections(domain: string, token: string, productId: string, collectionIds: string[]): Promise<void> {
    if (!collectionIds.length) return;
    const d = await this.q<{ productUpdate: { userErrors: { message: string }[] } }>(
      domain,
      token,
      'mutation($p: ProductUpdateInput!) { productUpdate(product: $p) { userErrors { field message } } }',
      { p: { id: productId, collectionsToJoin: collectionIds } },
    );
    this.userErrors(d.productUpdate.userErrors);
  }

  /** Gỡ sản phẩm khỏi các collection (bỏ qua collection đã bị xoá trên store). */
  async leaveCollections(domain: string, token: string, productId: string, collectionIds: string[]): Promise<void> {
    if (!collectionIds.length) return;
    const alive = await this.q<{ nodes: ({ id: string } | null)[] }>(domain, token, 'query($ids: [ID!]!) { nodes(ids: $ids) { id } }', { ids: collectionIds });
    const ids = alive.nodes.filter((n) => n !== null).map((n) => n.id);
    if (!ids.length) return;
    const d = await this.q<{ productUpdate: { userErrors: { message: string }[] } }>(
      domain,
      token,
      'mutation($p: ProductUpdateInput!) { productUpdate(product: $p) { userErrors { field message } } }',
      { p: { id: productId, collectionsToLeave: ids } },
    );
    this.userErrors(d.productUpdate.userErrors);
  }

  async publish(domain: string, token: string, productId: string, publicationId: string): Promise<void> {
    const d = await this.q<{ publishablePublish: { userErrors: { message: string }[] } }>(
      domain,
      token,
      'mutation($id: ID!, $p: [PublicationInput!]!) { publishablePublish(id: $id, input: $p) { userErrors { field message } } }',
      { id: productId, p: [{ publicationId }] },
    );
    this.userErrors(d.publishablePublish.userErrors);
  }

  /** URL ảnh CDN công khai của sản phẩm và ảnh riêng từng biến thể (theo tiêu đề biến thể "Black / S"). */
  async productImages(domain: string, token: string, productId: string): Promise<{ images: { url: string; alt: string }[]; variantImages: Map<string, string> } | null> {
    const d = await this.q<{
      product: {
        media: { nodes: { alt: string | null; image?: { url: string } | null }[] };
        variants: { nodes: { title: string; media: { nodes: { image?: { url: string } | null }[] } }[] };
      } | null;
    }>(
      domain,
      token,
      'query($id: ID!) { product(id: $id) { media(first: 250) { nodes { alt ... on MediaImage { image { url } } } } variants(first: 250) { nodes { title media(first: 1) { nodes { ... on MediaImage { image { url } } } } } } } }',
      { id: productId },
    );
    if (!d.product) return null;
    const images = d.product.media.nodes.filter((m) => m.image?.url).map((m) => ({ url: m.image!.url, alt: m.alt ?? '' }));
    const variantImages = new Map<string, string>();
    for (const v of d.product.variants.nodes) {
      const url = v.media.nodes[0]?.image?.url;
      if (url) variantImages.set(v.title, url);
    }
    return { images, variantImages };
  }

  /**
   * Trạng thái hiện tại của nhiều sản phẩm (100 mỗi lần gọi). Sản phẩm đã bị xoá trên store
   * trả về null; id không có trong Map nghĩa là không hỏi được.
   */
  async productsState(domain: string, token: string, productIds: string[]): Promise<Map<string, ShopProductState | null>> {
    const out = new Map<string, ShopProductState | null>();
    for (let i = 0; i < productIds.length; i += 100) {
      const ids = productIds.slice(i, i + 100);
      const d = await this.q<{ nodes: (({ id: string } & Partial<ShopProductState>) | null)[] }>(
        domain,
        token,
        'query($ids: [ID!]!) { nodes(ids: $ids) { id ... on Product { status title handle } } }',
        { ids },
      );
      ids.forEach((id, j) => {
        const n = d.nodes[j];
        out.set(id, n && n.status ? { status: n.status, title: n.title ?? '', handle: n.handle ?? '' } : null);
      });
    }
    return out;
  }

  async productInfo(domain: string, token: string, productId: string): Promise<ProductInfo | null> {
    const d = await this.q<{ product: ProductInfo | null }>(domain, token, 'query($id: ID!) { product(id: $id) { id handle onlineStoreUrl } }', { id: productId });
    return d.product;
  }
}
