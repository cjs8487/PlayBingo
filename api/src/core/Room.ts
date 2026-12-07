import { GeneratorSettings } from '@playbingo/shared';
import {
    Cell,
    ChangeColorAction,
    ChangeRaceHandlerAction,
    ChatAction,
    ChatMessage,
    JoinAction,
    JoinTeamAction,
    LeaveAction,
    MarkAction,
    NewCardAction,
    Player as PlayerData,
    RevealedCell,
    RoomData,
    ServerMessage,
    SetChatEnabledAction,
    SetTeamsEnabledAction,
    Team as TeamData,
    UnmarkAction,
} from '@playbingo/types';
import { BingoMode } from '@prisma/client';
import { EventEmitter, type EventEmitterEventMap } from 'node:events';
import { randomUUID } from 'node:crypto';
import prand from 'pure-rand';
import { roomCleanupInactive } from '../Environment';
import { logDebug, logError, logInfo, logWarn } from '../Logger';
import {
    invalidateToken,
    Permissions,
    RoomTokenPayload,
} from '../auth/RoomAuth';
import { isStaff } from '../database/Users';
import {
    getDifficultyGroupCount,
    getDifficultyVariant,
    isModerator,
    useTypedRandom,
} from '../database/games/Games';
import { getCategories } from '../database/games/GoalCategories';
import { goalsForGameFull } from '../database/games/Goals';
import { shuffle } from '../util/Array';
import {
    computeLineMasks,
    getModeString,
    listToBoard,
    normalizeBoardSeed,
    rowColToMask,
} from '../util/RoomUtils';
import Player from './Player';
import type {
    RoomEventArguments,
    RoomEventEmitArguments,
    RoomEventName,
} from './RoomEvents';
import { allRooms } from './RoomServer';
import Team from './Team';
import Connection from './connection/Connection';
import { BoardGenerator } from './generation/BoardGenerator';
import { GenerationFailedError } from './generation/GenerationFailedError';
import {
    GeneratorGoal,
    GlobalGenerationState,
} from './generation/GeneratorCore';
import { generateFullRandom, generateRandomTyped } from './generation/Random';
import { generateSRLv5 } from './generation/SRLv5';
import LocalTimer from './integration/races/LocalTimer';
import RaceHandler from './integration/races/RaceHandler';
import RacetimeHandler, { RaceData } from './integration/races/RacetimeHandler';

export enum BoardGenerationMode {
    RANDOM = 'Random',
    SRLv5 = 'SRLv5',
    DIFFICULTY = 'Difficulty',
}

interface BoardGenerationOptionsBase {
    mode: BoardGenerationMode;
    seed?: number;
}

interface BoardGenerationOptionsRandom extends BoardGenerationOptionsBase {
    mode: BoardGenerationMode.RANDOM;
}

interface BoardGenerationOptionsSRLv5 extends BoardGenerationOptionsBase {
    mode: BoardGenerationMode.SRLv5;
}

interface BoardGenerationOptionsDifficulty extends BoardGenerationOptionsBase {
    mode: BoardGenerationMode.DIFFICULTY;
    difficulty: string;
}

export type BoardGenerationOptions =
    | BoardGenerationOptionsRandom
    | BoardGenerationOptionsSRLv5
    | BoardGenerationOptionsDifficulty;

export interface RacetimeCreationInputs {
    category: string | null;
    goal: string | null;
    token?: string;
}

export type { RoomEvents } from './RoomEvents';

type ListenerArguments = RoomEventArguments & EventEmitterEventMap;
type ListenerName = keyof ListenerArguments;
type RoomListener<Event extends ListenerName> = (
    ...args: ListenerArguments[Event]
) => void;

/**
 * Represents a room in the PlayBingo service. A room is container for a single
 * "game" of bingo, containing the board, game state, history, and all other
 * game level data.
 */
export default class Room extends EventEmitter {
    name: string;
    game: string;
    gameSlug: string;
    password: string;
    slug: string;
    board: RevealedCell[][];
    chatHistory: ChatMessage[];
    id: string;
    hideCard: boolean;
    bingoMode: BingoMode;
    lineCount: number;
    variantName: string;
    exploration: boolean = false;
    alwaysRevealedMask: bigint = 0n;
    seed: number;
    teamsEnabled: boolean;
    chatEnabled: boolean = true;

    lastGenerationMode: BoardGenerationOptions;

    victoryMasks: bigint[];
    completed: boolean;

    generatorSettings?: GeneratorSettings;
    newGenerator: boolean;

    racetimeEligible: boolean;
    raceHandler: RaceHandler;

    lastMessage: number;

    inactivityWarningTimeout?: NodeJS.Timeout;
    closeTimeout?: NodeJS.Timeout;

    teams: Map<string, Team>;
    spectators: Map<string, Player>;

