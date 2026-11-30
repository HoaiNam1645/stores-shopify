import type { TemplateConfigInput } from './template-config.js';

export interface TemplatePreset {
  id: string;
  name: string;
  kind: string;
  code: string;
  description: string;
  config: TemplateConfigInput;
}

const shirtDescription = `<p>{{title}} – in theo yêu cầu, chất liệu cotton mềm.</p>
<p>Kiểu: {{style}}. Màu: {{color}}.</p>
<ul>
  <li>In sau khi đặt, sản xuất 2–5 ngày làm việc</li>
  <li>Giặt lạnh, lộn trái; không tẩy, không ủi lên hình in</li>
  <li>Xem bảng size trước khi đặt</li>
</ul>`;

/** Mẫu khởi đầu. Admin chọn một mẫu rồi sửa tự do; không có gì bị khoá cứng. */
export const TEMPLATE_PRESETS: TemplatePreset[] = [
  {
    id: 'shirt',
    name: 'Áo thun',
    kind: 'Áo',
    code: 'TS',
    description: '3 option Style / Color / Size, mỗi style giá riêng, phụ phí size 2XL+, form tên + ảnh',
    config: {
      options: [
        { key: 'style', name: 'Style', values: [{ value: 'Unisex Tee', code: 'UT' }, { value: "Women's Tee", code: 'WT' }, { value: 'Hoodie', code: 'HD' }] },
        {
          key: 'color',
          name: 'Color',
          values: [
            { value: 'Black', code: 'BLK', swatch: '#1a1a1a' },
            { value: 'White', code: 'WHT', swatch: '#ffffff' },
            { value: 'Navy', code: 'NVY', swatch: '#1f2a4d' },
            { value: 'Sport Grey', code: 'SGR', swatch: '#a7a9ac' },
          ],
        },
        { key: 'size', name: 'Size', values: ['S', 'M', 'L', 'XL', '2XL', '3XL'].map((value) => ({ value })) },
      ],
      groups: [
        { id: 'unisex', name: 'Unisex Tee', match: { style: ['Unisex Tee'] }, price: 24.99, compareAtPrice: 29.99, weightGrams: 180, skuPrefix: '' },
        { id: 'women', name: "Women's Tee (S–2XL)", match: { style: ["Women's Tee"], size: ['S', 'M', 'L', 'XL', '2XL'] }, price: 22.99, compareAtPrice: 27.99, weightGrams: 150 },
        { id: 'hoodie', name: 'Hoodie', match: { style: ['Hoodie'] }, price: 44.99, compareAtPrice: 54.99, weightGrams: 450 },
      ],
      surcharges: [{ id: 'big', name: 'Size 2XL trở lên', match: { size: ['2XL', '3XL'] }, price: 2, compareAtPrice: 2, weightGrams: 30 }],
      sku: { pattern: '{{template}}-{{product}}-{{style}}-{{color}}-{{size}}', uppercase: true },
      content: {
        descriptionHtml: shirtDescription,
        seoTitle: '{{title}} | {{store_name}}',
        seoDescription: '{{title}} in theo yêu cầu. Kiểu {{style}}, nhiều màu và size.',
        handle: '{{title}}',
      },
      defaults: {
        productType: 'T-Shirt',
        tags: ['personalized', 't-shirt'],
        themeTemplate: 'personalized',
        trackInventory: false,
      },
      personalization: {
        enabled: true,
        title: 'Cá nhân hoá',
        fields: [
          { id: 'name', label: 'Tên in trên áo', type: 'text', required: true, maxLength: 20, placeholder: 'Ví dụ: Gia đình Minh' },
          { id: 'photo', label: 'Ảnh của bạn', type: 'image', required: true, minFiles: 1, maxFiles: 3, maxFileMb: 10, helpText: 'Ảnh rõ mặt, chụp chính diện cho kết quả đẹp nhất.' },
        ],
      },
    },
  },
  {
    id: 'mug',
    name: 'Cốc sứ',
    kind: 'Cốc',
    code: 'MUG',
    description: '2 option Dung tích / Màu, giá theo dung tích, form 1 dòng chữ',
    config: {
      options: [
        { key: 'capacity', name: 'Dung tích', values: [{ value: '11oz', code: '11' }, { value: '15oz', code: '15' }] },
        { key: 'color', name: 'Màu', values: [{ value: 'Trắng', code: 'WHT', swatch: '#ffffff' }, { value: 'Viền đen', code: 'BLK', swatch: '#1a1a1a' }] },
      ],
      groups: [
        { id: 'm11', name: '11oz', match: { capacity: ['11oz'] }, price: 14.99, compareAtPrice: 19.99, weightGrams: 350 },
        { id: 'm15', name: '15oz', match: { capacity: ['15oz'] }, price: 17.99, compareAtPrice: 22.99, weightGrams: 450 },
      ],
      sku: { pattern: '{{template}}-{{product}}-{{capacity}}-{{color}}', uppercase: true },
      content: { descriptionHtml: '<p>{{title}} – cốc sứ in theo yêu cầu. Dung tích: {{capacity}}.</p>', seoTitle: '{{title}}', handle: '{{title}}' },
      defaults: { productType: 'Mug', tags: ['personalized', 'mug'] },
      personalization: {
        enabled: true,
        fields: [{ id: 'text', label: 'Chữ in trên cốc', type: 'text', required: true, maxLength: 30 }],
      },
    },
  },
  {
    id: 'calendar',
    name: 'Lịch ảnh',
    kind: 'Lịch',
    code: 'CAL',
    description: '1 option Khổ, form 12 ảnh bắt buộc',
    config: {
      options: [{ key: 'format', name: 'Khổ', values: [{ value: 'A5 để bàn', code: 'A5' }, { value: 'A4 treo tường', code: 'A4' }] }],
      groups: [
        { id: 'a5', name: 'A5', match: { format: ['A5 để bàn'] }, price: 29.99, compareAtPrice: 34.99, weightGrams: 300 },
        { id: 'a4', name: 'A4', match: { format: ['A4 treo tường'] }, price: 34.99, compareAtPrice: 39.99, weightGrams: 400 },
      ],
      sku: { pattern: '{{template}}-{{product}}-{{format}}', uppercase: true },
      content: { descriptionHtml: '<p>{{title}} – lịch in ảnh của bạn. Khổ: {{format}}.</p>', seoTitle: '{{title}}', handle: '{{title}}' },
      defaults: { productType: 'Calendar', tags: ['personalized', 'calendar'] },
      personalization: {
        enabled: true,
        fields: [
          { id: 'photos', label: 'Ảnh cho 12 tháng', type: 'image', required: true, minFiles: 12, maxFiles: 12, maxFileMb: 15 },
          { id: 'start', label: 'Tháng bắt đầu', type: 'select', required: true, choices: ['Tháng 1', 'Tháng 7'] },
        ],
      },
    },
  },
  {
    id: 'blank',
    name: 'Trống',
    kind: '',
    code: 'NEW',
    description: '1 option, 1 nhóm giá; tự dựng từ đầu',
    config: {
      options: [{ key: 'variant', name: 'Kiểu', values: [{ value: 'Mặc định' }] }],
      groups: [{ id: 'all', name: 'Tất cả', price: 0, weightGrams: 0 }],
      sku: { pattern: '{{template}}-{{product}}-{{variant}}', uppercase: true },
    },
  },
];
