import { DateTime, Duration } from 'luxon';
import { GeneratorSettings, makeGeneratorSchema } from '@playbingo/shared';
import { ChatMessage, RoomData } from '@playbingo/types';
import {
    DifficultyVariant,
    RaceHandler,
    RoomEvent,
    Variant,
} from '@prisma/client';
import { randomInt } from 'crypto';
import { Router } from 'express';
import { logError, logInfo, logWarn } from '../../Logger';
import { createRoomToken, verifyRoomToken } from '../../auth/RoomAuth';
import {
    subscribe,
    unsubscribe,
    waitForRoomWrites,
} from '../../core/DatabaseEventListeners';
import Player, { type PlayerSnapshot } from '../../core/Player';
import Room, {
    BoardGenerationMode,
    BoardGenerationOptions,
} from '../../core/Room';
import { allRooms } from '../../core/RoomServer';
import Team, { type TeamSnapshot } from '../../core/Team';
import { isBoardSize } from '../../core/generation/BoardSizes';
import { GenerationFailedError } from '../../core/generation/GenerationFailedError';
import LocalTimer from '../../core/integration/races/LocalTimer';
import RacetimeHandler from '../../core/integration/races/RacetimeHandler';
import {
    createRoom,
    getFullRoomList,
    getRoomFromSlug,
} from '../../database/Rooms';
import {
    gameForSlug,
    getDifficultyVariant,
    getTags,
} from '../../database/games/Games';
import { getCategories } from '../../database/games/GoalCategories';
import { getGoalList, goalsForGameFull } from '../../database/games/Goals';
import { getVariant } from '../../database/games/Variants';
import { chunk } from '../../util/Array';
import { roomBoardSizes } from '../../util/RoomBoardSizes';
import { normalizeBoardSeed } from '../../util/RoomUtils';
import { randomWord, slugAdjectives, slugNouns } from '../../util/Words';
import { handleAction } from './actions/Actions';

const rooms = Router();

rooms.get('/', async (req, res) => {
    const { inactive } = req.query;

    const roomList: {
        name: string;
        game: string;
        slug: string;
        gameSlug: string;
    }[] = [];
    if (!inactive) {
        allRooms.forEach((room, key) => {
            roomList.push({
                name: room.name,
                game: room.game,
                slug: key,
                gameSlug: room.gameSlug,
            });
        });
        res.send(roomList);
    } else {
        res.json(
            (await getFullRoomList()).map((room) => ({
                name: room.name,
                game: room.game?.name ?? 'Deleted Game',
                gameSlug: room.game?.slug,
                slug: room.slug,
            })),
        );
    }
});

