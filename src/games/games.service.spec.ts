import { Test, TestingModule } from '@nestjs/testing';
import { GamesService } from './games.service';
import { PrismaService } from '../prisma/prisma.service';

const player = (id: string, isAnonymous = false) => ({ id, name: id.toUpperCase(), user: { isAnonymous } });

const gameRow = (ids: [string, string, string, string], team1Points: number, team2Points: number, anonymous = '') => ({
  id: ids.join('-'),
  team1Player1Id: ids[0],
  team1Player2Id: ids[1],
  team2Player1Id: ids[2],
  team2Player2Id: ids[3],
  team1Points,
  team2Points,
  team1Player1: player(ids[0], ids[0] === anonymous),
  team1Player2: player(ids[1], ids[1] === anonymous),
  team2Player1: player(ids[2], ids[2] === anonymous),
  team2Player2: player(ids[3], ids[3] === anonymous),
});

describe('GamesService.getPlayerRelations', () => {
  let service: GamesService;
  let prisma: { game: { findMany: jest.Mock } };

  beforeEach(async () => {
    prisma = { game: { findMany: jest.fn(async () => []) } };
    const module: TestingModule = await Test.createTestingModule({
      providers: [GamesService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = module.get(GamesService);
  });

  it('reads every game the player is in, whichever slot they held', async () => {
    await service.getPlayerRelations('me');

    expect(prisma.game.findMany.mock.calls[0][0].where).toEqual({
      OR: [{ team1Player1Id: 'me' }, { team1Player2Id: 'me' }, { team2Player1Id: 'me' }, { team2Player2Id: 'me' }],
    });
  });

  it('names each other player and keeps their record as partner and opponent', async () => {
    prisma.game.findMany.mockResolvedValue([
      gameRow(['me', 'pa', 'o1', 'o2'], 21, 15),
      gameRow(['o1', 'pa', 'me', 'o2'], 21, 18),
    ]);

    const relations = await service.getPlayerRelations('me');

    const pa = relations.find((entry) => entry.player.id === 'pa')!;
    expect(pa.player).toEqual({ id: 'pa', name: 'PA', isAnonymous: false });
    expect(pa.asPartner).toEqual({ games: 1, wins: 1, losses: 0, draws: 0, pointsFor: 21, pointsAgainst: 15 });
    expect(pa.asOpponent).toEqual({ games: 1, wins: 0, losses: 1, draws: 0, pointsFor: 18, pointsAgainst: 21 });
    expect(relations.find((entry) => entry.player.id === 'o2')!.asOpponent.games).toBe(1);
    expect(relations.find((entry) => entry.player.id === 'o2')!.asPartner.games).toBe(1);
  });

  // The UI masks the name — the flag has to travel with it, as on every other player payload.
  it('carries each player’s anonymity flag', async () => {
    prisma.game.findMany.mockResolvedValue([gameRow(['me', 'pa', 'o1', 'o2'], 21, 15, 'o1')]);

    const relations = await service.getPlayerRelations('me');

    expect(relations.find((entry) => entry.player.id === 'o1')!.player.isAnonymous).toBe(true);
  });

  it('returns nothing for a player with no games', async () => {
    expect(await service.getPlayerRelations('me')).toEqual([]);
  });
});
