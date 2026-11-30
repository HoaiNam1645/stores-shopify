import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class VerifyStoreDto {
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: 'Nhập domain' })
  @MaxLength(255)
  domain: string;

  @Transform(trim)
  @IsString()
  @MinLength(1, { message: 'Nhập Client ID' })
  @MaxLength(255)
  clientId: string;

  @Transform(trim)
  @IsString()
  @MinLength(1, { message: 'Nhập Client Secret' })
  @MaxLength(255)
  clientSecret: string;
}

export class CreateStoreDto extends VerifyStoreDto {
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: 'Nhập tên hiển thị' })
  @MaxLength(100)
  name: string;
}

export class UpdateStoreDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: 'Nhập tên hiển thị' })
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: 'Nhập Client ID' })
  @MaxLength(255)
  clientId?: string;

  /** Bỏ trống = giữ secret cũ. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: 'Nhập Client Secret' })
  @MaxLength(255)
  clientSecret?: string;
}
