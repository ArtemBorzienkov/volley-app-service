import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateGameDto } from './dto/create-game.dto';
import { UpdateGameDto } from './dto/update-game.dto';
import { GameResponseDto } from './dto/game-response.dto';
import { PlayerGameRowDto, PlayerGamesResponseDto, PlayerRelationDto } from './dto/player-game-row.dto';
import { computePlayerRelations } from './player-relations';

// Anonymity is a property of the linked account, so a published game row carries it per player.
const GAME_PLAYER_SELECT = {
  id: true,
  name: true,
  user: { select: { isAnonymous: true } },
} as const;

const mapGamePlayer = (player: any) => ({
  id: player.id,
  name: player.name,
  isAnonymous: player.user?.isAnonymous ?? false,
});

@Injectable()
export class GamesService {
  constructor(private prisma: PrismaService) {}

  async getPlayerGames(playerId: string, skip = 0, take = 100): Promise<PlayerGamesResponseDto> {
    const where = {
      OR: [
        { team1Player1Id: playerId },
        { team1Player2Id: playerId },
        { team2Player1Id: playerId },
        { team2Player2Id: playerId },
      ],
    };

    const [games, total] = await Promise.all([
      this.prisma.game.findMany({
        where,
        // Reverse of the aggregation order (date/createdAt/id asc) so the
        // newest game is first and the rank chain reads correctly bottom-up.
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take,
        include: {
          team1Player1: { select: GAME_PLAYER_SELECT },
          team1Player2: { select: GAME_PLAYER_SELECT },
          team2Player1: { select: GAME_PLAYER_SELECT },
          team2Player2: { select: GAME_PLAYER_SELECT },
          gamePlayerRanks: {
            where: { playerId },
            select: { rankChange: true, rank: true },
          },
        },
      }),
      this.prisma.game.count({ where }),
    ]);

    return {
      games: games.map((game) => this.mapToPlayerGameRow(game, playerId)),
      total,
    };
  }

  /**
   * The player's record with everyone they have shared a game with — as a partner and as an opponent —
   * most games together first. Built from every game the player is in, so it is never paginated.
   */
  async getPlayerRelations(playerId: string): Promise<PlayerRelationDto[]> {
    const games = await this.prisma.game.findMany({
      where: {
        OR: [
          { team1Player1Id: playerId },
          { team1Player2Id: playerId },
          { team2Player1Id: playerId },
          { team2Player2Id: playerId },
        ],
      },
      include: {
        team1Player1: { select: GAME_PLAYER_SELECT },
        team1Player2: { select: GAME_PLAYER_SELECT },
        team2Player1: { select: GAME_PLAYER_SELECT },
        team2Player2: { select: GAME_PLAYER_SELECT },
      },
    });

    const playersById = new Map<string, ReturnType<typeof mapGamePlayer>>();
    for (const game of games) {
      for (const player of [game.team1Player1, game.team1Player2, game.team2Player1, game.team2Player2]) {
        playersById.set(player.id, mapGamePlayer(player));
      }
    }

    const relations = computePlayerRelations(
      playerId,
      games.map((game) => ({
        team1: [game.team1Player1Id, game.team1Player2Id],
        team2: [game.team2Player1Id, game.team2Player2Id],
        team1Points: game.team1Points,
        team2Points: game.team2Points,
      })),
    );

    return relations.map(({ playerId: otherId, asPartner, asOpponent }) => ({
      player: playersById.get(otherId) as ReturnType<typeof mapGamePlayer>,
      asPartner,
      asOpponent,
    }));
  }

  private mapToPlayerGameRow(game: any, playerId: string): PlayerGameRowDto {
    const team1 = {
      player1: mapGamePlayer(game.team1Player1),
      player2: mapGamePlayer(game.team1Player2),
      points: game.team1Points,
    };
    const team2 = {
      player1: mapGamePlayer(game.team2Player1),
      player2: mapGamePlayer(game.team2Player2),
      points: game.team2Points,
    };

    // Reorient so the page player is always team1.player1.
    const onTeam1 = game.team1Player1Id === playerId || game.team1Player2Id === playerId;
    const playerTeam = onTeam1 ? team1 : team2;
    const opponentTeam = onTeam1 ? team2 : team1;

    const playerIsFirst = playerTeam.player1.id === playerId;

    return {
      gameId: game.id,
      date: game.date,
      team1: {
        player1: playerIsFirst ? playerTeam.player1 : playerTeam.player2,
        player2: playerIsFirst ? playerTeam.player2 : playerTeam.player1,
        points: playerTeam.points,
      },
      team2: {
        player1: opponentTeam.player1,
        player2: opponentTeam.player2,
        points: opponentTeam.points,
      },
      rankChange: game.gamePlayerRanks[0]?.rankChange ?? 0,
      newRating: game.gamePlayerRanks[0]?.rank ?? 0,
    };
  }

