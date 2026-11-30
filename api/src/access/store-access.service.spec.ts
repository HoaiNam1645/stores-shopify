import { StoreAccessService } from './store-access.service.js';

describe('StoreAccessService.storeFilter', () => {
  const service = new StoreAccessService({} as never, {} as never);

  it('Admin không bị lọc', () => {
    expect(service.storeFilter({ id: 'a', role: 'ADMIN' })).toEqual({});
  });

  it('User chỉ thấy store có mình trong danh sách được gán', () => {
    expect(service.storeFilter({ id: 'u1', role: 'USER' })).toEqual({ members: { some: { userId: 'u1' } } });
  });
});
