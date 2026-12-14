import { Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import * as bcrypt from 'bcrypt';
import { UserService } from '../user/user.service';
import { LogInDto } from './dto/log-in.dto';
import { GoogleSignUpDto } from './dto/google-sign-up.dto';
import { JwtPayload, TokenBlocklistService } from '../auth-guards';

@Injectable()
export class AuthService {
  constructor(
    private readonly userService: UserService,
    private readonly jwtService: JwtService,
    private readonly tokenBlocklist: TokenBlocklistService,
    private readonly configService: ConfigService,
  ) {}

  async logIn(dto: LogInDto): Promise<{ accessToken: string }> {
    const currUser = await this.userService.findByEmail(dto.email);
    if (!currUser) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const isPasswordMatches = await bcrypt.compare(dto.password, currUser.password);
    if (!isPasswordMatches) {
      throw new UnauthorizedException('Invalid credentials');
    }

    return this.issueToken(currUser);
  }

  /**
   * Sign in with a Google ID token from Google Identity Services, to the account that already exists
   * for the verified Google email. 404 sends the client to `signUpWithGoogle` with the same token.
   */
  async logInWithGoogle(credential: string): Promise<{ accessToken: string }> {
    const email = await this.verifiedGoogleEmail(credential);
    const user = await this.userService.findByEmailIgnoringCase(email);
    if (!user) {
      throw new NotFoundException('No account uses this Google email; sign up first');
    }

    return this.issueToken(user);
  }

  /** Create the account for a Google email that has none, linked to a picked or new player. */
  async signUpWithGoogle(dto: GoogleSignUpDto): Promise<{ accessToken: string }> {
    const email = await this.verifiedGoogleEmail(dto.credential);
    // A double submit or a second tab: the account is already theirs, so sign in instead of failing.
    const existing = await this.userService.findByEmailIgnoringCase(email);
    if (existing) {
      return this.issueToken(existing);
    }

    const user = await this.userService.createUser({
      email,
      // Nobody types a password for a Google account; an unguessable random one keeps the column required.
      password: randomUUID(),
      acceptDataProcessing: dto.acceptDataProcessing,
      playerId: dto.playerId,
      newPlayer: dto.newPlayer,
    });
    return this.issueToken(user);
  }

  // shortcut: Google's tokeninfo endpoint checks signature and expiry for us — fine at this traffic;
  // switch to google-auth-library's verifyIdToken if sign-ins grow into the thousands a day.
  private async verifiedGoogleEmail(credential: string): Promise<string> {
    const clientId = this.configService.get<string>('GOOGLE_CLIENT_ID');
    if (!clientId) {
      throw new ServiceUnavailableException('Google sign-in is not configured');
    }

    const response = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
    if (!response.ok) {
      throw new UnauthorizedException('Invalid Google sign-in');
    }

    const token = (await response.json()) as { aud?: string; iss?: string; email?: string; email_verified?: string };
    const isFromGoogle = token.iss === 'accounts.google.com' || token.iss === 'https://accounts.google.com';
    // aud ties the token to this app: a token minted for another site must not sign in here.
    if (token.aud !== clientId || !isFromGoogle || token.email_verified !== 'true' || !token.email) {
      throw new UnauthorizedException('Invalid Google sign-in');
    }

    return token.email;
  }

  private async issueToken(user: { id: string; email: string; role: string }): Promise<{ accessToken: string }> {
    await this.userService.updateLastVisit(user.id);

    const accessToken = await this.jwtService.signAsync(
      { sub: user.id, email: user.email, role: user.role },
      { jwtid: randomUUID() },
    );

    return { accessToken };
  }

  /**
   * Rotate a valid token: confirm the user still exists, revoke the old token so it can't be
   * reused, and issue a fresh one with a new TTL.
   */
  async refreshJWT(payload: JwtPayload): Promise<{ accessToken: string }> {
    const user = await this.userService.findById(payload.sub);
    if (!user) {
      throw new UnauthorizedException('User no longer exists');
    }

    const accessToken = await this.jwtService.signAsync(
      { sub: user.id, email: user.email, role: user.role },
      { jwtid: randomUUID() },
    );

    this.tokenBlocklist.revoke(payload.jti);

    return { accessToken };
  }

  /** Revoke the token so it can no longer be used, even before it expires. */
  logOut(payload: JwtPayload): void {
    this.tokenBlocklist.revoke(payload.jti);
  }
}