  async create(createGameDto: CreateGameDto): Promise<GameResponseDto> {
    // Validate team composition
    await this.validateTeamComposition(
      createGameDto.team1Player1Id,
      createGameDto.team1Player2Id,
      createGameDto.team2Player1Id,
      createGameDto.team2Player2Id,
    );

    // Validate event exists
    const event = await this.prisma.event.findUnique({
      where: { id: createGameDto.eventId },
    });

    if (!event) {
      throw new NotFoundException(`Event with ID ${createGameDto.eventId} not found`);
    }

    const gameDate = new Date(createGameDto.date);

    // Create game and update player statistics in a transaction
    const game = await this.prisma.$transaction(async (tx) => {
      const newGame = await tx.game.create({
        data: {
          eventId: createGameDto.eventId,
          team1Player1Id: createGameDto.team1Player1Id,
          team1Player2Id: createGameDto.team1Player2Id,
          team2Player1Id: createGameDto.team2Player1Id,
          team2Player2Id: createGameDto.team2Player2Id,
          team1Points: createGameDto.team1Points,
          team2Points: createGameDto.team2Points,
          date: gameDate,
          location: createGameDto.location,
        },
      });

      // Determine winner by points
      const team1Won = createGameDto.team1Points > createGameDto.team2Points;

      // Update player statistics
      await this.updatePlayerStatsForGame(tx, createGameDto.team1Player1Id, team1Won);
      await this.updatePlayerStatsForGame(tx, createGameDto.team1Player2Id, team1Won);
      await this.updatePlayerStatsForGame(tx, createGameDto.team2Player1Id, !team1Won);
      await this.updatePlayerStatsForGame(tx, createGameDto.team2Player2Id, !team1Won);

      return newGame;
    });

    return this.mapToResponseDto(game);
  }

  async findAll(limit = 5): Promise<GameResponseDto[]> {
    const games = await this.prisma.game.findMany({
      orderBy: { date: 'desc' },
      take: limit,
    });

    return games.map((game) => this.mapToResponseDto(game));
  }

  async findAllWithCount(limit = 5): Promise<{ games: GameResponseDto[]; allGamesCount: number }> {
    const [games, allGamesCount] = await Promise.all([
      this.prisma.game.findMany({
        orderBy: { date: 'desc' },
        take: limit,
      }),
      this.prisma.game.count(),
    ]);

    return {
      games: games.map((game) => this.mapToResponseDto(game)),
      allGamesCount,
    };
  }

  async findOne(id: string): Promise<GameResponseDto> {
    const game = await this.prisma.game.findUnique({
      where: { id },
    });

    if (!game) {
      throw new NotFoundException(`Game with ID ${id} not found`);
    }

    return this.mapToResponseDto(game);
  }