    constructor(
        name: string,
        game: string,
        gameSlug: string,
        slug: string,
        password: string,
        id: string,
        hideCard: boolean,
        bingoMode: BingoMode,
        lineCount: number,
        racetimeEligible: boolean,
        variantName: string,
        seed: number,
        explorationStart?: string,
        racetimeUrl?: string,
        generatorSettings?: GeneratorSettings,
        public boardWidth: number = 5,
        public boardHeight: number = 5,
        teamsEnabled: boolean = false,
    ) {
        super();

        this.name = name;
        this.game = game;
        this.gameSlug = gameSlug;
        this.password = password;
        this.slug = slug;
        this.chatHistory = [];
        this.on('board:cellUpdate', () => {
            this.checkWinConditions();
        });
        const onGoalChanged = () => {
            this.checkWinConditions();
        };
        this.on('board:goalMarked', onGoalChanged);
        this.on('board:goalUnmarked', onGoalChanged);
        this.id = id;
        this.bingoMode = bingoMode;
        this.lineCount = lineCount;
        this.variantName = variantName;

        this.lastGenerationMode = { mode: BoardGenerationMode.RANDOM };

        this.racetimeEligible = !!racetimeEligible;
        if (this.racetimeEligible) {
            this.raceHandler = new RacetimeHandler(this);
        } else {
            this.raceHandler = new LocalTimer(this);
        }

        this.board = [];

        if (racetimeUrl) {
            this.raceHandler.connect(racetimeUrl);
        }

        this.victoryMasks = [];

        this.hideCard = hideCard;
        this.completed = false;

        this.generatorSettings = generatorSettings;
        this.newGenerator = !!generatorSettings;

        this.lastMessage = Date.now();
        this.inactivityWarningTimeout = setTimeout(
            () => this.warnClose(),
            roomCleanupInactive,
        );

        this.teams = new Map<string, Team>();
        this.spectators = new Map<string, Player>();

        this.seed = seed;
        this.teamsEnabled = teamsEnabled;

        if (explorationStart) {
            this.exploration = true;
            switch (explorationStart) {
                case 'TL':
                    this.alwaysRevealedMask |= rowColToMask(0, 0, boardWidth);
                    break;
                case 'TR':
                    this.alwaysRevealedMask |= rowColToMask(
                        0,
                        boardWidth - 1,
                        boardWidth,
                    );
                    break;
                case 'BL':
                    this.alwaysRevealedMask |= rowColToMask(
                        boardHeight - 1,
                        0,
                        boardWidth,
                    );
                    break;
                case 'BR':
                    this.alwaysRevealedMask |= rowColToMask(
                        boardHeight - 1,
                        boardWidth - 1,
                        boardWidth,
                    );
                    break;
                case 'CENTER':
                    for (const row of new Set([
                        Math.floor((boardHeight - 1) / 2),
                        Math.floor(boardHeight / 2),
                    ])) {
                        for (const col of new Set([
                            Math.floor((boardWidth - 1) / 2),
                            Math.floor(boardWidth / 2),
                        ])) {
                            this.alwaysRevealedMask |= rowColToMask(
                                row,
                                col,
                                boardWidth,
                            );
                        }
                    }
                    break;
                default:
                    const startCount = Number(explorationStart);
                    if (isNaN(startCount)) {
                        this.logWarn(
                            'Unknown starting square for exploration. Exploration was not enabled for this room.',
                        );
                        this.exploration = false;
                    }
                    const cells = [...Array(boardWidth * boardHeight).keys()];
                    shuffle(cells);
                    for (let i = 0; i < startCount; i++) {
                        const cell = cells.pop();
                        if (cell === undefined) {
                            return;
                        }
                        this.alwaysRevealedMask |= rowColToMask(
                            Math.floor(cell / boardWidth),
                            cell % boardWidth,
                            boardWidth,
                        );
                    }
            }
        }
    }

    //#region EventEmitter
    override on<Event extends ListenerName>(
        event: Event,
        listener: RoomListener<Event>,
    ): this {
        return super.on(event, listener);
    }

    override once<Event extends ListenerName>(
        event: Event,
        listener: RoomListener<Event>,
    ): this {
        return super.once(event, listener);
    }

    override off<Event extends ListenerName>(
        event: Event,
        listener: RoomListener<Event>,
    ): this {
        return super.off(event, listener);
    }

    override addListener<Event extends ListenerName>(
        event: Event,
        listener: RoomListener<Event>,
    ): this {
        return super.addListener(event, listener);
    }

    override prependListener<Event extends ListenerName>(
        event: Event,
        listener: RoomListener<Event>,
    ): this {
        return super.prependListener(event, listener);
    }

    override prependOnceListener<Event extends ListenerName>(
        event: Event,
        listener: RoomListener<Event>,
    ): this {
        return super.prependOnceListener(event, listener);
    }

    override removeListener<Event extends ListenerName>(
        event: Event,
        listener: RoomListener<Event>,
    ): this {
        return super.removeListener(event, listener);
    }

    override removeAllListeners(...args: [event?: ListenerName]): this {
        return super.removeAllListeners(...args);
    }

    override listeners<Event extends ListenerName>(
        event: Event,
    ): RoomListener<Event>[] {
        return super.listeners(event);
    }

