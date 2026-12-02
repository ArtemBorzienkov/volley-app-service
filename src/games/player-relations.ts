/**
 * How a player has done alongside and against everyone they have shared a court with.
 *
 * Pure: the service supplies the games, this decides who was a partner, who an opponent, and who won.
 */

export interface RelationGame {
  team1: [string, string];
  team2: [string, string];
  team1Points: number;
  team2Points: number;
}

export interface RelationRecord {
  games: number;
  wins: number;
  losses: number;
  /** Equal points — a game the scoring does not call either way. */
  draws: number;
  /** Points the player's side scored, and conceded, in these games. */
  pointsFor: number;
  pointsAgainst: number;
}

export interface PlayerRelation {
  playerId: string;
  /** Games where they were on the same side. */
  asPartner: RelationRecord;
  /** Games where they were on opposite sides. */
  asOpponent: RelationRecord;
}

const emptyRecord = (): RelationRecord => ({
  games: 0,
  wins: 0,
  losses: 0,
  draws: 0,
  pointsFor: 0,
  pointsAgainst: 0,
});

const record = (target: RelationRecord, scored: number, conceded: number): void => {
  target.games += 1;
  target.pointsFor += scored;
  target.pointsAgainst += conceded;
  if (scored > conceded) target.wins += 1;
  else if (scored < conceded) target.losses += 1;
  else target.draws += 1;
};

/**
 * Every other player `playerId` has shared a game with, most games together first (partner and
 * opponent games combined), then by id so the order is stable.
 *
 * A game the player is not in, or is listed on both sides of, is skipped — the latter is bad data,
 * and counting it would credit the player with beating themselves.
 */
export const computePlayerRelations = (playerId: string, games: RelationGame[]): PlayerRelation[] => {
  const relations = new Map<string, PlayerRelation>();
  const relationOf = (otherId: string): PlayerRelation => {
    let relation = relations.get(otherId);
    if (!relation) {
      relation = { playerId: otherId, asPartner: emptyRecord(), asOpponent: emptyRecord() };
      relations.set(otherId, relation);
    }
    return relation;
  };

  for (const game of games) {
    const onTeam1 = game.team1.includes(playerId);
    const onTeam2 = game.team2.includes(playerId);
    if (onTeam1 === onTeam2) continue;

    const [mine, theirs] = onTeam1 ? [game.team1, game.team2] : [game.team2, game.team1];
    const [scored, conceded] = onTeam1 ? [game.team1Points, game.team2Points] : [game.team2Points, game.team1Points];

    for (const partnerId of mine) {
      if (partnerId !== playerId) record(relationOf(partnerId).asPartner, scored, conceded);
    }
    for (const opponentId of theirs) {
      record(relationOf(opponentId).asOpponent, scored, conceded);
    }
  }

  const total = (relation: PlayerRelation) => relation.asPartner.games + relation.asOpponent.games;
  return Array.from(relations.values()).sort((one, two) => {
    if (total(two) !== total(one)) return total(two) - total(one);
    return one.playerId < two.playerId ? -1 : 1;
  });
};