  async update(id: string, updateGameDto: UpdateGameDto): Promise<GameResponseDto> {
    const existingGame = await this.prisma.game.findUnique({
      where: { id },
    });

    if (!existingGame) {
      throw new NotFoundException(`Game with ID ${id} not found`);
    }

    // If team composition is being updated, validate it
    if (
      updateGameDto.team1Player1Id ||
      updateGameDto.team1Player2Id ||
      updateGameDto.team2Player1Id ||
      updateGameDto.team2Player2Id
    ) {
      await this.validateTeamComposition(
        updateGameDto.team1Player1Id ?? existingGame.team1Player1Id,
        updateGameDto.team1Player2Id ?? existingGame.team1Player2Id,
        updateGameDto.team2Player1Id ?? existingGame.team2Player1Id,
        updateGameDto.team2Player2Id ?? existingGame.team2Player2Id,
      );
    }

    // If event is being updated, validate it exists
    const eventId = updateGameDto.eventId ?? existingGame.eventId;
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
    });

    if (!event) {
      throw new NotFoundException(`Event with ID ${eventId} not found`);
    }

    const gameDate = updateGameDto.date ? new Date(updateGameDto.date) : existingGame.date;

    // Update game and recalculate statistics in a transaction
    const updatedGame = await this.prisma.$transaction(async (tx) => {
      // First, revert old statistics
      const oldTeam1Won = existingGame.team1Points > existingGame.team2Points;
      await this.revertPlayerStatsForGame(tx, existingGame.team1Player1Id, oldTeam1Won);
      await this.revertPlayerStatsForGame(tx, existingGame.team1Player2Id, oldTeam1Won);
      await this.revertPlayerStatsForGame(tx, existingGame.team2Player1Id, !oldTeam1Won);
      await this.revertPlayerStatsForGame(tx, existingGame.team2Player2Id, !oldTeam1Won);

      // Update game
      const updateData: any = {};
      if (updateGameDto.eventId !== undefined) updateData.eventId = updateGameDto.eventId;
      if (updateGameDto.team1Player1Id !== undefined) updateData.team1Player1Id = updateGameDto.team1Player1Id;
      if (updateGameDto.team1Player2Id !== undefined) updateData.team1Player2Id = updateGameDto.team1Player2Id;
      if (updateGameDto.team2Player1Id !== undefined) updateData.team2Player1Id = updateGameDto.team2Player1Id;
      if (updateGameDto.team2Player2Id !== undefined) updateData.team2Player2Id = updateGameDto.team2Player2Id;
      if (updateGameDto.team1Points !== undefined) updateData.team1Points = updateGameDto.team1Points;
      if (updateGameDto.team2Points !== undefined) updateData.team2Points = updateGameDto.team2Points;
      if (updateGameDto.date !== undefined) updateData.date = new Date(updateGameDto.date);
      if (updateGameDto.location !== undefined) updateData.location = updateGameDto.location;

      const game = await tx.game.update({
        where: { id },
        data: updateData,
      });

      // Apply new statistics
      const newTeam1Won = game.team1Points > game.team2Points;
      await this.updatePlayerStatsForGame(tx, game.team1Player1Id, newTeam1Won);
      await this.updatePlayerStatsForGame(tx, game.team1Player2Id, newTeam1Won);
      await this.updatePlayerStatsForGame(tx, game.team2Player1Id, !newTeam1Won);
      await this.updatePlayerStatsForGame(tx, game.team2Player2Id, !newTeam1Won);

      return game;
    });

    return this.mapToResponseDto(updatedGame);
  }

  async remove(id: string): Promise<void> {
    const game = await this.prisma.game.findUnique({
      where: { id },
    });

    if (!game) {
      throw new NotFoundException(`Game with ID ${id} not found`);
    }

    // Delete game and revert statistics in a transaction
    await this.prisma.$transaction(async (tx) => {
      // Revert statistics
      const team1Won = game.team1Points > game.team2Points;
      await this.revertPlayerStatsForGame(tx, game.team1Player1Id, team1Won);
      await this.revertPlayerStatsForGame(tx, game.team1Player2Id, team1Won);
      await this.revertPlayerStatsForGame(tx, game.team2Player1Id, !team1Won);
      await this.revertPlayerStatsForGame(tx, game.team2Player2Id, !team1Won);

      // Delete game
      await tx.game.delete({
        where: { id },
      });
    });
  }

  private async validateTeamComposition(
    team1Player1Id: string,
    team1Player2Id: string,
    team2Player1Id: string,
    team2Player2Id: string,
  ): Promise<void> {
    // Check that team1 has 2 unique players
    if (team1Player1Id === team1Player2Id) {
      throw new BadRequestException('Team 1 must have 2 different players');
    }

    // Check that team2 has 2 unique players
    if (team2Player1Id === team2Player2Id) {
      throw new BadRequestException('Team 2 must have 2 different players');
    }

    // Check that no player is on both teams
    const team1Players = [team1Player1Id, team1Player2Id];
    const team2Players = [team2Player1Id, team2Player2Id];

    for (const playerId of team1Players) {
      if (team2Players.includes(playerId)) {
        throw new BadRequestException(`Player ${playerId} cannot be on both teams`);
      }
    }

    // Verify all players exist
    const allPlayerIds = [team1Player1Id, team1Player2Id, team2Player1Id, team2Player2Id];
    const uniquePlayerIds = [...new Set(allPlayerIds)];

    const players = await this.prisma.player.findMany({
      where: {
        id: {
          in: uniquePlayerIds,
        },
      },
    });

    if (players.length !== uniquePlayerIds.length) {
      const foundIds = players.map((p) => p.id);
      const missingIds = uniquePlayerIds.filter((id) => !foundIds.includes(id));
      throw new NotFoundException(`Players not found: ${missingIds.join(', ')}`);
    }
  }

  private async updatePlayerStatsForGame(tx: any, playerId: string, won: boolean): Promise<void> {
    await tx.playerStats.upsert({
      where: { playerId },
      create: {
        playerId,
        totalGames: 1,
        totalWins: won ? 1 : 0,
        totalLosses: won ? 0 : 1,
      },
      update: {
        totalGames: { increment: 1 },
        totalWins: won ? { increment: 1 } : undefined,
        totalLosses: won ? undefined : { increment: 1 },
      },
    });
  }

  private async revertPlayerStatsForGame(tx: any, playerId: string, won: boolean): Promise<void> {
    const stats = await tx.playerStats.findUnique({
      where: { playerId },
    });

    if (stats) {
      await tx.playerStats.update({
        where: { playerId },
        data: {
          totalGames: { decrement: 1 },
          totalWins: won ? { decrement: 1 } : undefined,
          totalLosses: won ? undefined : { decrement: 1 },
        },
      });
    }
  }

  private mapToResponseDto(game: any): GameResponseDto {
    return {
      id: game.id,
      eventId: game.eventId,
      team1Player1Id: game.team1Player1Id,
      team1Player2Id: game.team1Player2Id,
      team2Player1Id: game.team2Player1Id,
      team2Player2Id: game.team2Player2Id,
      team1Points: game.team1Points,
      team2Points: game.team2Points,
      date: game.date,
      location: game.location,
      createdAt: game.createdAt,
      updatedAt: game.updatedAt,
    };
  }
}
