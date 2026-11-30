import { Role } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEmail, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateUserDto {
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: 'Nhập tên' })
  @MaxLength(100)
  name: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail({}, { message: 'Email không hợp lệ' })
  email: string;

  @IsEnum(Role, { message: 'Role phải là ADMIN hoặc USER' })
  role: Role;
}

export class UpdateUserDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: 'Nhập tên' })
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsEnum(Role, { message: 'Role phải là ADMIN hoặc USER' })
  role?: Role;
}
