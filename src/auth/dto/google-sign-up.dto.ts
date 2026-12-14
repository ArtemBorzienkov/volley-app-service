import { Type } from 'class-transformer';
import { IsBoolean, IsNotEmpty, IsOptional, IsString, IsUUID, ValidateNested } from 'class-validator';
import { NewPlayerDto } from '../../user/dto/new-player.dto';

/** Sign-up for a Google email that has no account yet: the email comes from the token, never the body. */
export class GoogleSignUpDto {
  @IsString()
  @IsNotEmpty()
  credential: string;

  @IsBoolean()
  acceptDataProcessing: boolean;

  @IsOptional()
  @IsUUID()
  playerId?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => NewPlayerDto)
  newPlayer?: NewPlayerDto;
}
