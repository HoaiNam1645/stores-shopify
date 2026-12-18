import type {
  ListIdeasClient,
  RawListing,
  RawReview,
} from './list-ideas.client.js';
import {
  ReviewMatcher,
  reviewSearchQuery,
  usableReviewCount,
} from './review-matcher.js';

describe('review matcher', () => {
  it('tạo truy vấn từ đặc điểm sản phẩm và đúng loại', () => {
    expect(
      reviewSearchQuery(
        'Embroidered Duck Sweatshirt Mallard Duck Hunting Crewneck Gift',
      ),
    ).toBe('duck mallard sweatshirt');
    expect(reviewSearchQuery('Personalized Coffee Mug Gift for Mom')).toBe(
      'coffee mom mug',
    );
  });

  it('chỉ đếm review có nội dung, ngày và số sao hợp lệ', () => {
    expect(
      usableReviewCount([
        { review: 'Great', rating: 5, created_timestamp: 1 },
        { review: ' ', rating: 5, created_timestamp: 1 },
        { review: 'No date', rating: 4 },
      ]),
    ).toBe(1);
  });

  it('nới truy vấn và ưu tiên nguồn gần 10 review thay vì lấy kết quả đầu tiên', async () => {
    const listing = (id: number, title: string): RawListing => ({
      listing_id: id,
      shop_id: 1,
      title,
      price: { amount: 1, divisor: 1, currency_code: 'USD' },
    });
    const reviews = (count: number): RawReview[] =>
      Array.from({ length: count }, (_, index) => ({
        review: `Review ${index}`,
        rating: 5,
        created_timestamp: index + 1,
      }));
    const source = {
      search: vi.fn(async (query: string) => ({
        count: 1,
        results:
          query === 'duck hunting sweatshirt'
            ? [listing(2, 'Mallard Duck Hunting Sweatshirt')]
            : [listing(1, 'Embroidered Mallard Duck Sweatshirt')],
      })),
      reviews: vi.fn(async (id: string) => ({
        count: id === '2' ? 9 : 1,
        results: reviews(id === '2' ? 9 : 1),
      })),
    };
    const matcher = new ReviewMatcher(
      source as unknown as ListIdeasClient,
      null!,
    );

    await expect(
      matcher.find(
        'Embroidered Duck Sweatshirt Mallard Duck Hunting Crewneck Gift',
      ),
    ).resolves.toMatchObject({
      productId: '2',
      available: 9,
      query: 'duck hunting sweatshirt',
    });
  });
});
