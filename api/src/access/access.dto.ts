import { ArrayMaxSize, IsArray, IsUUID } from 'class-validator';

export class SetStoreMembersDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true, message: 'userIds phải là danh sách ID tài khoản' })
  userIds: string[];
}

export class SetUserStoresDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true, message: 'storeIds phải là danh sách ID store' })
  storeIds: string[];
}
