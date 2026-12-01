import { decodeEntities, favPerDay, parseLookup, recentCount, toItem } from './list-ideas.js';

describe('parseLookup', () => {
  it('link sản phẩm, link shop, trang tìm kiếm, mã số, từ khoá', () => {
    expect(parseLookup('https://www.market.test/listing/4621776384/hottest-2027-calendar-hot')).toEqual({ kind: 'listing', id: '4621776384' });
    expect(parseLookup('market.test/listing/123456789')).toEqual({ kind: 'listing', id: '123456789' });
    expect(parseLookup('https://www.market.test/shop/MojidooShop?ref=shop_profile&listing_id=4621776384')).toEqual({ kind: 'shop', name: 'MojidooShop' });
    expect(parseLookup('https://www.market.test/search?q=calendar')).toEqual({ kind: 'search', keywords: 'calendar' });
    expect(parseLookup('https://www.market.test/search?q=embroidered%20sweatshirt&ref=x')).toEqual({ kind: 'search', keywords: 'embroidered sweatshirt' });
    expect(parseLookup('https://www.market.test/cart?listing_id=987654321')).toEqual({ kind: 'listing', id: '987654321' });
    expect(parseLookup(' 4621776384 ')).toEqual({ kind: 'listing', id: '4621776384' });
    expect(parseLookup('funny calendar 2027')).toEqual({ kind: 'search', keywords: 'funny calendar 2027' });
    expect(parseLookup('/shop/MojidooShop')).toEqual({ kind: 'shop', name: 'MojidooShop' });
    expect(parseLookup('/listing/4621776384')).toEqual({ kind: 'listing', id: '4621776384' });
    expect(parseLookup('')).toBeNull();
    expect(parseLookup('https://www.market.test/about')).toBeNull();
  });
});

describe('chuẩn hoá', () => {
  it('giải mã HTML trong tên, mô tả, tag', () => {
    expect(decodeEntities('Mom&#39;s &amp; Dad&quot;s Mug &#x2764;')).toBe('Mom\'s & Dad"s Mug ❤');
    expect(decodeEntities('A &unknown; B')).toBe('A &unknown; B');
  });

  it('giá theo divisor, ảnh theo thứ tự, ngày đăng gốc', () => {
    const i = toItem({
      listing_id: 1,
      shop_id: 2,
      title: 'Hot &amp; Funny 2027',
      price: { amount: 2499, divisor: 100, currency_code: 'USD' },
      num_favorers: 31,
      created_timestamp: 1_800_000_000,
      original_creation_timestamp: 1_790_000_000,
      images: [
        { listing_image_id: 9, rank: 2, url_570xN: 'b-570', url_fullxfull: 'b-full' },
        { listing_image_id: 8, rank: 1, url_570xN: 'a-570', url_fullxfull: 'a-full' },
      ],
      shop: { shop_id: 2, shop_name: 'ShopX' },
    });
    expect(i).toMatchObject({ listingId: '1', shopId: '2', shopName: 'ShopX', title: 'Hot & Funny 2027', price: 24.99, currency: 'USD', image: 'a-570', images: ['a-full', 'b-full'], favorites: 31 });
    expect(i.listedAt?.getTime()).toBe(1_790_000_000_000);
  });

  it('đang lên = yêu thích mỗi ngày; đánh giá 30 ngày', () => {
    const now = Date.UTC(2026, 11, 1);
    expect(favPerDay(30, new Date(now - 10 * 86_400_000), now)).toBe(3);
    expect(favPerDay(5, new Date(now - 3_600_000), now)).toBe(5);
    expect(favPerDay(5, null, now)).toBeNull();
    const s = now / 1000;
    expect(recentCount([s - 86_400, s - 40 * 86_400, null, s - 29 * 86_400], 30, now)).toBe(2);
  });
});