    override rawListeners<Event extends ListenerName>(
        event: Event,
    ): RoomListener<Event>[] {
        return super.rawListeners(event);
    }

    override listenerCount<Event extends ListenerName>(
        event: Event,
        listener?: RoomListener<Event>,
    ): number {
        return super.listenerCount(event, listener);
    }

    override emit<Event extends RoomEventName>(
        event: Event,
        ...args: RoomEventEmitArguments<Event>
    ): boolean;
    override emit(event: string | symbol, ...args: unknown[]): boolean {
        if (event === 'newListener' || event === 'removeListener') {
            return super.emit(event, ...args);
        }
        return super.emit(event, args[0], new Date());
    }
    //#endregion

    getAllPlayers(): Player[] {
        const players: Player[] = [...this.spectators.values()];
        this.teams.forEach((team) => {
            team.players.forEach((player) => players.push(player));
        });
        return players;
    }

    getPlayerById(playerId: string): Player | undefined {
        return this.getAllPlayers().find((player) => player.id === playerId);
    }

    getTeamForPlayer(playerId: string): Team | undefined {
        return Array.from(this.teams.values()).find((team) =>
            team.players.has(playerId),
        );
    }

    getTeam(teamId: string): Team | undefined {
        return this.teams.get(teamId);
    }

    /** Creates a new single player team owned by the given player */
    createTeamForPlayer(player: Player): Team {
        const team = new Team(
            this,
            randomUUID(),
            this.teamsEnabled ? `${player.nickname}'s Team` : player.nickname,
            'blue',
        );
        team.addPlayer(player);
        player.teamId = team.id;
        this.teams.set(team.id, team);
        return team;
    }

    /**
     * Removes a player from their current team, deleting the team if they were
     * its last member.
     *
     * @param player The player to remove from a team
     * @param team The team to remove the player from
     *
     * @returns The team the player was removed from, if it still exists
     */
    removePlayerFromTeam(
        player: Player,
        team: Team | undefined,
    ): Team | undefined {
        if (!team) {
            return undefined;
        }
        if (player.teamId === team.id) {
            // Only set teamId to undefined if player didn't join a new team yet
            player.teamId = undefined;
        }
        team.removePlayer(player.id);
        if (team.players.size === 0) {
            this.deleteTeam(team.id);
            return undefined;
        }
        return team;
    }

    /**
     * Moves a player between playing and spectating, creating or tearing down
     * their team as needed.
     *
     * @returns true if the player's participation actually changed
     */
    setPlayerSpectating(player: Player, spectating: boolean) {
        const isSpectating = this.spectators.has(player.id);
        if (isSpectating === spectating) {
            return false;
        }
        if (spectating) {
            const oldTeam = this.getTeamForPlayer(player.id);
            const previousTeam = oldTeam?.toSnapshot() ?? null;
            this.removePlayerFromTeam(player, oldTeam);
            this.spectators.set(player.id, player);
            this.emit('player:teamChanged', {
                player: player.toSnapshot(),
                newTeam: null,
                oldTeam: previousTeam,
            });
        } else {
            this.spectators.delete(player.id);
            const newTeam = this.createTeamForPlayer(player);
            const nextTeam = newTeam.toSnapshot();
            this.emit('player:teamChanged', {
                player: player.toSnapshot(),
                newTeam: nextTeam,
                oldTeam: null,
            });
        }
        this.markActive();
        player.syncBoard();
        return true;
    }

    deleteTeam(teamId: string) {
        const team = this.teams.get(teamId);
        if (!team) {
            return;
        }
        team.destroy();
        this.teams.delete(teamId);
        this.emit('team:disbanded', { team: team.toSnapshot() });
        // the team no longer exists, so clients can't resolve it from the cell
        let boardChanged = false;
        this.board.forEach((row) => {
            row.forEach((cell) => {
                const index = cell.completedTeams.indexOf(teamId);
                if (index >= 0) {
                    cell.completedTeams.splice(index, 1);
                    boardChanged = true;
                }
            });
        });
        if (boardChanged) {
            this.getAllPlayers().forEach((player) => player.syncBoard());
        }
    }

    spectatorObfuscateBoard(): Cell[][] {
        let exploredGoals = 0n;
        this.teams.forEach((team) => {
            exploredGoals |= team.getRevealedMask();
        });
        return this.board.map((row, rowIndex) =>
            row.map((cell, colIndex) => {
                const mask = rowColToMask(
                    rowIndex,
                    colIndex,
                    this.board[0].length,
                );
                return (exploredGoals & mask) !== 0n
                    ? cell
                    : {
                          revealed: false,
                          completedTeams: cell.completedTeams,
                      };
            }),
        );
    }

