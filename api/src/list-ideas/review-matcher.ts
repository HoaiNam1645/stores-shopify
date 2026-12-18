import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { decodeEntities } from './list-ideas.js';
import {
  ListIdeasClient,
  type RawListing,
  type RawReview,
} from './list-ideas.client.js';

export interface MatchedReviewSource {
  productId: string;
  title: string;
  available: number;
  query: string;
}

const STOP = new Set([
  'a',
  'an',
  'and',
  'apparel',
  'for',
  'from',
  'gift',
  'gifts',
  'in',
  'men',
  'of',
  'on',
  'or',
  'the',
  'to',
  'unisex',
  'vintage',
  'with',
  'women',
  'custom',
  'embroidered',
  'embroidery',
  'personalized',
  'design',
  'funny',
  'cute',
  'new',
  'best',
  'perfect',
  'unique',
  'season',
]);

const FAMILY: [string, RegExp][] = [
  ['sweatshirt', /\b(sweatshirt|crewneck|pullover|sweater)\b/i],
  ['hoodie', /\bhoodie\b/i],
  ['shirt', /\b(t-?shirt|tee|shirt)\b/i],
  ['mug', /\b(mug|coffee cup|ceramic cup)\b/i],
  ['tumbler', /\b(tumbler|travel cup)\b/i],
  ['calendar', /\bcalendar|planner\b/i],
  ['phone case', /\b(phone|iphone) case\b/i],
  ['keychain', /\b(keychain|key ring|bag charm)\b/i],
  ['poster', /\b(poster|wall art|canvas print)\b/i],
  ['blanket', /\bblanket|throw\b/i],
  ['ornament', /\bornament\b/i],
  ['hat', /\b(hat|cap|beanie)\b/i],
  ['bag', /\b(tote|bag)\b/i],
  ['pillow', /\b(pillow|cushion)\b/i],
];

const REVIEW_TARGET = 10;
const CANDIDATES_PER_QUERY = 5;

function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function family(value: string): string | null {
  return FAMILY.find(([, pattern]) => pattern.test(value))?.[0] ?? null;
}

function tokens(value: string): string[] {
  return [
    ...new Set(
      fold(value)
        .split(/\s+/)
        .filter(
          (word) => word.length >= 3 && !STOP.has(word) && !/^\d+$/.test(word),
        ),
    ),
  ];
}

/** Từ khóa tìm ngắn: đặc điểm nổi bật + đúng loại sản phẩm. */
export function reviewSearchQuery(title: string): string {
  const type = family(title);
  const words = tokens(title).filter(
    (word) => !FAMILY.some(([, pattern]) => pattern.test(word)),
  );
  return (
    [...words.slice(0, 2), ...(type ? [type] : [])].join(' ').trim() ||
    fold(title).split(/\s+/).slice(0, 3).join(' ')
  );
}

/** Nới dần truy vấn khi kết quả sát nhất chưa có đủ review để lấy mẫu. */
function reviewSearchQueries(title: string): string[] {
  const type = family(title);
  const words = tokens(title).filter(
    (word) => !FAMILY.some(([, pattern]) => pattern.test(word)),
  );
  const queries = [
    reviewSearchQuery(title),
    [words[0], words[2], type].filter(Boolean).join(' '),
    [words[0], type].filter(Boolean).join(' '),
    [words[1], type].filter(Boolean).join(' '),
  ];
  return [...new Set(queries.map((query) => query.trim()).filter(Boolean))];
}

function score(target: string, candidate: RawListing): number {
  const targetFamily = family(target);
  const candidateTitle = decodeEntities(candidate.title);
  const candidateFamily = family(candidateTitle);
  if (targetFamily && candidateFamily && targetFamily !== candidateFamily)
    return -100;
  const wanted = new Set(tokens(target));
  const have = new Set(tokens(candidateTitle));
  let value = targetFamily && targetFamily === candidateFamily ? 12 : 0;
  for (const word of wanted)
    if (have.has(word)) value += word.length >= 7 ? 4 : 2;
  return value;
}

export function usableReviewCount(reviews: RawReview[]): number {
  return reviews.filter((review) => {
    const text = review.review?.trim();
    return (
      !!text &&
      !!review.created_timestamp &&
      Number.isInteger(review.rating) &&
      review.rating! >= 1 &&
      review.rating! <= 5
    );
  }).length;
}

@Injectable()
export class ReviewMatcher {
  private readonly cache = new Map<
    string,
    { at: number; value: Promise<MatchedReviewSource | null> }
  >();

  constructor(
    private readonly source: ListIdeasClient,
    private readonly prisma: PrismaService,
  ) {}

  async direct(
    productId: string,
    title: string,
  ): Promise<MatchedReviewSource | null> {
    const stored = await this.prisma.listIdeaReview.findMany({
      where: { listingId: productId },
      select: { rating: true, text: true, postedAt: true },
    });
    const storedAvailable = stored.filter(
      (review) =>
        !!review.text?.trim() &&
        !!review.postedAt &&
        Number.isInteger(review.rating) &&
        review.rating! >= 1 &&
        review.rating! <= 5,
    ).length;
    if (storedAvailable)
      return { productId, title, available: storedAvailable, query: title };
    const reviews = await this.source.reviews(productId, 100, 0);
    const available = usableReviewCount(reviews.results);
    return available ? { productId, title, available, query: title } : null;
  }

  async find(title: string): Promise<MatchedReviewSource | null> {
    const query = reviewSearchQuery(title);
    const key = fold(query);
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < 30 * 60_000) return hit.value;
    const value = this.search(title);
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  private async search(title: string): Promise<MatchedReviewSource | null> {
    let best: MatchedReviewSource | null = null;
    const seen = new Set<string>();
    for (const searchQuery of reviewSearchQueries(title)) {
      const page = await this.source.search(searchQuery, {
        limit: 20,
        offset: 0,
        sort: 'relevance',
      });
      const candidates = [...page.results]
        .sort((a, b) => score(title, b) - score(title, a))
        .filter((item) => score(title, item) >= 2);
      for (const candidate of candidates.slice(0, CANDIDATES_PER_QUERY)) {
        const productId = String(candidate.listing_id);
        if (seen.has(productId)) continue;
        seen.add(productId);
        const reviews = await this.source.reviews(productId, 100, 0);
        const available = usableReviewCount(reviews.results);
        if (available > (best?.available ?? 0)) {
          best = {
            productId,
            title: decodeEntities(candidate.title),
            available,
            query: searchQuery,
          };
        }
        if (available >= REVIEW_TARGET) return best;
      }
    }
    return best;
  }
}
