import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { UserService } from '../user/user.service';
import { TokenBlocklistService } from '../auth-guards';

jest.mock('bcrypt');

describe('AuthService', () => {
  let service: AuthService;
  let userService: {
    findByEmail: jest.Mock;
    findByEmailIgnoringCase: jest.Mock;
    findById: jest.Mock;
    updateLastVisit: jest.Mock;
    createUser: jest.Mock;
  };
  let config: { get: jest.Mock };
  let jwtService: { signAsync: jest.Mock };
  let tokenBlocklist: { revoke: jest.Mock };

  beforeEach(async () => {
    userService = {
      findByEmail: jest.fn(),
      findByEmailIgnoringCase: jest.fn(),
      findById: jest.fn(),
      updateLastVisit: jest.fn(),
      createUser: jest.fn(),
    };
    config = { get: jest.fn((key: string) => (key === 'GOOGLE_CLIENT_ID' ? 'client-1' : undefined)) };
    jwtService = { signAsync: jest.fn() };
    tokenBlocklist = { revoke: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UserService, useValue: userService },
        { provide: JwtService, useValue: jwtService },
        { provide: TokenBlocklistService, useValue: tokenBlocklist },
        { provide: ConfigService, useValue: config },
      ],
    }).compile();

    service = module.get(AuthService);
    jest.clearAllMocks();
  });

  describe('logIn', () => {
    const dto = { email: 'jane@example.com', password: 'secret123' };
    const user = { id: 'user-1', email: 'jane@example.com', password: 'hashed-password', role: 'player' };

    it('issues an access token and bumps lastVisit on valid credentials', async () => {
      userService.findByEmail.mockResolvedValue(user);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      jwtService.signAsync.mockResolvedValue('token-123');

      const result = await service.logIn(dto);

      expect(bcrypt.compare).toHaveBeenCalledWith('secret123', 'hashed-password');
      expect(userService.updateLastVisit).toHaveBeenCalledWith('user-1');
      expect(jwtService.signAsync).toHaveBeenCalledWith(
        { sub: 'user-1', email: 'jane@example.com', role: 'player' },
        { jwtid: expect.any(String) },
      );
      expect(result).toEqual({ accessToken: 'token-123' });
    });

    it('throws UnauthorizedException when the email is unknown', async () => {
      userService.findByEmail.mockResolvedValue(null);

      await expect(service.logIn(dto)).rejects.toThrow(UnauthorizedException);
      expect(userService.updateLastVisit).not.toHaveBeenCalled();
    });

    it('throws UnauthorizedException when the password does not match', async () => {
      userService.findByEmail.mockResolvedValue(user);
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(service.logIn(dto)).rejects.toThrow(UnauthorizedException);
      expect(userService.updateLastVisit).not.toHaveBeenCalled();
    });
  });

  describe('refreshJWT', () => {
    const payload = { sub: 'user-1', email: 'jane@example.com', role: 'player', jti: 'jti-old', iat: 0, exp: 0 };

    it('issues a new token and revokes the old jti', async () => {
      userService.findById.mockResolvedValue({ id: 'user-1', email: 'jane@example.com', role: 'admin' });
      jwtService.signAsync.mockResolvedValue('token-new');

      const result = await service.refreshJWT(payload);

      expect(jwtService.signAsync).toHaveBeenCalledWith(
        { sub: 'user-1', email: 'jane@example.com', role: 'admin' },
        { jwtid: expect.any(String) },
      );
      expect(tokenBlocklist.revoke).toHaveBeenCalledWith('jti-old');
      expect(result).toEqual({ accessToken: 'token-new' });
    });

    it('throws UnauthorizedException when the user no longer exists', async () => {
      userService.findById.mockResolvedValue(null);

      await expect(service.refreshJWT(payload)).rejects.toThrow(UnauthorizedException);
      expect(tokenBlocklist.revoke).not.toHaveBeenCalled();
    });
  });

  describe('logOut', () => {
    it('revokes the jti', () => {
      service.logOut({ sub: 'user-1', email: 'jane@example.com', role: 'player', jti: 'jti-1', iat: 0, exp: 0 });

      expect(tokenBlocklist.revoke).toHaveBeenCalledWith('jti-1');
    });
  });

  describe('logInWithGoogle', () => {
    const user = { id: 'user-1', email: 'Jane@Example.com', password: 'hashed', role: 'player' };
    const tokenInfo = (over: Record<string, unknown> = {}) => ({
      aud: 'client-1',
      iss: 'https://accounts.google.com',
      email: 'jane@example.com',
      email_verified: 'true',
      ...over,
    });
    const googleAnswers = (status: number, body: unknown) =>
      jest.spyOn(global, 'fetch').mockResolvedValue({ ok: status === 200, json: async () => body } as Response);

    afterEach(() => jest.restoreAllMocks());

    it('signs in to the account with the verified Google email, whatever its case', async () => {
      const fetchSpy = googleAnswers(200, tokenInfo());
      userService.findByEmailIgnoringCase.mockResolvedValue(user);
      jwtService.signAsync.mockResolvedValue('token-g');

      const result = await service.logInWithGoogle('id-token');

      expect(fetchSpy).toHaveBeenCalledWith('https://oauth2.googleapis.com/tokeninfo?id_token=id-token');
      expect(userService.findByEmailIgnoringCase).toHaveBeenCalledWith('jane@example.com');
      expect(userService.updateLastVisit).toHaveBeenCalledWith('user-1');
      expect(jwtService.signAsync).toHaveBeenCalledWith(
        { sub: 'user-1', email: 'Jane@Example.com', role: 'player' },
        { jwtid: expect.any(String) },
      );
      expect(result).toEqual({ accessToken: 'token-g' });
    });

    it('accepts the issuer without the scheme too', async () => {
      googleAnswers(200, tokenInfo({ iss: 'accounts.google.com' }));
      userService.findByEmailIgnoringCase.mockResolvedValue(user);
      jwtService.signAsync.mockResolvedValue('token-g');

      await expect(service.logInWithGoogle('id-token')).resolves.toEqual({ accessToken: 'token-g' });
    });

    // A token Google minted for another site must not open an account here.
    it.each([
      ['another app', { aud: 'someone-else' }],
      ['an unverified email', { email_verified: 'false' }],
      ['a foreign issuer', { iss: 'https://evil.example' }],
      ['no email', { email: undefined }],
    ])('refuses a token for %s', async (_case, over) => {
      googleAnswers(200, tokenInfo(over));

      await expect(service.logInWithGoogle('id-token')).rejects.toThrow(
        new UnauthorizedException('Invalid Google sign-in'),
      );
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });

    // Google can answer an outage with an HTML page; that must read as a failed sign-in, not a crash.
    it('refuses cleanly when Google does not answer with token info', async () => {
      jest.spyOn(global, 'fetch').mockResolvedValue({
        ok: false,
        json: async () => {
          throw new SyntaxError('Unexpected token <');
        },
      } as unknown as Response);

      await expect(service.logInWithGoogle('id-token')).rejects.toThrow(
        new UnauthorizedException('Invalid Google sign-in'),
      );
      expect(userService.findByEmailIgnoringCase).not.toHaveBeenCalled();
    });

    // Logging in never creates an account: that needs a player and consent, sent to signUpWithGoogle.
    it('does not create an account for an unknown email', async () => {
      googleAnswers(200, tokenInfo());
      userService.findByEmailIgnoringCase.mockResolvedValue(null);

      await expect(service.logInWithGoogle('id-token')).rejects.toThrow(NotFoundException);
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });

    it('is unavailable until GOOGLE_CLIENT_ID is set, without asking Google', async () => {
      config.get.mockReturnValue(undefined);
      const fetchSpy = googleAnswers(200, tokenInfo());

      await expect(service.logInWithGoogle('id-token')).rejects.toThrow(ServiceUnavailableException);
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe('signUpWithGoogle', () => {
    const tokenInfo = {
      aud: 'client-1',
      iss: 'https://accounts.google.com',
      email: 'jane@example.com',
      email_verified: 'true',
    };
    const googleAnswers = (ok: boolean, body: unknown) =>
      jest.spyOn(global, 'fetch').mockResolvedValue({ ok, json: async () => body } as Response);
    const dto = { credential: 'id-token', acceptDataProcessing: true, newPlayer: { name: 'Jane', gender: 'female' } };

    afterEach(() => jest.restoreAllMocks());

    it('creates the account for the email Google verified, with the chosen player and consent, then signs in', async () => {
      googleAnswers(true, tokenInfo);
      userService.findByEmailIgnoringCase.mockResolvedValue(null);
      userService.createUser.mockResolvedValue({ id: 'user-2', email: 'jane@example.com', role: 'player' });
      jwtService.signAsync.mockResolvedValue('token-new');

      const result = await service.signUpWithGoogle(dto);

      expect(userService.createUser).toHaveBeenCalledWith({
        email: 'jane@example.com',
        password: expect.stringMatching(/^[0-9a-f-]{36}$/),
        acceptDataProcessing: true,
        playerId: undefined,
        newPlayer: { name: 'Jane', gender: 'female' },
      });
      expect(jwtService.signAsync).toHaveBeenCalledWith(
        { sub: 'user-2', email: 'jane@example.com', role: 'player' },
        { jwtid: expect.any(String) },
      );
      expect(result).toEqual({ accessToken: 'token-new' });
    });

    it('gives each Google account a different random password', async () => {
      googleAnswers(true, tokenInfo);
      userService.findByEmailIgnoringCase.mockResolvedValue(null);
      userService.createUser.mockResolvedValue({ id: 'user-2', email: 'jane@example.com', role: 'player' });

      await service.signUpWithGoogle(dto);
      await service.signUpWithGoogle(dto);

      const [first, second] = userService.createUser.mock.calls.map(([arg]) => arg.password);
      expect(first).not.toEqual(second);
    });

    // createUser is where consent and the player link are enforced, so both must reach it as sent.
    it('hands a refused consent and a picked player to createUser unchanged', async () => {
      googleAnswers(true, tokenInfo);
      userService.findByEmailIgnoringCase.mockResolvedValue(null);
      userService.createUser.mockRejectedValue(new BadRequestException('consent'));

      await expect(
        service.signUpWithGoogle({ credential: 'id-token', acceptDataProcessing: false, playerId: 'player-7' }),
      ).rejects.toThrow(BadRequestException);
      expect(userService.createUser).toHaveBeenCalledWith(
        expect.objectContaining({ acceptDataProcessing: false, playerId: 'player-7', newPlayer: undefined }),
      );
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });

    // A double submit must not fail or create a second account for the same person.
    it('signs in to the existing account instead of creating another', async () => {
      googleAnswers(true, tokenInfo);
      userService.findByEmailIgnoringCase.mockResolvedValue({
        id: 'user-1',
        email: 'Jane@Example.com',
        role: 'player',
      });
      jwtService.signAsync.mockResolvedValue('token-old');

      await expect(service.signUpWithGoogle(dto)).resolves.toEqual({ accessToken: 'token-old' });
      expect(userService.createUser).not.toHaveBeenCalled();
    });

    it('creates nothing for a token Google rejects', async () => {
      googleAnswers(false, { error: 'invalid_token' });

      await expect(service.signUpWithGoogle(dto)).rejects.toThrow(UnauthorizedException);
      expect(userService.createUser).not.toHaveBeenCalled();
    });

    it('creates nothing for a token minted for another app', async () => {
      googleAnswers(true, { ...tokenInfo, aud: 'someone-else' });

      await expect(service.signUpWithGoogle(dto)).rejects.toThrow(UnauthorizedException);
      expect(userService.createUser).not.toHaveBeenCalled();
    });

    it('is unavailable until GOOGLE_CLIENT_ID is set', async () => {
      config.get.mockReturnValue(undefined);

      await expect(service.signUpWithGoogle(dto)).rejects.toThrow(ServiceUnavailableException);
      expect(userService.createUser).not.toHaveBeenCalled();
    });
  });
});