rooms.post('/', async (req, res) => {
    const {
        name,
        game,
        nickname,
        password,
        variant,
        mode,
        lineCount,
        hideCard,
        spectator,
        exploration,
        explorationStart,
        explorationStartCount,
        teamsEnabled,
    } = req.body;
    const boardSize = req.body.boardSize ?? 5;
    let boardWidth = boardSize;
    let boardHeight = boardSize;
    if (!isBoardSize(boardSize)) {
        res.status(400).send('Board size must be an integer from 2 to 15.');
        return;
    }
    const seed = normalizeBoardSeed(req.body.seed ?? undefined);

    if (!name || !game || !nickname /*|| !variant || !mode*/) {
        res.status(400).send('Missing required element(s).');
        return;
    }

    const gameData = await gameForSlug(game);
    if (!gameData) {
        res.sendStatus(404);
        return;
    }

    try {
        const available = await roomBoardSizes(game, variant || undefined);
        if (available.customLayout) {
            const { width, height } = available.customLayout;
            if (
                req.body.boardSize !== undefined &&
                (boardSize !== width || boardSize !== height)
            ) {
                res.status(400).send(
                    'The custom layout determines the board dimensions.',
                );
                return;
            }
            boardWidth = width;
            boardHeight = height;
        } else if (!available.sizes.includes(boardSize)) {
            res.status(400).send(
                'Board size is unavailable for this game and variant.',
            );
            return;
        }
    } catch (e) {
        res.status(400).send(
            e instanceof Error ? e.message : 'Unable to determine board sizes.',
        );
        return;
    }

    const adj = randomWord(slugAdjectives);
    const noun = randomWord(
        gameData.slugWords.length > 0 ? gameData.slugWords : slugNouns,
    );
    const num = randomInt(1000, 10000);
    const slug = `${adj}-${noun}-${num}`;

    let generatorSettings: GeneratorSettings | undefined = undefined;
    let isDifficultyVariant = false;
    let variantName = '';
    const tags = await getTags(game);
    const goals = await goalsForGameFull(game);
    if (gameData.newGeneratorBeta) {
        const { schema } = makeGeneratorSchema(
            ((await getCategories(gameData.slug)) ?? []).map((cat) => ({
                id: cat.id,
                name: cat.name,
                max: cat.max,
                goalCount: cat._count.goals,
            })),
            goals,
            tags,
        );
        let result = undefined;
        if (variant) {
            let variantData;

            variantData = await getDifficultyVariant(variant);
            if (variantData) {
                if (variantData.gameId !== gameData.id) {
                    res.status(400).send('Invalid variant selected.');
                    return;
                }
                generatorSettings = undefined;
                isDifficultyVariant = true;
                variantName = variantData.name;
            } else {
                variantData = await getVariant(variant);
                if (!variantData || variantData.gameId !== gameData.id) {
                    res.status(400).send('Invalid variant selected.');
                    return;
                }
                result = schema.safeParse(variantData.generatorSettings);
                variantName = variantData.name;
            }
        } else {
            result = schema.safeParse(gameData.generatorSettings);
            variantName = 'Normal';
        }
        if (result) {
            if (!result.success) {
                logError(
                    `Invalid generator config in database for ${gameData.name} (${gameData.slug} ${variant ? variant : ''})`,
                );
                res.status(500).send('Invalid generator configuration.');
                return;
            }
            generatorSettings = result.data;
        }
    } else if (variant) {
        // difficulty variant on a game not enabled for new generator
        const difficultyVariant = await getDifficultyVariant(variant);
        if (!difficultyVariant || difficultyVariant.gameId !== gameData.id) {
            res.status(400).send('Invalid variant selected.');
            return;
        }
        generatorSettings = undefined;
        isDifficultyVariant = true;
    }

    const dbRoom = await createRoom(
        slug,
        name,
        gameData.id,
        false,
        password,
        hideCard,
        mode,
        lineCount,
        isDifficultyVariant ? undefined : variant,
        exploration
            ? explorationStart === 'RANDOM'
                ? `${explorationStartCount}`
                : explorationStart
            : undefined,
        seed,
        boardWidth,
        boardHeight,
        !!teamsEnabled,
    );
    const room = new Room(
        name,
        gameData.name,
        game,
        slug,
        password,
        dbRoom.id,
        hideCard,
        mode,
        lineCount,
        gameData.racetimeBeta &&
            !!gameData.racetimeCategory &&
            !!gameData.racetimeGoal,
        variantName,
        seed,
        exploration
            ? explorationStart === 'RANDOM'
                ? explorationStartCount
                : explorationStart
            : undefined,
        '',
        generatorSettings,
        dbRoom.boardWidth,
        dbRoom.boardHeight,
        !!teamsEnabled,
    );

    // Subscribe the room to database event listeners
    subscribe(room);

    const options: BoardGenerationOptions = {
        mode: BoardGenerationMode.RANDOM,
    } as BoardGenerationOptions; // necessary cast to avoid auto-narrowing
    let useDefault = true;
    if (isDifficultyVariant) {
        if (isDifficultyVariant) {
            options.mode = BoardGenerationMode.DIFFICULTY;
        }
        //needed to force narrowing
        if (options.mode === BoardGenerationMode.DIFFICULTY) {
            if (variant) {
                options.difficulty = variant;
                useDefault = false;
            } else {
                logWarn(
                    `Unable to generate using difficulty variants for ${slug}, falling back to default mode.`,
                );
            }
        }
    }
    if (useDefault) {
        if (gameData.enableSRLv5) {
            options.mode = BoardGenerationMode.SRLv5;
        } else {
            options.mode = BoardGenerationMode.RANDOM;
        }
    }

    options.seed = seed;
    try {
        await room.generateBoard(options);
    } catch (e) {
        unsubscribe(room.id);
        if (e instanceof GenerationFailedError) {
            res.status(422).send(e.message);
            return;
        }
        res.status(500).send(`An unknown generation error occurred - ${e}`);
        return;
    }
    allRooms.set(slug, room);

    const token = createRoomToken(
        room,
        {
            isSpectating: spectator,
            isMonitor: true,
        },
        req.session.user ?? req.session.id,
        req.session.user,
    );

    res.status(200).json({ slug, authToken: token });
});