    async generateBoard(options: BoardGenerationOptions) {
        this.lastGenerationMode = options;
        const { mode } = options;
        const seed = normalizeBoardSeed(options.seed ?? undefined);
        const [goals, categories] = await Promise.all([
            goalsForGameFull(this.gameSlug),
            getCategories(this.gameSlug),
        ]);
        let goalList: GeneratorGoal[];
        const categoryMaxes: { [k: string]: number } = {};
        categories.forEach((cat) => {
            categoryMaxes[cat.name] = cat.max <= 0 ? -1 : cat.max;
        });

        // generator config was passed in when the room was initialized, so the
        // game is enabled and configured for the new generator system
        // difficulty variants are mutually exclusive with th new generator
        // system currently, so if difficulty is selected go back to the old one
        if (this.generatorSettings && mode !== BoardGenerationMode.DIFFICULTY) {
            const generator = new BoardGenerator(
                goals,
                categories,
                this.generatorSettings,
                this.boardWidth,
                seed,
            );
            if (
                this.generatorSettings.boardLayout.mode === 'custom' &&
                (this.generatorSettings.boardLayout.layout.length !==
                    this.boardHeight ||
                    this.generatorSettings.boardLayout.layout.some(
                        (row) => row.length !== this.boardWidth,
                    ))
            ) {
                throw new GenerationFailedError(
                    'Custom layout dimensions no longer match this room',
                    generator,
                );
            }
            generator.reset(seed);
            generator.generateBoard();
            if (
                generator.board.length !== this.boardHeight ||
                generator.board.some((row) => row.length !== this.boardWidth)
            ) {
                throw new GenerationFailedError(
                    'Generated board dimensions do not match this room',
                    generator,
                );
            }
            this.board = generator.board.map((row) =>
                row.map((goal) => ({
                    goal: goal,
                    completedTeams: [],
                    revealed: true,
                })),
            );
            this.computeVictoryMasks();
        } else {
            const globalState: GlobalGenerationState = {
                useCategoryMaxes: categories.some((cat) => cat.max > 0),
                categoryMaxes,
            };
            try {
                switch (mode) {
                    case BoardGenerationMode.SRLv5:
                        goalList = generateSRLv5(goals, globalState, seed);
                        goalList.shift();
                        break;
                    case BoardGenerationMode.DIFFICULTY:
                        const [numGroups, variant] = await Promise.all([
                            getDifficultyGroupCount(this.gameSlug),
                            getDifficultyVariant(options.difficulty),
                        ]);
                        const goalAmounts = variant?.goalAmounts;
                        if (!numGroups || !goalAmounts) {
                            this.logError(
                                'Invalid game configuration for difficulty variants',
                            );
                            throw new Error();
                        }

                        const maxDifficulty = goals.reduce<number>(
                            (max, goal) => {
                                if (goal.difficulty && goal.difficulty > max) {
                                    return goal.difficulty;
                                }
                                return max;
                            },
                            0,
                        );
                        const groupSize = maxDifficulty / numGroups;
                        const emptyGroupedGoals = [];
                        for (let i = 0; i < numGroups; i++) {
                            emptyGroupedGoals.push([]);
                        }
                        const groupedGoals = goals.reduce<GeneratorGoal[][]>(
                            (curr, goal) => {
                                if (goal.difficulty && goal.difficulty > 0) {
                                    const grpIdx = Math.floor(
                                        (goal.difficulty - 1) / groupSize,
                                    );
                                    if (grpIdx < numGroups) {
                                        curr[grpIdx].push(goal);
                                    }
                                }
                                return curr;
                            },
                            emptyGroupedGoals,
                        );
                        goalList = [];
                        const rng = prand.xoroshiro128plus(seed);
                        groupedGoals.forEach((group, index) => {
                            shuffle(group, seed, rng);
                            const toAdd = group.splice(0, goalAmounts[index]);
                            goalList.push(...toAdd);
                        });

                        if (goalList.length !== 25) {
                            this.logError(
                                'Difficulty variant generation produced an invalid goal list',
                            );
                            throw new Error();
                        }
                        shuffle(goalList, seed, rng);
                        break;
                    case BoardGenerationMode.RANDOM:
                        if (await useTypedRandom(this.gameSlug)) {
                            goalList = generateRandomTyped(goals, seed);
                            goalList.shift();
                        } else {
                            goalList = generateFullRandom(goals, seed);
                        }
                        break;
                    default:
                        goalList = generateFullRandom(goals, seed);
                        break;
                }
            } catch (e) {
                this.logError(`Failed to generate board ${e}`);
                return;
            }
            this.board = listToBoard(goalList, 5);
        }

        this.seed = seed;
        // reset board aware state
        this.teams.forEach((team) => team.reset());
        this.completed = false;
        this.raceHandler.resetTimer();

        this.getAllPlayers().forEach((player) => {
            player.boardHidden = this.hideCard;
        });
        this.markActive();
        this.emit('board:regenerated', {
            board: this.board,
            options: { ...options, seed },
            seed,
        });
    }

    getPlayerData(): { teams: TeamData[]; spectators: PlayerData[] } {
        const teams: TeamData[] = [];
        this.teams.forEach((team) => teams.push(team.toClientData()));
        const spectators: PlayerData[] = [];
        this.spectators.forEach((spectator) =>
            spectators.push(spectator.toClientData()),
        );
        return { teams, spectators };
    }

