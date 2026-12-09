import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

/** What the storefront reports when a checkout step fails. Deliberately small and bounded. */
export class CheckoutDiagnosticDto {
  @IsString() @MaxLength(40) stage: string;
  @IsOptional() @IsInt() status?: number;
  @IsOptional() @IsString() @MaxLength(300) message?: string;
  @IsOptional() @IsBoolean() loggedInBelief?: boolean;
  @IsOptional() @IsString() @MaxLength(400) userAgent?: string;
  @IsOptional() @IsString() @MaxLength(200) path?: string;
}
