import { descriptionHtml, hostAllowed, listIdeaDetail, platformOf } from './list-idea-source.js';

describe('nguồn List Ideas', () => {
  it('host ảnh: đúng host hoặc host con, chỉ https', () => {
    const hosts = ['img.example.com', '.cdn.test', 'cdn.shopify.com'];
    expect(hostAllowed('https://img.example.com/a.jpg', hosts)).toBe(true);
    expect(hostAllowed('https://x.img.example.com/a.jpg', hosts)).toBe(true);
    expect(hostAllowed('https://a.cdn.test/a.jpg', hosts)).toBe(true);
    expect(hostAllowed('https://evilimg.example.com/a.jpg', hosts)).toBe(false);
    expect(hostAllowed('http://img.example.com/a.jpg', hosts)).toBe(false);
    expect(hostAllowed('https://img.example.com.evil.io/a.jpg', hosts)).toBe(false);
    expect(hostAllowed('nope', hosts)).toBe(false);
  });

  it('mô tả và biến thể', () => {
    expect(descriptionHtml('a\nb\n\nc')).toBe('<p>a<br>b</p><p>c</p>');
    expect(descriptionHtml('<p>x</p>')).toBe('<p>x</p>');
    expect(descriptionHtml(null)).toBe('');
    const d = listIdeaDetail(
      { listingId: '1', title: 't', description: null, price: 10, compareAt: null, image: null, images: [], vendor: null, options: [{ name: 'Title', values: ['Default Title'] }], variants: [{ id: 5, option1: 'Default Title', price: 10, compareAt: 12 }] },
      (a) => a,
    );
    expect(d.options).toEqual([]);
    expect(d.variants).toEqual([expect.objectContaining({ sku_id: '5', options: {}, price: 10, compare_at_price: 12 })]);
    expect(platformOf(0)).toBe('LIST_IDEAS');
    expect(platformOf(7)).toBe('TIKTOK');
  });
});
