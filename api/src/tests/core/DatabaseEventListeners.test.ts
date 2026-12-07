import { BingoMode } from '@prisma/client';
import { mock } from 'jest-mock-extended';
import { RoomTokenPayload } from '../../auth/RoomAuth';
import {
    shutdownRoomDatabaseListeners,
    subscribe,
    unsubscribe,
    waitForRoomWrites,
} from '../../core/DatabaseEventListeners';
import Player from '../../core/Player';
import Room, {
    BoardGenerationMode,
    type BoardGenerationOptions,
} from '../../core/Room';
import {
    clearTeamPlayerFinishes,
    createUpdatePlayer,
    createUpdateTeam,
    persistRoomOperations,
    createRoomEvent,
    setRoomBoard,
    updateRoom,
} from '../../database/Rooms';
import {
    getDifficultyGroupCount,
    getDifficultyVariant,
    useTypedRandom,
} from '../../database/games/Games';
import { getCategories } from '../../database/games/GoalCategories';
import { goalsForGameFull } from '../../database/games/Goals';
import { mockPlayerUpsert } from '../setup';

jest.mock('../../database/Rooms');
jest.mock('../../database/games/Games');
jest.mock('../../database/games/GoalCategories');
jest.mock('../../database/games/Goals');

describe('DatabaseEventListeners', () => {
    let room: Room;
    const persist = jest.mocked(persistRoomOperations);
    const history = jest.mocked(createRoomEvent);

    beforeEach(() => {
        room = new Room(
            'Room',
            'Game',
            'game',
            'room',
            '',
            'room-id',
            false,
            BingoMode.LINES,
            1,
            false,
            'Normal',
            1,
        );
        subscribe(room);
    });

    afterEach(async () => {
        await shutdownRoomDatabaseListeners();
        clearTimeout(room.inactivityWarningTimeout);
        jest.clearAllMocks();
    });

    it('persists the emitted board layout using goal IDs', async () => {
        const goals = Array.from({ length: 25 }, (_, index) => ({
            id: `goal-${index}`,
            goal: `Goal ${index}`,
        })) as Awaited<ReturnType<typeof goalsForGameFull>>;
        jest.mocked(goalsForGameFull).mockResolvedValueOnce(goals);
        jest.mocked(getCategories).mockResolvedValueOnce([]);
        jest.mocked(useTypedRandom).mockResolvedValueOnce(false);

        const onRegenerated = jest.fn();
        room.on('board:regenerated', onRegenerated);
        await room.generateBoard({ mode: BoardGenerationMode.RANDOM, seed: 1 });
        await waitForRoomWrites(room.slug);

        expect(goalsForGameFull).toHaveBeenCalledWith(room.gameSlug);
        const goalIds = room.board.flat().map((cell) => cell.goal.id);
        expect(goalIds).toHaveLength(25);
        expect(goalIds).toEqual(
            expect.arrayContaining(goals.map(({ id }) => id)),
        );
        expect(history).toHaveBeenCalledWith(
            room.id,
            {
                event: 'board:regenerated',
                payload: {
                    board: room.board,
                    options: { mode: BoardGenerationMode.RANDOM, seed: 1 },
                    seed: 1,
                },
            },
            expect.any(Date),
        );
        expect(persist).toHaveBeenCalledTimes(1);
        const [operations] = persist.mock.calls[0];
        expect(operations).toHaveLength(3);
        expect(operations[0]).toBe(
            jest.mocked(setRoomBoard).mock.results[0].value,
        );
        expect(operations[1]).toBe(
            jest.mocked(clearTeamPlayerFinishes).mock.results[0].value,
        );
        expect(operations[2]).toBe(history.mock.results[0].value);
        expect(setRoomBoard).toHaveBeenCalledWith(room.id, goalIds, 5, 5, 1);
        expect(clearTeamPlayerFinishes).toHaveBeenCalledWith(room.id);
        expect(onRegenerated).toHaveBeenCalledWith(
            {
                board: room.board,
                options: { mode: BoardGenerationMode.RANDOM, seed: 1 },
                seed: 1,
            },
            expect.any(Date),
        );
    });

    it.each(['random', 'SRLv5', 'difficulty', 'configurable'])(
        'reproduces a %s board from an oversized seed and its stored equivalent',
        async (generator) => {
            const goals: Awaited<ReturnType<typeof goalsForGameFull>> =
                Array.from({ length: 50 }, (_, index) => ({
                    id: `goal-${index}`,
                    goal: `Goal ${index}`,
                    description: null,
                    gameId: 'game',
                    createdAt: new Date(0),
                    updatedAt: new Date(0),
                    difficulty: (index % 25) + 1,
                    meta: null,
                    count: null,
                    categories: [],
                    oldCategories: [],
                    tags: [],
                    image: null,
                    goalImageId: null,
                    secondaryImage: null,
                    secondaryGoalImageId: null,
                    imageTag: null,
                    goalImageTagId: null,
                }));
            const options: BoardGenerationOptions =
                generator === 'difficulty'
                    ? {
                          mode: BoardGenerationMode.DIFFICULTY,
                          difficulty: 'variant',
                      }
                    : {
                          mode:
                              generator === 'SRLv5'
                                  ? BoardGenerationMode.SRLv5
                                  : BoardGenerationMode.RANDOM,
                      };
            if (generator === 'difficulty') {
                jest.mocked(getDifficultyGroupCount).mockResolvedValue(1);
                jest.mocked(getDifficultyVariant).mockResolvedValue(
                    mock<
                        NonNullable<
                            Awaited<ReturnType<typeof getDifficultyVariant>>
                        >
                    >({
                        goalAmounts: [25],
                    }),
                );
            }
            if (generator === 'configurable') {
                room.generatorSettings = {
                    goalFilters: [],
                    goalTransformation: [],
                    boardLayout: { mode: 'random' },
                    restrictions: [],
                    adjustments: [],
                };
            }

            const storedSeed = -1_294_967_296;
            for (const seed of [3_000_000_000, storedSeed, 3_000_000_000]) {
                jest.mocked(goalsForGameFull).mockResolvedValueOnce([...goals]);
                jest.mocked(getCategories).mockResolvedValueOnce([]);
                await room.generateBoard({ ...options, seed });
                expect(room.seed).toBe(storedSeed);
            }
            await waitForRoomWrites(room.slug);

            const goalIds = room.board.flat().map(({ goal }) => goal.id);
            expect(goalIds).toHaveLength(25);
            expect(jest.mocked(setRoomBoard).mock.calls).toEqual(
                Array.from({ length: 3 }, () => [
                    room.id,
                    goalIds,
                    5,
                    5,
                    storedSeed,
                ]),
            );
        },
    );

    it('captures the marked cell before a later unmark changes it', async () => {
        const player = new Player(room, 'alice', 'Alice', false);
        const team = room.createTeamForPlayer(player);
        room.board = [
            [
                {
                    goal: {
                        id: 'goal',
                        goal: 'Original goal',
                        description: null,
                    },
                    completedTeams: [],
                    revealed: true,
                },
            ],
        ];
        const auth = mock<RoomTokenPayload>({ playerId: player.id });
        room.handleMark({ action: 'mark', payload: { row: 0, col: 0 } }, auth);
        room.handleUnmark(
            { action: 'unmark', payload: { row: 0, col: 0 } },
            auth,
        );
        room.board[0][0].goal.goal = 'Edited goal';
        await waitForRoomWrites(room.slug);

        expect(
            history.mock.calls.map(([, { event, payload }]) => ({
                event,
                payload,
            })),
        ).toEqual([
            {
                event: 'board:goalMarked',
                payload: expect.objectContaining({
                    cell: expect.objectContaining({
                        completedTeams: [team.id],
                    }),
                    goalText: 'Original goal',
                }),
            },
            {
                event: 'board:goalUnmarked',
                payload: expect.objectContaining({
                    cell: expect.objectContaining({ completedTeams: [] }),
                    goalText: 'Original goal',
                }),
            },
        ]);
    });

    it('clears only the nullable team key when saving a spectator', async () => {
        const { createUpdatePlayer: savePlayer } = jest.requireActual<
            typeof import('../../database/Rooms')
        >('../../database/Rooms');
        const player = new Player(room, 'alice', 'Alice', false);
        await savePlayer(room.id, player);

        expect(mockPlayerUpsert).toHaveBeenCalledWith({
            where: { key_roomId: { key: player.id, roomId: room.id } },
            create: {
                key: player.id,
                roomId: room.id,
                nickname: 'Alice',
                userId: null,
                teamId: null,
                spectator: true,
                monitor: false,
                finishedAt: null,
            },
            update: {
                nickname: 'Alice',
                userId: null,
                teamId: null,
                spectator: true,
                monitor: false,
                finishedAt: null,
            },
        });
    });

    it('records one payload-free reset after a start and skips repeated resets', async () => {
        room.handleStartTimer();
        const startedAt = room.raceHandler.getStartTime();
        room.handleResetTimer();
        room.handleResetTimer();
        await waitForRoomWrites(room.slug);

        expect(history.mock.calls.map(([, record]) => record)).toEqual([
            { event: 'timer:started', payload: { startTime: startedAt } },
            { event: 'timer:reset', payload: undefined },
        ]);
        const roomUpdate = jest.mocked(updateRoom);
        expect(roomUpdate.mock.calls).toEqual([
            [room.id, { startedAt: new Date(startedAt!) }],
            [room.id, { startedAt: null, finishedAt: null }],
        ]);
        expect(persist).toHaveBeenCalledTimes(2);
        for (const index of [0, 1]) {
            const [operations] = persist.mock.calls[index];
            expect(operations).toHaveLength(2);
            expect(operations[0]).toBe(roomUpdate.mock.results[index].value);
            expect(operations[1]).toBe(history.mock.results[index].value);
        }
    });

    it('detaches on room close and drains the existing batch without recording a close event', async () => {
        room.handleStartTimer();
        room.close();
        room.emit('timer:stopped', { finishTime: new Date().toISOString() });
        await waitForRoomWrites(room.slug);

        expect(room.listenerCount('timer:stopped')).toBe(0);
        expect(room.listenerCount('room:closed')).toBe(0);
        expect(history.mock.calls.map(([, record]) => record.event)).toEqual([
            'timer:started',
        ]);
        expect(persist).toHaveBeenCalledTimes(1);
    });

    it('keeps event-time values and write order through a failed write', async () => {
        let rejectCreation!: (error: Error) => void;
        persist.mockImplementationOnce(
            () =>
                new Promise<void>((_resolve, reject) => {
                    rejectCreation = reject;
                }),
        );
        const logError = jest
            .spyOn(room, 'logError')
            .mockImplementation(() => {});
        const player = new Player(room, 'alice', 'Alice', false);
        const team = room.createTeamForPlayer(player);
        room.playerConnected(player, true);
        const auth = mock<RoomTokenPayload>({ playerId: player.id });
        const changeColor = (color: string) =>
            room.handleChangeColor(
                { action: 'changeColor', payload: { color } },
                auth,
            );

        changeColor('red');
        unsubscribe(room.id);
        subscribe(room);
        changeColor('green');
        player.nickname = 'Renamed Alice';
        team.name = 'Renamed team';

        const onDrained = jest.fn();
        const drain = shutdownRoomDatabaseListeners().then(onDrained);
        try {
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(persist).toHaveBeenCalledTimes(1);
            expect(onDrained).not.toHaveBeenCalled();
            expect(history.mock.calls[0]).toEqual([
                room.id,
                {
                    event: 'players:join',
                    payload: {
                        player: {
                            id: player.id,
                            nickname: 'Alice',
                            displayName: 'Alice',
                            monitor: false,
                        },
                        team: { id: team.id, name: 'Alice', color: 'blue' },
                    },
                },
                expect.any(Date),
            ]);
            const [operations] = persist.mock.calls[0];
            expect(operations).toHaveLength(3);
            expect(operations[0]).toBe(
                jest.mocked(createUpdateTeam).mock.results[0].value,
            );
            expect(operations[1]).toBe(
                jest.mocked(createUpdatePlayer).mock.results[0].value,
            );
            expect(operations[2]).toBe(history.mock.results[0].value);
        } finally {
            rejectCreation(new Error('team write failed'));
            await drain;
        }

        expect(history.mock.calls.slice(1).map(([, change]) => change)).toEqual(
            [
                {
                    event: 'team:colorChanged',
                    payload: {
                        player: {
                            id: player.id,
                            nickname: 'Alice',
                            displayName: 'Alice',
                            monitor: false,
                        },
                        team: { id: team.id, name: 'Alice', color: 'red' },
                        oldColor: 'blue',
                        newColor: 'red',
                    },
                },
                {
                    event: 'team:colorChanged',
                    payload: {
                        player: {
                            id: player.id,
                            nickname: 'Alice',
                            displayName: 'Alice',
                            monitor: false,
                        },
                        team: {
                            id: team.id,
                            name: 'Alice',
                            color: 'green',
                        },
                        oldColor: 'red',
                        newColor: 'green',
                    },
                },
            ],
        );
        expect(persist).toHaveBeenCalledTimes(3);
        for (const index of [1, 2]) {
            const [operations] = persist.mock.calls[index];
            expect(operations).toHaveLength(2);
            expect(operations[0]).toBe(
                jest.mocked(createUpdateTeam).mock.results[index].value,
            );
            expect(operations[1]).toBe(history.mock.results[index].value);
        }
        expect(onDrained).toHaveBeenCalledTimes(1);
        expect(room.listenerCount('team:colorChanged')).toBe(0);
        expect(logError).toHaveBeenCalledWith(
            expect.stringContaining('team write failed'),
        );
    });
});
