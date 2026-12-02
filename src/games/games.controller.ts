import { Controller, Get, Post, Body, Patch, Param, Delete, Query, HttpCode, HttpStatus } from '@nestjs/common';
import { GamesService } from './games.service';
import { CreateGameDto } from './dto/create-game.dto';
import { UpdateGameDto } from './dto/update-game.dto';
import { GameResponseDto } from './dto/game-response.dto';
import { GamesQueryDto } from './dto/games-query.dto';
import { PlayerGamesResponseDto, PlayerRelationDto } from './dto/player-game-row.dto';

@Controller('games')
export class GamesController {
  constructor(private readonly gamesService: GamesService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() createGameDto: CreateGameDto): Promise<GameResponseDto> {
    return this.gamesService.create(createGameDto);
  }

  @Get()
  async findAll(@Query() query: GamesQueryDto): Promise<{ games: GameResponseDto[]; allGamesCount: number }> {
    const limit = query.limit || 200;
    return this.gamesService.findAllWithCount(limit);
  }

  @Get('player/:playerId')
  async getPlayerGames(
    @Param('playerId') playerId: string,
    @Query('skip') skip?: string,
    @Query('take') take?: string,
  ): Promise<PlayerGamesResponseDto> {
    const skipNumber = skip ? parseInt(skip, 10) : 0;
    const takeNumber = take ? parseInt(take, 10) : 100;
    return this.gamesService.getPlayerGames(playerId, skipNumber, takeNumber);
  }

  @Get('player/:playerId/relations')
  async getPlayerRelations(@Param('playerId') playerId: string): Promise<PlayerRelationDto[]> {
    return this.gamesService.getPlayerRelations(playerId);
  }

  @Get(':id')
  async findOne(@Param('id') id: string): Promise<GameResponseDto> {
    return this.gamesService.findOne(id);
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() updateGameDto: UpdateGameDto): Promise<GameResponseDto> {
    return this.gamesService.update(id, updateGameDto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string): Promise<void> {
    return this.gamesService.remove(id);
  }
}