    get roomData(): RoomData {
        return {
            game: this.game,
            slug: this.slug,
            name: this.name,
            gameSlug: this.gameSlug,
            newGenerator: this.newGenerator,
            seed: this.seed,
            racetimeConnection:
                'url' in this.raceHandler
                    ? {
                          gameActive: this.racetimeEligible,
                          url: (this.raceHandler as RacetimeHandler).url,
                          startDelay:
                              (this.raceHandler as RacetimeHandler).data
                                  ?.start_delay ?? undefined,
                          status: (this.raceHandler as RacetimeHandler).data
                              ?.status.verbose_value,
                      }
                    : undefined,
            mode: getModeString(this.bingoMode, this.lineCount),
            variant: this.variantName,
            teamsEnabled: this.teamsEnabled,
            chatEnabled: this.chatEnabled,
            startedAt: this.raceHandler?.getStartTime(),
            finishedAt: this.raceHandler?.getEndTime(),
            raceHandler: this.raceHandler?.key(),
        };
    }

    //#region Handlers
    handleJoin(action: JoinAction, auth: RoomTokenPayload) {
        let player = this.getPlayerById(auth.playerId);
        let newPlayer = false;
        if (!player && action.payload) {
            player = new Player(
                this,
                auth.playerId,
                action.payload.nickname,
                auth.isMonitor,
                undefined,
                auth.userId,
            );
            if (auth.isSpectating) {
                this.spectators.set(player.id, player);
            } else {
                this.createTeamForPlayer(player);
            }
            newPlayer = true;
        }

        return player ? { player, newPlayer } : undefined;
    }

    playerConnected(player: Player, newPlayer: boolean) {
        if (newPlayer) {
            const team = this.getTeamForPlayer(player.id)?.toSnapshot() ?? null;
            this.emit('players:join', { player: player.toSnapshot(), team });
            this.markActive();
        }
    }

    handleJoinTeam(
        action: JoinTeamAction,
        auth: RoomTokenPayload,
    ): ServerMessage {
        if (!this.teamsEnabled) {
            return { action: 'forbidden' };
        }
        const player = this.getPlayerById(auth.playerId);
        if (!player) {
            return { action: 'unauthorized' };
        }
        const oldTeam = this.getTeamForPlayer(player.id);
        const previousTeam = oldTeam?.toSnapshot() ?? null;
        const { teamId, teamName } = action.payload;
        let team: Team | undefined;
        if (teamId) {
            team = this.getTeam(teamId);
        } else if (teamId === null) {
            // Only create a new team if explicitly requested.
            team = this.createTeamForPlayer(player);
        }
        if (!team) {
            return { action: 'unauthorized' };
        }
        const oldName = team.name;
        if (teamName) {
            team.name = teamName;
        }
        // Check if there was an old team
        if (oldTeam) {
            if (oldTeam.id !== team.id) {
                this.removePlayerFromTeam(player, oldTeam);
            } else if (teamName) {
                this.markActive();
                this.emit('team:renamed', {
                    player: player.toSnapshot(),
                    team: team.toSnapshot(),
                    oldName,
                });
                return {
                    action: 'updatedTeam',
                    team: team.toClientData(),
                };
            }
        }
        this.spectators.delete(player.id);
        player.teamId = team.id;
        team.addPlayer(player);
        this.markActive();
        const nextTeam = team.toSnapshot();
        this.emit('player:teamChanged', {
            player: player.toSnapshot(),
            newTeam: nextTeam,
            oldTeam: previousTeam,
        });
        player.syncBoard();
        return {
            action: 'joinedTeam',
            team: team.toClientData(),
        };
    }

    /**
     * Handles a leave action
     * @param action The action object from the protocol
     * @param auth The room token payload representing the requestors
     * authorization to perform this action
     * @param token The token from the request
     * @returns Whether a connection was removed
     */
    handleLeave(
        action: LeaveAction,
        auth: RoomTokenPayload,
        token: string,
    ): boolean {
        // removeConnection reports whether it owned the connection, so find
        // stops as soon as the owning player has cleaned it up
        const player = this.getAllPlayers().find((p) =>
            p.removeConnection(auth.uuid),
        );
        if (!player) {
            return false;
        }
        const hasLeft = !player.hasConnections();
        if (hasLeft) {
            this.handleDisconnectedPlayer(player);
        }
        invalidateToken(token);
        return true;
    }

    private handleDisconnectedPlayer(player: Player) {
        this.markActive();
        const playerTeam = this.getTeamForPlayer(player.id);
        this.emit('players:leave', {
            player: player.toSnapshot(),
            team: playerTeam?.toSnapshot() ?? null,
        });
        const anyoneConnected =
            this.teams.values().some((team) => team.showInRoom()) ||
            this.spectators
                .values()
                .some((spectator) => spectator.showInRoom());
        if (!anyoneConnected) {
            this.close();
        }
    }

