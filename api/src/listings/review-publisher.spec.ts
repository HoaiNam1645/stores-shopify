import {
  reviewAuthor,
  sampleReviews,
  type ImportableReview,
} from './review-publisher.js';

const reviews: ImportableReview[] = Array.from(
  { length: 20 },
  (_, position) => ({
    position,
    rating: 5,
    text: `Review ${position}`,
    postedAt: new Date(Date.UTC(2026, 0, position + 1)),
  }),
);

describe('sampleReviews', () => {
  it('chọn tối đa 10 review, ổn định khi retry và khác giữa các lượt đăng', () => {
    const first = sampleReviews(reviews, 'listing-a');
    expect(first).toHaveLength(10);
    expect(sampleReviews(reviews, 'listing-a')).toEqual(first);
    expect(
      sampleReviews(reviews, 'listing-b').map((review) => review.position),
    ).not.toEqual(first.map((review) => review.position));
    expect(new Set(first.map((review) => review.position)).size).toBe(10);
  });

  it('giữ toàn bộ khi nguồn có ít hơn giới hạn', () => {
    expect(sampleReviews(reviews.slice(0, 4), 'listing-a')).toHaveLength(4);
  });
});

describe('reviewAuthor', () => {
  it('tạo tên tự nhiên, ổn định theo từng review', () => {
    expect(reviewAuthor('listing-a', 1)).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
    expect(reviewAuthor('listing-a', 1)).toBe(reviewAuthor('listing-a', 1));
    expect(reviewAuthor('listing-a', 1)).not.toBe(reviewAuthor('listing-a', 2));
    expect(reviewAuthor('listing-a', 1)).not.toBe('Marketplace customer');
    expect(
      new Set(
        reviews.map((review) => reviewAuthor('listing-a', review.position)),
      ).size,
    ).toBe(reviews.length);
  });
});