async function getOrLoadRoom(slug: string): Promise<Room | null> {
    const room = allRooms.get(slug);
    if (room) return room;

    await waitForRoomWrites(slug);
    const loaded = allRooms.get(slug);
    if (loaded) return loaded;

    const dbRoom = await getRoomFromSlug(slug);
    if (!dbRoom) return null;

    let variant: Variant | DifficultyVariant | null = null;
    let variantName = '';
    if (dbRoom.variantId) {
        variant = await getVariant(dbRoom.variantId);
        if (!variant) {
            variant = await getDifficultyVariant(dbRoom.variantId);
        }
        if (variant) {
            variantName = variant.name;
        } else {
            variantName = 'Unknown Variant';
        }
    } else {
        variantName = 'Normal';
    }

    let generatorSettings: GeneratorSettings | undefined = undefined;
    if (dbRoom.game?.newGeneratorBeta) {
        if (
            variant &&
            'generatorSettings' in variant &&
            variant.generatorSettings
        ) {
            generatorSettings = variant.generatorSettings;
        } else {
            generatorSettings = dbRoom.game.generatorSettings;
        }
    }

    const newRoom = new Room(
        dbRoom.name,
        dbRoom.game?.name ?? 'Deleted Game',
        dbRoom.game?.slug ?? '',
        dbRoom.slug,
        dbRoom.password ?? '',
        dbRoom.id,
        dbRoom.hideCard,
        dbRoom.bingoMode,
        dbRoom.lineCount,
        (dbRoom.game?.racetimeBeta &&
            !!dbRoom.game.racetimeCategory &&
            !!dbRoom.game.racetimeGoal) ||
            !!dbRoom.racetimeRoom,
        variantName,
        dbRoom.seed ?? 0,
        dbRoom.explorationStart ?? undefined,
        dbRoom.racetimeRoom ?? '',
        generatorSettings,
        dbRoom.boardWidth,
        dbRoom.boardHeight,
        dbRoom.teamsEnabled,
    );

    newRoom.board = chunk(
        (await getGoalList(dbRoom.board)).map((goal) => ({
            goal,
            completedTeams: [],
            revealed: true,
        })),
        newRoom.boardWidth,
    );
    newRoom.computeVictoryMasks();

    const occupiedTeams = new Set(
        dbRoom.players.map((player) => player.teamId),
    );
    dbRoom.teams.forEach((dbTeam) => {
        if (!occupiedTeams.has(dbTeam.id)) return;
        const team = new Team(newRoom, dbTeam.id, dbTeam.name, dbTeam.color);
        newRoom.teams.set(team.id, team);
    });

    dbRoom.players.forEach((dbPlayer) => {
        const player = new Player(
            newRoom,
            dbPlayer.key,
            dbPlayer.nickname,
            dbPlayer.monitor,
            dbPlayer.teamId ?? undefined,
            dbPlayer.userId ?? undefined,
        );
        player.finishedAt = dbPlayer.finishedAt?.toISOString();

        // Player is a spectator, no need to add them to a team
        if (!dbPlayer.teamId) {
            newRoom.spectators.set(player.id, player);
            return;
        }

        const team = newRoom.teams.get(dbPlayer.teamId);
        if (!team) {
            // This really shouldn't happen, this is mostly here for type safety
            throw new Error(
                `Team for player ${dbPlayer.nickname} not found, please report this to a developer.`,
            );
        }
        team.addPlayer(player);
    });

    switch (dbRoom.raceHandler) {
        case RaceHandler.RACETIME:
            newRoom.raceHandler = new RacetimeHandler(newRoom);
            if (dbRoom.racetimeRoom) {
                newRoom.raceHandler.connect(dbRoom.racetimeRoom);
            }
            break;
        case RaceHandler.LOCAL:
            newRoom.raceHandler = new LocalTimer(newRoom);
            break;
    }
    if (newRoom.raceHandler instanceof LocalTimer) {
        newRoom.raceHandler.startedAt = dbRoom.startedAt?.toISOString();
        newRoom.raceHandler.finishedAt = dbRoom.finishedAt?.toISOString();
    }

    restoreRoomHistory(newRoom, dbRoom.history);

    allRooms.set(slug, newRoom);

    // Subscribe the room to database event listeners
    subscribe(newRoom);
    if (dbRoom.raceHandler === RaceHandler.RACETIME && dbRoom.racetimeRoom) {
        await newRoom.connectRacetimeWebSocket();
    }

    return newRoom;
}