    handleChat(
        action: ChatAction,
        auth: RoomTokenPayload,
    ): ServerMessage | undefined {
        const player = this.getPlayerById(auth.playerId);
        if (!player) {
            return { action: 'unauthorized' };
        }
        const { message: chatMessage } = action.payload;
        if (!chatMessage) return;
        if (this.chatEnabled) this.markActive();
        this.emit('chat:playerMessage', {
            player: player.toSnapshot(),
            message: chatMessage,
        });
    }

    handleMark(
        action: MarkAction,
        auth: RoomTokenPayload,
    ): ServerMessage | undefined {
        const team = this.getTeamForPlayer(auth.playerId);
        const player = team?.players.get(auth.playerId);
        if (!team || !player) {
            return { action: 'unauthorized' };
        }
        const { row, col } = action.payload;
        if (row === undefined || col === undefined) return;
        if (team.hasMarked(row, col)) return;

        if (
            this.bingoMode === BingoMode.LOCKOUT &&
            this.board[row][col].completedTeams.length > 0
        )
            return;
        this.board[row][col].completedTeams.push(team.id);
        this.board[row][col].completedTeams.sort((a, b) => a.localeCompare(b));
        team.mark(row, col);
        const cell = this.board[row][col];
        this.emit('board:goalMarked', {
            cell,
            row,
            col,
            player: player.toSnapshot(),
            team: team.toSnapshot(),
            goalId: cell.goal.id,
            goalText: cell.goal.goal,
        });
        this.markActive();
    }

    handleUnmark(
        action: UnmarkAction,
        auth: RoomTokenPayload,
    ): ServerMessage | undefined {
        const team = this.getTeamForPlayer(auth.playerId);
        const player = team?.players.get(auth.playerId);
        if (!team || !player) {
            return { action: 'unauthorized' };
        }
        const { row, col } = action.payload;
        if (row === undefined || col === undefined) return;
        if (!team.hasMarked(row, col)) return;
        this.board[row][col].completedTeams = this.board[row][
            col
        ].completedTeams.filter((teamId) => teamId !== team.id);
        team.unmark(row, col);
        const cell = this.board[row][col];
        this.emit('board:goalUnmarked', {
            cell,
            row,
            col,
            player: player.toSnapshot(),
            team: team.toSnapshot(),
            goalId: cell.goal.id,
            goalText: cell.goal.goal,
        });
        this.markActive();
    }

    handleChangeColor(
        action: ChangeColorAction,
        auth: RoomTokenPayload,
    ): ServerMessage | undefined {
        const player = this.getPlayerById(auth.playerId);
        if (!player) {
            return { action: 'unauthorized' };
        }
        const { color } = action.payload;
        if (!color) {
            return;
        }
        const team = player.teamId ? this.teams.get(player.teamId) : undefined;
        if (!team) {
            return { action: 'unauthorized' };
        }
        const oldColor = team.color;
        team.color = color;
        this.emit('team:colorChanged', {
            team: team.toSnapshot(),
            player: player.toSnapshot(),
            newColor: team.color,
            oldColor,
        });
        this.markActive();
    }

    handleNewCard(action: NewCardAction) {
        if (action.options) {
            const options = action.options;
            if (!options.mode) {
                options.mode = this.lastGenerationMode.mode;
            }
            return this.generateBoard(options as BoardGenerationOptions);
        } else {
            // TODO: we should probably generate a new seed before generating
            // the board from the previous settings
            return this.generateBoard(this.lastGenerationMode);
        }
    }

    handleStartTimer() {
        this.raceHandler.startTimer();
    }

    handleChangeRaceHandler(action: ChangeRaceHandlerAction) {
        if (this.raceHandler) {
            this.raceHandler.disconnect();
        }
        switch (action.raceHandler) {
            case 'local':
                this.raceHandler = new LocalTimer(this);
                break;
            case 'racetime':
                this.raceHandler = new RacetimeHandler(this);
                break;
        }
        this.sendRoomData();
        this.emit('race:handlerChanged', { handler: this.raceHandler.key() });
    }

    handleResetTimer() {
        this.raceHandler.resetTimer();
    }

    handleSocketClose(ws: Connection) {
        // handleSocketClose reports whether it owned the socket, so find stops
        // as soon as the owning player has cleaned it up
        const player = this.getAllPlayers().find((p) =>
            p.handleSocketClose(ws),
        );
        if (!player) {
            return false;
        }
        if (!player.hasConnections()) {
            this.handleDisconnectedPlayer(player);
        }
        return true;
    }

    handleRacetimeRoomCreated(url: string) {
        const handler = this.raceHandler as RacetimeHandler;
        handler.connect(url);
        handler.connectWebsocket();
        this.emit('racetime:connected', { url });
    }

    handleRacetimeRoomDisconnected() {
        this.raceHandler.disconnect();
    }

    handleRevealCard(payload: RoomTokenPayload) {
        const player = this.getPlayerById(payload.playerId);
        if (!player) {
            return null;
        }
        this.revealCardForPlayer(player);
    }

    handleSetChatEnabled(action: SetChatEnabledAction) {
        this.chatEnabled = action.payload.enabled;
        this.sendRoomData();
    }

