export class PlayerGameRowPlayerDto {
  id: string;
  name: string;
  /** True when the account behind this player asked not to have their name published unmasked. */
  isAnonymous: boolean;
}

export class PlayerGameRowTeamDto {
  player1: PlayerGameRowPlayerDto;
  player2: PlayerGameRowPlayerDto;
  points: number;
}

export class PlayerGameRowDto {
  gameId: string;
  date: Date;
  team1: PlayerGameRowTeamDto; // page player's team; page player is player1
  team2: PlayerGameRowTeamDto;
  rankChange: number; // page player's rating change for this game
  newRating: number; // page player's rating after this game (post-change)
}

export class PlayerGamesResponseDto {
  games: PlayerGameRowDto[];
  total: number;
}

export class PlayerRelationRecordDto {
  games: number;
  wins: number;
  losses: number;
  /** Equal points — neither side won. */
  draws: number;
  pointsFor: number;
  pointsAgainst: number;
}

/** The page player's record with one other player, alongside them and against them. */
export class PlayerRelationDto {
  player: PlayerGameRowPlayerDto;
  asPartner: PlayerRelationRecordDto;
  asOpponent: PlayerRelationRecordDto;
}