type LegacyRoomEventPayload = {
    nickname?: string;
    newColor?: string;
    oldColor?: string;
    row?: number;
    col?: number;
    message?: string;
    player?: string | Pick<PlayerSnapshot, 'id' | 'nickname' | 'displayName'>;
    team?: string | Pick<TeamSnapshot, 'id' | 'color'> | null;
};

export function restoreRoomHistory(
    room: Room,
    history: Pick<RoomEvent, 'event' | 'payload' | 'timestamp'>[],
) {
    const activeBoardStart = history.findLastIndex(
        ({ event }) => event === 'board:regenerated',
    );
    history.forEach(({ event, payload, timestamp }, index) => {
        const sendAnnouncement = (segments: ChatMessage) => {
            const startedAt = room.raceHandler.getStartTime();
            const elapsed = startedAt
                ? DateTime.fromJSDate(timestamp)
                      .diff(DateTime.fromISO(startedAt))
                      .toMillis()
                : 0;
            const prefix = Duration.fromMillis(Math.max(0, elapsed)).toFormat(
                'h:mm:ss',
            );
            room.chatHistory.push([`[${prefix}] `, ...segments]);
        };

        const data = payload as LegacyRoomEventPayload & {
            playerId?: string;
            displayName?: string;
            goalId?: string;
            goalText?: string;
            teamId?: string;
            oldValue?: string;
            newValue?: string;
        };
        const recordedTeam = data.team;
        const recordedPlayer =
            typeof data.player === 'object' ? data.player : undefined;
        const playerId =
            data.playerId ??
            recordedPlayer?.id ??
            (typeof data.player === 'string' ? data.player : undefined);
        const player = playerId ? room.getPlayerById(playerId) : undefined;
        const nickname = recordedPlayer?.nickname ?? data.nickname;
        const recordedTeamId =
            typeof recordedTeam === 'object' ? recordedTeam?.id : recordedTeam;
        const teamId =
            data.teamId ??
            (recordedTeam === undefined ? player?.teamId : recordedTeamId);
        const team = teamId ? room.getTeam(teamId) : undefined;
        const color =
            typeof recordedTeam === 'object' && recordedTeam
                ? recordedTeam.color
                : team?.color;
        const actor =
            recordedPlayer?.displayName ??
            data.displayName ??
            player?.getDisplayName() ??
            nickname ??
            '';

        switch (event) {
            case 'players:join':
            case 'players:leave':
                sendAnnouncement([
                    {
                        contents: nickname ?? actor,
                        color: color ?? 'white',
                    },
                    event === 'players:join' ? ' has joined.' : ' has left.',
                ]);
                break;
            case 'board:goalMarked':
            case 'board:goalUnmarked': {
                if (index < activeBoardStart) break;
                const { row, col } = data;
                if (row === undefined || col === undefined) break;
                const cell = room.board[row]?.[col];
                const marked = event === 'board:goalMarked';
                const matchingCell =
                    cell &&
                    (data.goalId === undefined || data.goalId === cell.goal.id);
                if (
                    matchingCell &&
                    team &&
                    marked !== team.hasMarked(row, col)
                ) {
                    if (marked) {
                        cell.completedTeams.push(team.id);
                        cell.completedTeams.sort((a, b) => a.localeCompare(b));
                        team.mark(row, col);
                    } else {
                        cell.completedTeams = cell.completedTeams.filter(
                            (completedTeamId) => completedTeamId !== team.id,
                        );
                        team.unmark(row, col);
                    }
                } else if (data.goalText === undefined) {
                    // Legacy marks have no description independent of the active board and team.
                    break;
                }
                const goalText = data.goalText ?? cell?.goal.goal;
                if (goalText !== undefined) {
                    sendAnnouncement([
                        { contents: actor, color: color ?? 'white' },
                        ` ${marked ? 'marked' : 'unmarked'} ${goalText} (${row},${col})`,
                    ]);
                }
                break;
            }
            case 'chat:playerMessage':
                sendAnnouncement([`${nickname ?? actor}: ${data.message}`]);
                break;
            case 'team:colorChanged': {
                const newColor = data.newValue ?? data.newColor;
                const oldColor = data.oldValue ?? data.oldColor;
                if (newColor === undefined || oldColor === undefined) break;
                if (team) team.color = newColor;
                sendAnnouncement([
                    { contents: actor, color: oldColor },
                    ' has changed their color to ',
                    { contents: newColor, color: newColor },
                ]);
                break;
            }
        }
    });
}

