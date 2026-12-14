import { IsNotEmpty, IsString } from 'class-validator';

export class GoogleLogInDto {
  /** The ID token Google Identity Services hands the browser. */
  @IsString()
  @IsNotEmpty()
  credential: string;
}
