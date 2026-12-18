import { Injectable } from '@nestjs/common';
import type { ListIdeaReview, Listing } from '@prisma/client';
import {
  ListIdeasClient,
  type RawReview,
} from '../list-ideas/list-ideas.client.js';
import { ReviewMatcher } from '../list-ideas/review-matcher.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { listingInputSchema } from './listing-input.js';
import { ShopifyCatalog } from './shopify-catalog.js';

export const IMPORTED_REVIEW_LIMIT = 10;

const FIRST_NAMES = [
  'Amanda',
  'Ashley',
  'Brittany',
  'Charlotte',
  'Chloe',
  'Daniel',
  'David',
  'Emily',
  'Emma',
  'Ethan',
  'Grace',
  'Hannah',
  'Heather',
  'Jack',
  'James',
  'Jennifer',
  'Jessica',
  'John',
  'Lauren',
  'Liam',
  'Megan',
  'Michael',
  'Nicole',
  'Olivia',
  'Rachel',
  'Ryan',
  'Samantha',
  'Sarah',
  'Sophia',
  'Taylor',
] as const;

const LAST_NAMES = [
  'Anderson',
  'Baker',
  'Brown',
  'Campbell',
  'Carter',
  'Clark',
  'Davis',
  'Evans',
  'Garcia',
  'Green',
  'Hall',
  'Harris',
  'Hill',
  'Jackson',
  'Johnson',
  'King',
  'Lee',
  'Lewis',
  'Martin',
  'Miller',
  'Moore',
  'Nelson',
  'Parker',
  'Roberts',
  'Smith',
  'Taylor',
  'Thomas',
  'Walker',
  'White',
  'Wilson',
] as const;

export interface ImportableReview {
  position: number;
  rating: number;
  text: string;
  postedAt: Date;
}

function seedOf(value: string): number {
  let hash = 0x811c9dc5;
  for (const char of value) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function random(seed: number): () => number {
  let state = seed || 0x9e3779b9;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

/** Tên bút danh tự nhiên, ổn định và không trùng trong cùng một lượt đăng. */
export function reviewAuthor(
  listingId: string,
  reviewPosition: number,
): string {
  const combinations = FIRST_NAMES.length * LAST_NAMES.length;
  const index = (seedOf(listingId) + reviewPosition * 31) % combinations;
  const first = FIRST_NAMES[index % FIRST_NAMES.length]!;
  const last = LAST_NAMES[Math.floor(index / FIRST_NAMES.length)]!;
  return `${first} ${last}`;
}

function normalize(
  review: Pick<ListIdeaReview, 'position' | 'rating' | 'text' | 'postedAt'>,
): ImportableReview | null {
  const text = review.text?.trim();
  if (
    !text ||
    !review.postedAt ||
    !Number.isInteger(review.rating) ||
    review.rating! < 1 ||
    review.rating! > 5
  )
    return null;
  return {
    position: review.position,
    rating: review.rating!,
    text: text.slice(0, 2000),
    postedAt: review.postedAt,
  };
}

function normalizeRaw(
  review: RawReview,
  position: number,
): ImportableReview | null {
  return normalize({
    position,
    rating: typeof review.rating === 'number' ? review.rating : null,
    text: review.review ?? null,
    postedAt: review.created_timestamp
      ? new Date(review.created_timestamp * 1000)
      : null,
  });
}

/** Chọn mẫu ổn định theo lượt đăng: trông ngẫu nhiên nhưng retry không đổi review. */
export function sampleReviews(
  reviews: ImportableReview[],
  seed: string,
  limit = IMPORTED_REVIEW_LIMIT,
): ImportableReview[] {
  const shuffled = [...reviews];
  const next = random(seedOf(seed));
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  return shuffled.slice(0, limit);
}

@Injectable()
export class ReviewPublisher {
  constructor(
    private readonly prisma: PrismaService,
    private readonly source: ListIdeasClient,
    private readonly matcher: ReviewMatcher,
    private readonly catalog: ShopifyCatalog,
  ) {}

  private async sourceReviews(productId: string): Promise<ImportableReview[]> {
    const product = await this.prisma.listIdeaProduct.findUnique({
      where: { listingId: productId },
      select: {
        source: true,
        reviewsSavedAt: true,
        reviews: {
          orderBy: { position: 'asc' },
          select: { position: true, rating: true, text: true, postedAt: true },
        },
      },
    });
    const saved = (product?.reviews ?? [])
      .map(normalize)
      .filter((review): review is ImportableReview => !!review);
    if (product?.reviewsSavedAt || saved.length) return saved;
    // Sản phẩm nhập từ Shopify không có endpoint review tương ứng ở nguồn Marketplace.
    if (product?.source === 'shopify') return [];

    const page = await this.source.reviews(productId, 100, 0);
    return page.results
      .map(normalizeRaw)
      .filter((review): review is ImportableReview => !!review);
  }

  async publish(
    listing: Listing,
    domain: string,
    token: string,
    productId: string,
  ): Promise<number> {
    const input = listingInputSchema.parse(listing.input);
    if (input.reviews && !input.reviews.enabled) return 0;
    let sourceProductId = input.reviews?.sourceProductId ?? null;
    if (!sourceProductId && listing.sourcePlatform === 'LIST_IDEAS')
      sourceProductId = listing.sourceProductId;
    if (!sourceProductId && listing.sourcePlatform === 'TIKTOK')
      sourceProductId =
        (await this.matcher.find(listing.title))?.productId ?? null;
    if (!sourceProductId) return 0;
    const reviews = sampleReviews(
      await this.sourceReviews(sourceProductId),
      listing.id,
    );
    if (!reviews.length) return 0;

    const definition = await this.catalog.reviewDefinition(domain, token);
    const ids: string[] = [];
    for (const review of reviews) {
      const fields: Record<string, string> = {
        author: reviewAuthor(listing.id, review.position),
        rating: JSON.stringify({
          value: String(review.rating),
          scale_min: '1',
          scale_max: '5',
        }),
        body: review.text,
        review_date: review.postedAt.toISOString().slice(0, 10),
        verified_buyer: 'false',
        featured: 'false',
        source: 'Other',
        product: productId,
      };
      const available = Object.entries(fields).filter(([key]) =>
        definition.fields.has(key),
      );
      ids.push(
        await this.catalog.upsertReview(
          domain,
          token,
          `macor-${listing.id}-${review.position}`,
          available.map(([key, value]) => ({ key, value })),
        ),
      );
    }

    const current = await this.catalog.productReviewReferences(
      domain,
      token,
      productId,
    );
    const managedPrefix = `macor-${listing.id}-`;
    const preserved = current
      .filter((review) => !review.handle.startsWith(managedPrefix))
      .map((review) => review.id);
    await this.catalog.setMetafields(domain, token, [
      {
        ownerId: productId,
        namespace: 'mc_reviews',
        key: 'list',
        type: 'list.metaobject_reference',
        value: JSON.stringify([...preserved, ...ids]),
      },
    ]);
    return ids.length;
  }
}
