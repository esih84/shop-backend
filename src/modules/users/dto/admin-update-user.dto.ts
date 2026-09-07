import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateUserDto } from './create-user.dto';

/**
 * What an admin may change on someone else's account. Everything is optional and
 * the phone number is not editable — it is the login identifier and is what the
 * OTP flow matches customers on.
 *
 * An empty `password` means "leave the current one alone"; the service only
 * hashes and writes it when a value is actually sent.
 */
export class AdminUpdateUserDto extends PartialType(
  OmitType(CreateUserDto, ['phone'] as const),
) {}
