import { classifyAiError, usageOf } from './ai-image.client.js';
import { refreshCost, refreshPrompt, refreshSize } from './archive-refresh.js';

describe('làm mới mẫu', () => {
  it('kích thước giữ tỉ lệ, không phóng to quá ảnh gốc, chia hết cho 16, trong giới hạn', () => {
    expect(refreshSize(1375, 781)).toBe('1360x768'); // ảnh bìa điển hình: giữ ~1 MP
    expect(refreshSize(1200, 900)).toBe('1200x896');
    expect(refreshSize(500, 500)).toBe('816x816'); // nhỏ quá: nâng lên tối thiểu ~0,66 MP
    expect(refreshSize(1005, 655)).toBe('1008x656'); // sát ngưỡng: làm tròn xuống sẽ dưới tối thiểu
    expect(refreshSize(3000, 9000)).toBe('848x2560');
    expect(refreshSize(100, 400)).toBe('auto');
    expect(refreshSize(null, 10)).toBe('auto');
    for (const s of [refreshSize(4961, 3508), refreshSize(2550, 3300), refreshSize(5202, 3375), refreshSize(700, 600), refreshSize(1005, 655), refreshSize(1010, 650), refreshSize(820, 800)]) {
      const [w, h] = s.split('x').map(Number);
      expect(w! % 16 + h! % 16).toBe(0);
      expect(Math.max(w!, h!)).toBeLessThanOrEqual(2560);
      expect(w! * h!).toBeLessThanOrEqual(3_686_400);
      expect(w! * h!).toBeGreaterThanOrEqual(655_360);
    }
  });

  it('câu lệnh theo cách làm mới; đổi năm chỉ dùng một năm, kể cả khoảng năm', () => {
    const y = refreshPrompt('year', 2027, null);
    expect(y).toContain('2027 edition');
    expect(y).toContain('"2021-2022", "2022 - 2023" and "2022/23" all become "2027"');
    expect(y).toContain('never a range like "2027-2028"');
    expect(y).toContain('"20" above "27"');
    expect(y).toContain('Do not change any colors');
    expect(refreshPrompt('clean', null, null)).toContain('Remove every date-related element');
    const custom = refreshPrompt('custom', null, 'đổi nền sang trắng');
    expect(custom).toContain('đổi nền sang trắng');
    expect(custom).not.toContain('Remove every');
    expect(custom).toContain('Change ONLY what is requested');
  });

  it('chi phí theo token', () => {
    expect(refreshCost({ inputTokens: 3000, outputTokens: 3000, imageInputTokens: 2000 })).toBeCloseTo(0.111, 6);
    expect(usageOf({ input_tokens: 500, output_tokens: 1000, input_tokens_details: { text_tokens: 100, image_tokens: 400 } })).toEqual({ inputTokens: 500, outputTokens: 1000, imageInputTokens: 400 });
    expect(usageOf({ input_tokens: 500, output_tokens: 1000, input_tokens_details: { text_tokens: 100 } })).toEqual({ inputTokens: 500, outputTokens: 1000, imageInputTokens: 400 });
    expect(usageOf({ input_tokens: 500, output_tokens: 1000 })?.imageInputTokens).toBe(500);
    expect(usageOf(undefined)).toBeNull();
  });

  it('phân loại lỗi AI', () => {
    expect(classifyAiError(429, 'rate_limit_exceeded', 'Rate limit reached', '12')).toEqual({ kind: 'rate', retryAfter: 12 });
    expect(classifyAiError(429, 'insufficient_quota', 'You exceeded your current quota', null).kind).toBe('stop');
    expect(classifyAiError(400, 'billing_hard_limit_reached', 'Billing hard limit has been reached', null).kind).toBe('stop');
    expect(classifyAiError(401, 'invalid_api_key', 'Incorrect API key', null).kind).toBe('stop');
    expect(classifyAiError(403, undefined, 'Your organization must be verified', null).kind).toBe('stop');
    expect(classifyAiError(400, 'moderation_blocked', 'Your request was rejected by the safety system', null).kind).toBe('other');
    expect(classifyAiError(500, undefined, 'server error', null).kind).toBe('other');
  });
});
