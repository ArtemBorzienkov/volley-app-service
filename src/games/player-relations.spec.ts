import { computePlayerRelations, RelationGame } from './player-relations';

const game = (
  team1: [string, string],
  team2: [string, string],
  team1Points: number,
  team2Points: number,
): RelationGame => ({
  team1,
  team2,
  team1Points,
  team2Points,
});

const relation = (relations: ReturnType<typeof computePlayerRelations>, playerId: string) =>
  relations.find((entry) => entry.playerId === playerId);

describe('computePlayerRelations', () => {
  it('records a won game with the partner and against both opponents', () => {
    const relations = computePlayerRelations('me', [game(['me', 'pa'], ['o1', 'o2'], 21, 15)]);

    expect(relation(relations, 'pa')).toEqual({
      playerId: 'pa',
      asPartner: { games: 1, wins: 1, losses: 0, draws: 0, pointsFor: 21, pointsAgainst: 15 },
      asOpponent: { games: 0, wins: 0, losses: 0, draws: 0, pointsFor: 0, pointsAgainst: 0 },
    });
    expect(relation(relations, 'o1')!.asOpponent).toEqual({
      games: 1,
      wins: 1,
      losses: 0,
      draws: 0,
      pointsFor: 21,
      pointsAgainst: 15,
    });
    expect(relation(relations, 'o2')!.asOpponent.wins).toBe(1);
  });

  // The player's side is whichever one they are on — team 2 must read the scores the other way round.
  it('reads the score from the player’s own side when they were team 2', () => {
    const relations = computePlayerRelations('me', [game(['o1', 'o2'], ['pa', 'me'], 21, 15)]);

    expect(relation(relations, 'pa')!.asPartner).toEqual({
      games: 1,
      wins: 0,
      losses: 1,
      draws: 0,
      pointsFor: 15,
      pointsAgainst: 21,
    });
    expect(relation(relations, 'o1')!.asOpponent.losses).toBe(1);
  });

  it('adds up several games with the same player', () => {
    const relations = computePlayerRelations('me', [
      game(['me', 'pa'], ['o1', 'o2'], 21, 15),
      game(['me', 'pa'], ['o1', 'o3'], 18, 21),
      game(['me', 'o3'], ['pa', 'o1'], 21, 19),
    ]);

    expect(relation(relations, 'pa')!.asPartner).toEqual({
      games: 2,
      wins: 1,
      losses: 1,
      draws: 0,
      pointsFor: 39,
      pointsAgainst: 36,
    });
    // pa was also an opponent once, which counts separately.
    expect(relation(relations, 'pa')!.asOpponent).toEqual({
      games: 1,
      wins: 1,
      losses: 0,
      draws: 0,
      pointsFor: 21,
      pointsAgainst: 19,
    });
    expect(relation(relations, 'o1')!.asOpponent).toMatchObject({ games: 3, wins: 2, losses: 1 });
  });

  it('counts equal points as a draw, not a win or a loss', () => {
    const relations = computePlayerRelations('me', [game(['me', 'pa'], ['o1', 'o2'], 15, 15)]);

    expect(relation(relations, 'pa')!.asPartner).toMatchObject({ games: 1, wins: 0, losses: 0, draws: 1 });
  });

  it('never lists the player against themselves', () => {
    const relations = computePlayerRelations('me', [game(['me', 'pa'], ['o1', 'o2'], 21, 15)]);

    expect(relation(relations, 'me')).toBeUndefined();
  });

  it('ignores games the player is not in', () => {
    expect(computePlayerRelations('me', [game(['a', 'b'], ['c', 'd'], 21, 15)])).toEqual([]);
  });

  // Bad data: counting it would credit the player with beating themselves and their "partner".
  it('skips a game that lists the player on both sides', () => {
    expect(computePlayerRelations('me', [game(['me', 'pa'], ['me', 'o1'], 21, 15)])).toEqual([]);
  });

  it('lists the players shared most games with first, then by id', () => {
    const relations = computePlayerRelations('me', [
      game(['me', 'pa'], ['o1', 'o2'], 21, 15),
      game(['me', 'pa'], ['o1', 'o3'], 21, 15),
      game(['me', 'o3'], ['pa', 'o1'], 21, 15),
    ]);

    expect(relations.map((entry) => entry.playerId)).toEqual(['o1', 'pa', 'o3', 'o2']);
  });
});