    handleSetTeamsEnabled(action: SetTeamsEnabledAction) {
        this.teamsEnabled = action.payload.enabled;
        this.emit('room:teamsEnabledChanged', {
            enabled: this.teamsEnabled,
        });
        this.sendRoomData();
    }
    //#endregion

    //#region Send Messages
    sendCellUpdate(row: number, col: number) {
        this.markActive();
        this.emit('board:cellUpdate', { cell: this.board[row][col], row, col });
    }

    sendSyncBoard() {
        this.sendServerMessage({
            action: 'syncBoard',
            board: {
                width: this.boardWidth,
                height: this.boardHeight,
                ...(this.hideCard
                    ? { hidden: true }
                    : { hidden: false, board: this.board }),
            },
        });
    }

    sendRaceData(data: RaceData) {
        this.logInfo('Dispatching race data update');
        this.sendServerMessage({
            action: 'syncRaceData',
            players: this.getPlayerData(),
            racetimeConnection: {
                gameActive: this.racetimeEligible,
                url: (this.raceHandler as RacetimeHandler).url,
                startDelay: data.start_delay ?? undefined,
                status: data.status.verbose_value,
            },
        });
        this.sendRoomData();
    }

    sendRoomData() {
        this.sendServerMessage({
            action: 'updateRoomData',
            roomData: this.roomData,
        });
    }

    private sendServerMessage(message: ServerMessage) {
        this.getAllPlayers().forEach((player) => {
            player.sendMessage({ ...message, players: this.getPlayerData() });
        });
        this.markActive();
    }

    private markActive() {
        this.lastMessage = Date.now();
        this.inactivityWarningTimeout?.refresh();
        clearTimeout(this.closeTimeout);
        this.closeTimeout = undefined;
    }

    /** Marks a team, and every player on it, as finished or unfinished */
    private setTeamComplete(team: Team, complete: boolean) {
        team.goalComplete = complete;
        team.players.forEach((player) => {
            if (complete) {
                this.raceHandler?.playerFinished(player);
            } else {
                this.raceHandler?.playerUnfinshed(player);
            }
        });
    }

    private checkWinConditions() {
        this.teams.forEach((team) => {
            if (this.bingoMode === BingoMode.LOCKOUT) {
                const goalsNeeded = Math.ceil(
                    (this.boardHeight * this.boardWidth) / 2,
                );
                if (!team.goalComplete && team.goalCount >= goalsNeeded) {
                    this.setTeamComplete(team, true);
                    this.emit('team:finished', { team: team.toSnapshot() });
                }
                if (team.goalComplete && team.goalCount < goalsNeeded) {
                    this.setTeamComplete(team, false);
                    this.emit('team:unfinished', { team: team.toSnapshot() });
                }
            } else {
                if (this.bingoMode === BingoMode.LINES) {
                    const linesComplete = this.victoryMasks.reduce(
                        (count, mask) =>
                            count + (team.hasCompletedGoals(mask) ? 1 : 0),
                        0,
                    );
                    if (linesComplete > team.linesComplete) {
                        this.emit('team:goalProgressChanged', {
                            team: team.toSnapshot(),
                            oldProgress: team.linesComplete,
                            newProgress: linesComplete,
                        });
                    }
                    if (linesComplete >= this.lineCount && !team.goalComplete) {
                        this.setTeamComplete(team, true);
                        this.emit('team:finished', { team: team.toSnapshot() });
                    } else if (
                        linesComplete < this.lineCount &&
                        team.goalComplete
                    ) {
                        this.setTeamComplete(team, false);
                        this.emit('team:unfinished', {
                            team: team.toSnapshot(),
                        });
                    }
                    team.linesComplete = linesComplete;
                } else {
                    const complete = this.victoryMasks.every((mask) =>
                        team.hasCompletedGoals(mask),
                    );
                    if (complete && !team.goalComplete) {
                        this.setTeamComplete(team, true);
                        this.emit('team:finished', { team: team.toSnapshot() });
                    } else if (!complete && team.goalComplete) {
                        this.setTeamComplete(team, false);
                        this.emit('team:unfinished', {
                            team: team.toSnapshot(),
                        });
                    }
                }
            }
        });
        this.completed =
            this.teams.size > 0 &&
            this.teams.values().every((team) => team.goalComplete);
        const previousEnd = this.raceHandler.getEndTime();
        if (this.completed && !previousEnd) {
            this.raceHandler.allPlayersFinished();
        } else if (!this.completed && previousEnd) {
            this.raceHandler.allPlayersNotFinished();
            this.sendRoomData();
        }
    }