rooms.get('/:slug', async (req, res) => {
    const { slug } = req.params;
    const room = await getOrLoadRoom(slug);

    if (!room) {
        res.sendStatus(404);
        return;
    }

    const roomData: RoomData = room.roomData;

    const userKey = req.session.user ?? req.session.id;
    const perms = await room.canAutoAuthenticate(userKey, !req.session.user);
    if (perms) {
        roomData.token = createRoomToken(
            room,
            perms,
            req.session.user ?? req.session.id,
            req.session.user,
        );
    }

    res.status(200).json(roomData);
});

rooms.post('/:slug/authorize', async (req, res) => {
    const { slug } = req.params;
    const { password, spectator } = req.body;
    const room = await getOrLoadRoom(slug);
    if (!room) {
        res.sendStatus(404);
        return;
    }
    if (password !== room.password) {
        res.sendStatus(403);
        return;
    }

    const token = createRoomToken(
        room,
        {
            isSpectating: spectator,
        },
        req.session.user ?? req.session.id,
        req.session.user,
    );
    res.status(200).send({ authToken: token });
});

rooms.post('/:slug/actions', async (req, res) => {
    const { slug } = req.params;
    const { authToken, action } = req.body;

    if (!req.session.user) {
        logWarn(`Unauthorized action request ${action}`);
        res.sendStatus(401);
        return;
    }

    if (!authToken) {
        logInfo(`Malformed action body request - missing authToken`);
        res.status(400).send('Missing required body parameter');
        return;
    }

    const room = await getOrLoadRoom(slug);
    if (!room) {
        logInfo(`Unable to find room to take action on`);
        res.sendStatus(404);
        return;
    }

    const authPayload = verifyRoomToken(authToken, slug);
    if (!authPayload) {
        room.logWarn(`Unauthorized action request`);
        res.sendStatus(403);
        return;
    }

    const result = await handleAction(
        room,
        action,
        req.session.user,
        authPayload,
    );

    res.status(result.code);
    if ('message' in result) {
        res.send(result.message);
    } else {
        res.json(result.value);
    }
});

export default rooms;