    /**
     * Determines if authentication is required in order to access the room.
     * Staff and category moderators are always allowed to access rooms, though
     * they will need to provide the password in order to elevate from spectator
     * permissions.
     *
     * Players who have previously successfully authenticated within their
     * session context are also eligible for auto authentication, pulling
     * permissions from their previous connection.
     *
     * @param user The id of the currently logged in user
     * @returns False if authentication is required in order to grant the
     * provided user minimal room permissions, or a Permissions object
     * containing he appropriate permissions based on the user
     */
    async canAutoAuthenticate(
        user: string,
        isSession: boolean,
    ): Promise<false | Permissions> {
        if (!user) {
            return false;
        }

        const player = this.getPlayerById(
            `${isSession ? 'session' : 'user'}:${user}`,
        );
        if (player) {
            return {
                isMonitor: player.monitor,
                isSpectating: this.spectators.has(player.id),
            };
        }

        if (await isModerator(this.gameSlug, user)) {
            this.logInfo(
                `${user} is being automatically authenticated as a room monitor due to being a game moderator or owner.`,
            );
            return { isMonitor: true, isSpectating: true };
        }

        if (await isStaff(user)) {
            this.logInfo(
                `${user} is being automatically authenticated as a room monitor due to being a member of PlayBingo staff.`,
            );
            return { isMonitor: true, isSpectating: true };
        }

        return false;
    }

    //#region Racetime Integration
    async connectRacetimeWebSocket() {
        (this.raceHandler as RacetimeHandler).connectWebsocket();
    }

    joinRaceRoom(racetimeId: string, authToken: RoomTokenPayload) {
        const player = this.getPlayerById(authToken.playerId);
        if (!player) {
            this.logWarn('Unable to find a player for a verified room token');
            return false;
        }
        this.logInfo(`Connecting ${player.nickname} to racetime`);
        return player.joinRace();
    }

    leaveRaceRoom(authToken: RoomTokenPayload) {
        const player = this.getPlayerById(authToken.playerId);
        if (!player) {
            this.logWarn('Unable to find a player for a verified room token');
            return false;
        }
        this.logInfo(`Leaving ${player.nickname} from racetime`);
        return player.leaveRace();
    }

    async refreshRacetimeHandler() {
        this.raceHandler.refresh();
    }

    readyPlayer(roomAuth: RoomTokenPayload) {
        const player = this.getPlayerById(roomAuth.playerId);
        if (!player) {
            this.logWarn('Unable to find a player for a verified room token');
            return false;
        }
        this.logInfo(`Readying ${player.nickname} to race`);
        return player.ready();
    }

    unreadyPlayer(roomAuth: RoomTokenPayload) {
        const player = this.getPlayerById(roomAuth.playerId);
        if (!player) {
            this.logWarn(
                'Unable to find an identity for a verified room token',
            );
            return false;
        }
        this.logInfo(`Readying ${player.nickname} to race`);
        return player.unready();
    }
    //#endregion

    //#region Logging
    logDebug(message: string, metadata?: { [k: string]: string }) {
        logDebug(message, { room: this.slug, ...metadata });
    }

    logInfo(message: string, metadata?: { [k: string]: string }) {
        logInfo(message, { room: this.slug, ...metadata });
    }

    logWarn(message: string, metadata?: { [k: string]: string }) {
        logWarn(message, { room: this.slug, ...metadata });
    }

    logError(message: string, metadata?: { [k: string]: string }) {
        logError(message, { room: this.slug, ...metadata });
    }
    //#endregion

    //#region Utilities
    warnClose() {
        this.logInfo('Sending inactivity warning.');
        this.emit('room:inactivityWarning');
        this.closeTimeout = setTimeout(this.close.bind(this), 5 * 60 * 1000);
    }

    /**
     * Determines if this room can be closed, which removes it from working memory because the room is no longer being
     * used.
     * @returns true if the room can be closed.
     */
    canClose() {
        if (Date.now() - this.lastMessage > roomCleanupInactive) {
            return this.getAllPlayers().length <= 0;
        }
        return false;
    }

    /**
     * Runs room level cleanup tasks and closes all open connections to the room
     */
    private closing = false;

    close() {
        if (this.closing) return;
        this.closing = true;
        this.logInfo('Closing room.');
        this.emit('room:closing');
        this.getAllPlayers().forEach((player) => {
            player.connections.forEach((connection) => {
                this.handleSocketClose(connection);
                connection.close(1001, 'Room is closing.');
            });
        });
        allRooms.delete(this.slug);
        this.emit('room:closed');
    }

    revealCardForPlayer(player: Player) {
        this.markActive();
        player.boardHidden = false;
        this.emit('board:revealed', { player: player.toSnapshot() });
    }

    revealCardForAllPlayers() {
        this.getAllPlayers().forEach((player) => {
            this.revealCardForPlayer(player);
        });
    }

    computeVictoryMasks() {
        const width = this.boardWidth;
        const height = this.boardHeight;
        if (this.bingoMode === BingoMode.LINES) {
            this.victoryMasks = computeLineMasks(height, width);
        } else if (this.bingoMode === BingoMode.BLACKOUT) {
            let mask = 0n;
            for (let i = 0; i < width * height; i++) {
                mask |= 1n << BigInt(i);
            }
            this.victoryMasks = [mask];
        } else {
            this.victoryMasks = [];
        }
    }
    //#endregion
}
