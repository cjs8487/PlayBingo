import {
    ChangeColorAction,
    ChatAction,
    JoinAction,
    LeaveAction,
    MarkAction,
    NewCardAction,
    RevealedCell,
    UnmarkAction,
} from '@playbingo/types';
import { mockDeep, mockReset } from 'jest-mock-extended';
import { RoomTokenPayload } from '../../auth/RoomAuth';
import Connection from '../../core/connection/Connection';
import { subscribe, unsubscribe } from '../../core/DatabaseEventListeners';
import LocalTimer from '../../core/integration/races/LocalTimer';
import Player from '../../core/Player';
import Room from '../../core/Room';
import { joinRoom } from '../../core/RoomServer';
import { createRoomEvent } from '../../database/Rooms';

jest.mock('../../database/Rooms');

let room: Room;

const mockJoinAction = mockDeep<JoinAction>();
const mockLeaveAction = mockDeep<LeaveAction>();
const mockChatAction = mockDeep<ChatAction>();
mockChatAction.payload = {
    message: 'test message',
};
const mockMarkAction = mockDeep<MarkAction>();
mockMarkAction.payload = {
    row: 3,
    col: 2,
};
const mockUnmarkAction = mockDeep<UnmarkAction>();
mockUnmarkAction.payload = {
    row: 3,
    col: 2,
};

const tokenPayload = (
    playerId: string,
    uuid: string,
    isSpectating = false,
): RoomTokenPayload => ({
    playerId,
    uuid,
    roomSlug: 'test, test',
    isSpectating,
    isMonitor: false,
});
const mockTokenPayload = tokenPayload('test', 'connection-1');
const mockTokenPayload2 = tokenPayload('test', 'connection-2');
const mockTokenPayloadPlayer2 = tokenPayload('test2', 'connection-3');
const mockTokenPayloadSpectator = tokenPayload('spectator', 'spectator', true);
const mockSocket = mockDeep<Connection>();
const mockSocket2 = mockDeep<Connection>();

let emitSpy: jest.SpyInstance;
const flushRoomWrites = () =>
    new Promise<void>((resolve) =>
        jest
            .requireActual<typeof import('timers')>('timers')
            .setImmediate(resolve),
    );

beforeEach(() => {
    jest.useFakeTimers();

    room = new Room(
        'Test Room',
        'Test Game',
        'test',
        'test, test',
        '',
        '1',
        false,
        'LINES',
        1,
        false,
        'Normal',
        1,
    );
    room.board = Array.from({ length: 5 }, (_row, row) =>
        Array.from({ length: 5 }, (_col, col): RevealedCell => ({
            revealed: true,
            goal: { id: `${row}-${col}`, goal: 'Test Goal', description: null },
            completedTeams: [],
        })),
    );
    subscribe(room);
    emitSpy = jest.spyOn(room, 'emit');

    mockReset(mockJoinAction);
    mockJoinAction.payload = { nickname: 'Test Player' };
    mockReset(mockSocket);
    mockReset(mockSocket2);
});

afterEach(async () => {
    unsubscribe(room.id);
    await flushRoomWrites();
    jest.clearAllMocks();
    jest.useRealTimers();
});

describe('handleJoin', () => {
    it('Creates a new player when a new player joins', async () => {
        joinRoom(room, mockJoinAction, mockTokenPayload, mockSocket);
        expect(room.getPlayerById(mockTokenPayload.playerId)).toBeDefined();
        await flushRoomWrites();
        expect(createRoomEvent).toHaveBeenCalled();
        const player = room.getPlayerById(mockTokenPayload.playerId);
        expect(player).not.toBeNull();
        expect(player).not.toBeUndefined();
        const team = room.getTeamForPlayer(player!.id);
        expect(team).not.toBeNull();
        expect(team).not.toBeUndefined();
        expect(player!.connections.size).toBe(1);
        expect(emitSpy).toHaveBeenCalledWith('players:join', {
            player: player!.toSnapshot(),
            team: team!.toSnapshot(),
        });
    });

    it('Adds a new connection to an existing player', () => {
        const player = new Player(room, 'test', 'Test Player', false);
        player.addConnection(mockTokenPayload.uuid, mockSocket);
        room.createTeamForPlayer(player);
        joinRoom(room, mockJoinAction, mockTokenPayload2, mockSocket2);
        expect(
            room.getPlayerById(mockTokenPayload.playerId)?.connections.size,
        ).toBe(2);
        expect(room.getPlayerById(mockTokenPayload.playerId)).toBeDefined();
        expect(room.getAllPlayers().length).toBe(1);
        expect(emitSpy).not.toHaveBeenCalled(); // no event emitted for existing players
    });

    it('Creates two new players when two new players join', async () => {
        joinRoom(room, mockJoinAction, mockTokenPayload, mockSocket);
        expect(emitSpy).toHaveBeenCalledTimes(1);
        expect(emitSpy.mock.calls[0][0]).toBe('players:join');
        joinRoom(room, mockJoinAction, mockTokenPayloadPlayer2, mockSocket2);
        expect(emitSpy).toHaveBeenCalledTimes(2);
        expect(emitSpy.mock.calls[1][0]).toBe('players:join');
        expect(room.getPlayerById(mockTokenPayload.playerId)).toBeDefined();
        expect(
            room.getPlayerById(mockTokenPayloadPlayer2.playerId),
        ).toBeDefined();
        expect(room.getAllPlayers().length).toBe(2);
        expect(
            room.getPlayerById(mockTokenPayload.playerId)?.connections.size,
        ).toBe(1);
        expect(
            room.getPlayerById(mockTokenPayloadPlayer2.playerId)?.connections
                .size,
        ).toBe(1);
        await flushRoomWrites();
        expect(
            jest
                .mocked(createRoomEvent)
                .mock.calls.filter(
                    ([, change]) => change.event === 'players:join',
                ),
        ).toHaveLength(2);
    });

    it('Emits join events for new players', () => {
        const onJoin = jest.fn();
        room.on('players:join', onJoin);
        mockJoinAction.payload = { nickname: 'player 1' };
        joinRoom(room, mockJoinAction, mockTokenPayload, mockSocket);
        const player1 = room.getPlayerById(mockTokenPayload.playerId);
        const team1 = room.getTeamForPlayer(player1!.id);
        mockJoinAction.payload = { nickname: 'player 2' };
        joinRoom(room, mockJoinAction, mockTokenPayloadPlayer2, mockSocket2);
        const player2 = room.getPlayerById(mockTokenPayloadPlayer2.playerId);
        const team2 = room.getTeamForPlayer(player2!.id);
        expect(onJoin).toHaveBeenCalledTimes(2);
        expect(onJoin).toHaveBeenCalledWith(
            {
                player: player1!.toSnapshot(),
                team: team1?.toSnapshot() ?? null,
            },
            new Date(),
        );
        expect(onJoin).toHaveBeenCalledWith(
            {
                player: player2!.toSnapshot(),
                team: team2?.toSnapshot() ?? null,
            },
            new Date(),
        );
    });

    it('Emits a join event for a new spectator', () => {
        const onJoin = jest.fn();
        room.on('players:join', onJoin);
        mockJoinAction.payload = { nickname: 'spectator' };
        joinRoom(room, mockJoinAction, mockTokenPayloadSpectator, mockSocket);
        const player = room.getPlayerById(mockTokenPayloadSpectator.playerId);
        expect(player).not.toBeNull();
        expect(player).not.toBeUndefined();
        const team = room.getTeamForPlayer(player!.id);
        expect(team).toBeUndefined();
        expect(onJoin).toHaveBeenCalledWith(
            { player: player!.toSnapshot(), team: team?.toSnapshot() ?? null },
            new Date(),
        );
    });

    it('Does not emit a join event when an existing player reconnects', () => {
        const onJoin = jest.fn();
        room.on('players:join', onJoin);
        joinRoom(room, mockJoinAction, mockTokenPayload, mockSocket);
        joinRoom(room, mockJoinAction, mockTokenPayload2, mockSocket2);
        expect(onJoin).toHaveBeenCalledTimes(1);
    });
});

describe('handleLeave', () => {
    it('Removes a player from the room if it is their last connection', () => {
        const player = new Player(room, 'test', 'Test Player', false);
        player.addConnection(mockTokenPayload.uuid, mockSocket);
        const team = room.createTeamForPlayer(player);
        expect(room.getPlayerById(mockTokenPayload.playerId)).toBeDefined();
        jest.spyOn(room, 'close').mockImplementation(() => {});
        room.handleLeave(mockLeaveAction, mockTokenPayload, 'test');
        expect(player.connections.size).toBe(0);
        expect(player.showInRoom()).toBe(false);
        expect(emitSpy).toHaveBeenCalledWith('players:leave', {
            player: player.toSnapshot(),
            team: team.toSnapshot(),
        });
    });

    it('Removes the connection from the player if it is not their last one', () => {
        const player = new Player(room, 'test', 'Test Player', false);
        player.addConnection(mockTokenPayload.uuid, mockSocket);
        player.addConnection(mockTokenPayload2.uuid, mockSocket);
        room.createTeamForPlayer(player);
        expect(room.getPlayerById(mockTokenPayload.playerId)).toBeDefined();
        room.handleLeave(mockLeaveAction, mockTokenPayload2, 'test');
        expect(player.connections.size).toBe(1);
        expect(player.showInRoom()).toBe(true);
        expect(emitSpy).not.toHaveBeenCalled();
    });
    // TODO: POST REFACTOR CHECK FOR UNAUTHORIZED RESPONSE SINCE THE RETURN TYPE
    // OF ACTION HANDLERS WILL LIKELY CHANGE
});

describe('handleChat', () => {
    it('Sends a chat message to all players', () => {
        const player = new Player(room, 'test', 'Test Player', false);
        room.createTeamForPlayer(player);
        room.handleChat(mockChatAction, mockTokenPayload);
        expect(emitSpy).toHaveBeenCalledWith('chat:playerMessage', {
            player: player.toSnapshot(),
            message: 'test message',
        });
    });
    // TODO: TEST UNAUTHORIZED
});

describe('Board Control', () => {
    beforeEach(() => {
        const player = new Player(room, 'test', 'Test Player', false);
        player.addConnection(mockTokenPayload.uuid, mockSocket);
        room.createTeamForPlayer(player);

        const player2 = new Player(room, 'test2', 'Test Player', false);
        player2.addConnection(mockTokenPayloadPlayer2.uuid, mockSocket2);
        room.createTeamForPlayer(player2);

        for (let i = 0; i < 5; i++) {
            for (let j = 0; j < 5; j++) {
                room.board[i][j].completedTeams = [];
            }
        }
    });

    describe('Marking', () => {
        it('Marks the correct cell if unmarked', () => {
            room.handleMark(mockMarkAction, mockTokenPayload);
            const completedTeams =
                room.board[mockMarkAction.payload.row][
                    mockMarkAction.payload.col
                ].completedTeams;
            expect(completedTeams.length).toBe(1);
            const team = room.getTeamForPlayer(mockTokenPayload.playerId)!;
            expect(completedTeams).toContain(team.id);
            const { row, col } = mockMarkAction.payload;
            expect(emitSpy).toHaveBeenCalledWith('board:goalMarked', {
                cell: room.board[row][col],
                row,
                col,
                player: room
                    .getPlayerById(mockTokenPayload.playerId)!
                    .toSnapshot(),
                team: team.toSnapshot(),

                goalId: room.board[row][col].goal.id,
                goalText: room.board[row][col].goal.goal,
            });
            room.handleMark(mockMarkAction, mockTokenPayloadPlayer2);
            for (let i = 0; i < 5; i++) {
                for (let j = 0; j < 5; j++) {
                    const cell = room.board[i][j];
                    if (
                        i === mockMarkAction.payload.row &&
                        j === mockMarkAction.payload.col
                    ) {
                        expect(cell.completedTeams.length).toBe(2);
                        expect(cell.completedTeams).toContain(
                            room.getTeamForPlayer(mockTokenPayload.playerId)!
                                .id,
                        );
                        expect(cell.completedTeams).toContain(
                            room.getTeamForPlayer(
                                mockTokenPayloadPlayer2.playerId,
                            )!.id,
                        );
                    } else {
                        expect(cell.completedTeams.length).toBe(0);
                    }
                }
            }
            expect(emitSpy).toHaveBeenCalledTimes(2);
            expect(emitSpy.mock.calls[1][0]).toBe('board:goalMarked');
        });

        it('Sends a cell update to connected players', () => {
            const player = room.getPlayerById(mockTokenPayload.playerId)!;
            const otherPlayer = room.getPlayerById(
                mockTokenPayloadPlayer2.playerId,
            )!;
            const sendPlayer = jest.spyOn(player, 'sendMessage');
            const sendOtherPlayer = jest.spyOn(otherPlayer, 'sendMessage');
            const { row, col } = mockMarkAction.payload;

            room.handleMark(mockMarkAction, mockTokenPayload);

            const message = {
                action: 'board:cellUpdate',
                timestamp: new Date().toISOString(),
                row,
                col,
                cell: room.board[row][col],
                players: room.getPlayerData(),
            };
            expect(sendPlayer).toHaveBeenCalledWith(message);
            expect(sendOtherPlayer).toHaveBeenCalledWith(message);
        });
        // TODO: TEST UNAUTHORIZED
    });

    describe('Unmarking', () => {
        beforeEach(() => {
            room.board[mockMarkAction.payload.row][
                mockMarkAction.payload.col
            ].completedTeams = [
                room.getTeamForPlayer(mockTokenPayload.playerId)!.id,
            ];
            room.getTeamForPlayer(mockTokenPayload.playerId)!.mark(
                mockMarkAction.payload.row,
                mockMarkAction.payload.col,
            );
        });

        it('Unmarks the correct cell if it is marked', () => {
            room.handleUnmark(mockUnmarkAction, mockTokenPayload);
            const completedTeams =
                room.board[mockMarkAction.payload.row][
                    mockMarkAction.payload.col
                ].completedTeams;
            expect(completedTeams.length).toBe(0);
        });

        it('Sends a cell message update', () => {
            room.handleUnmark(mockUnmarkAction, mockTokenPayload);
            const player = room.getPlayerById(mockTokenPayload.playerId)!;
            const team = room.getTeamForPlayer(player.id);
            const { row, col } = mockUnmarkAction.payload;
            expect(emitSpy).toHaveBeenCalledWith('board:goalUnmarked', {
                cell: room.board[row][col],
                row,
                col,
                player: player.toSnapshot(),
                team: team!.toSnapshot(),
                goalId: room.board[row][col].goal.id,
                goalText: room.board[row][col].goal.goal,
            });
            expect(emitSpy.mock.calls[0][0]).toBe('board:goalUnmarked');
        });

        it('Sends a cell update to connected players', () => {
            const player = room.getPlayerById(mockTokenPayload.playerId)!;
            const otherPlayer = room.getPlayerById(
                mockTokenPayloadPlayer2.playerId,
            )!;
            const sendPlayer = jest.spyOn(player, 'sendMessage');
            const sendOtherPlayer = jest.spyOn(otherPlayer, 'sendMessage');
            const { row, col } = mockUnmarkAction.payload;

            room.handleUnmark(mockUnmarkAction, mockTokenPayload);

            const message = {
                action: 'board:cellUpdate',
                timestamp: new Date().toISOString(),
                row,
                col,
                cell: room.board[row][col],
                players: room.getPlayerData(),
            };
            expect(sendPlayer).toHaveBeenCalledWith(message);
            expect(sendOtherPlayer).toHaveBeenCalledWith(message);
        });

        it('Emits the unmark event with the acting player', () => {
            const player = room.getPlayerById(mockTokenPayload.playerId)!;
            const team = room.getTeamForPlayer(player.id);
            const { row, col } = mockUnmarkAction.payload;

            room.handleUnmark(mockUnmarkAction, mockTokenPayload);

            expect(emitSpy).toHaveBeenCalledWith('board:goalUnmarked', {
                cell: room.board[row][col],
                row,
                col,
                player: player.toSnapshot(),
                team: team!.toSnapshot(),
                goalId: room.board[row][col].goal.id,
                goalText: room.board[row][col].goal.goal,
            });
        });
        // TODO: TEST UNAUTHORIZED
    });
});

describe('handleChangeColor', () => {
    beforeEach(() => {
        const player = new Player(room, 'test', 'Test Player', false);
        player.addConnection(mockTokenPayload.uuid, mockSocket);
        room.createTeamForPlayer(player);
    });

    it('Changes team color and emits the change', () => {
        const mockChangeColorAction = mockDeep<ChangeColorAction>();
        mockChangeColorAction.payload = { color: 'red' };

        room.handleChangeColor(mockChangeColorAction, mockTokenPayload);

        const player = room.getPlayerById(mockTokenPayload.playerId);
        expect(player).not.toBeNull();
        expect(player).not.toBeUndefined();
        const team = room.getTeamForPlayer(player!.id);
        expect(team).not.toBeNull();
        expect(team).not.toBeUndefined();

        expect(team!.color).toBe('red');
        expect(emitSpy).toHaveBeenCalledWith('team:colorChanged', {
            team: team!.toSnapshot(),
            player: player!.toSnapshot(),
            newColor: 'red',
            oldColor: 'blue',
        });
    });

    it('Returns unauthorized for non-existent player', () => {
        const mockChangeColorAction = mockDeep<ChangeColorAction>();
        mockChangeColorAction.payload = { color: 'red' };

        const result = room.handleChangeColor(mockChangeColorAction, {
            ...mockTokenPayload,
            playerId: 'nonexistent',
        });

        expect(result).toEqual({ action: 'unauthorized' });
        expect(emitSpy).not.toHaveBeenCalled();
    });

    it('Does nothing if no color provided', () => {
        const mockChangeColorAction = mockDeep<ChangeColorAction>();
        mockChangeColorAction.payload = {
            color: undefined as unknown as ChangeColorAction['payload']['color'],
        };

        const result = room.handleChangeColor(
            mockChangeColorAction,
            mockTokenPayload,
        );

        expect(result).toBeUndefined();
        expect(room.chatHistory).toHaveLength(0);
        expect(emitSpy).not.toHaveBeenCalled();
    });
});

describe('handleNewCard', () => {
    beforeEach(() => {
        const player = new Player(room, 'test', 'Test Player', false);
        player.addConnection(mockTokenPayload.uuid, mockSocket);
        room.createTeamForPlayer(player);
    });

    it('Generates new board with default options', async () => {
        const generateBoardSpy = jest
            .spyOn(room, 'generateBoard')
            .mockResolvedValue(undefined);
        const mockNewCardAction = mockDeep<NewCardAction>();
        mockNewCardAction.options = undefined;

        await room.handleNewCard(mockNewCardAction);
        expect(emitSpy).not.toHaveBeenCalled();

        expect(generateBoardSpy).toHaveBeenCalledWith({ mode: 'Random' });
    });

    it('Generates new board with provided options', async () => {
        const generateBoardSpy = jest
            .spyOn(room, 'generateBoard')
            .mockResolvedValue(undefined);
        const mockNewCardAction = mockDeep<NewCardAction>();
        mockNewCardAction.options = {
            mode: 'SRLv5',
            seed: 12345,
        };

        await room.handleNewCard(mockNewCardAction);
        expect(emitSpy).not.toHaveBeenCalled();

        expect(generateBoardSpy).toHaveBeenCalledWith({
            mode: 'SRLv5',
            seed: 12345,
        });
    });
});

describe('readyPlayer and unreadyPlayer', () => {
    beforeEach(() => {
        const player = new Player(room, 'test', 'Test Player', false);
        player.addConnection(mockTokenPayload.uuid, mockSocket);
        room.createTeamForPlayer(player);
    });

    it('Readies player successfully', () => {
        const player = room.getPlayerById(mockTokenPayload.playerId)!;
        const readySpy = jest.spyOn(player, 'ready');

        const result = room.readyPlayer(mockTokenPayload);

        expect(readySpy).toHaveBeenCalled();
        expect(result).toBeInstanceOf(Promise);
    });

    it('Returns false for non-existent player when readying', () => {
        const result = room.readyPlayer({
            ...mockTokenPayload,
            playerId: 'nonexistent',
        });

        expect(result).toBe(false);
    });

    it('Unreadies player successfully', () => {
        const player = room.getPlayerById(mockTokenPayload.playerId)!;
        const unreadySpy = jest.spyOn(player, 'unready');

        const result = room.unreadyPlayer(mockTokenPayload);

        expect(unreadySpy).toHaveBeenCalled();
        expect(result).toBeInstanceOf(Promise);
    });

    it('Returns false for non-existent player when unreadying', () => {
        const result = room.unreadyPlayer({
            ...mockTokenPayload,
            playerId: 'nonexistent',
        });

        expect(result).toBe(false);
    });
});

describe('room state events', () => {
    it('removes all listeners when the event name is omitted', () => {
        room.on('timer:reset', jest.fn()).on('timer:continued', jest.fn());

        expect(room.removeAllListeners()).toBe(room);
        expect(room.eventNames()).toEqual([]);
    });

    it('uses native one-shot listeners with a timestamped room payload', () => {
        const onNewListener = jest.fn();
        const onRemoveListener = jest.fn();
        const onReset = jest.fn();
        room.on('removeListener', onRemoveListener);
        room.on('newListener', onNewListener);

        room.prependOnceListener('timer:reset', onReset).emit('timer:reset');
        room.emit('timer:reset');

        expect(onNewListener.mock.calls).toEqual([['timer:reset', onReset]]);
        expect(onRemoveListener.mock.calls).toEqual([
            ['timer:reset', expect.any(Function)],
        ]);
        expect(onReset.mock.calls).toEqual([[undefined, new Date()]]);
    });

    it('generates its own timestamp when called with an extra argument', () => {
        const onStarted = jest.fn();
        const payload = { startTime: new Date().toISOString() };
        room.once('timer:started', onStarted);

        Reflect.apply(room.emit, room, ['timer:started', payload, new Date(0)]);

        expect(onStarted.mock.calls).toEqual([[payload, new Date()]]);
    });

    it('emits timer events after the timer state changes', () => {
        const raceHandler = new LocalTimer(room);
        room.raceHandler = raceHandler;
        const player = new Player(room, 'test', 'Test Player', false);
        room.createTeamForPlayer(player);
        player.addConnection(mockTokenPayload.uuid, mockSocket);
        const onStarted = jest.fn();
        const onReset = jest.fn();
        const onPlayerUpdated = jest.fn();
        room.on('timer:started', onStarted);
        room.on('timer:reset', onReset);
        room.on('player:finishTimeUpdated', onPlayerUpdated);

        room.handleStartTimer();
        expect(emitSpy).toHaveBeenCalledWith('timer:started', {
            startTime: raceHandler.startedAt,
        });
        expect(onStarted).toHaveBeenCalledWith(
            { startTime: raceHandler.startedAt },
            new Date(),
        );
        expect(room.roomData.startedAt).toBe(raceHandler.startedAt);

        player.finishedAt = new Date().toISOString();
        mockSocket.send.mockClear();
        room.handleResetTimer();
        room.handleResetTimer();
        expect(emitSpy).toHaveBeenCalledWith('timer:reset');
        expect(onReset.mock.calls).toEqual([[undefined, new Date()]]);
        expect(onPlayerUpdated.mock.calls).toEqual([
            [{ player: player.toSnapshot(), finishTime: null }, new Date()],
        ]);
        expect(room.roomData.startedAt).toBeUndefined();
        expect(player.finishedAt).toBeUndefined();
        expect(mockSocket.send).toHaveBeenCalledTimes(1);
        expect(mockSocket.send).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'updateRoomData',
                connectedPlayer: expect.objectContaining({
                    raceStatus: {
                        connected: true,
                        username: player.id,
                        finishTime: undefined,
                    },
                }),
            }),
        );
    });

    it.each(['LINES', 'BLACKOUT', 'LOCKOUT'] as const)(
        'emits finish and unfinish events for %s',
        (mode) => {
            room.bingoMode = mode;
            room.board = [
                [
                    {
                        goal: {
                            id: 'goal',
                            goal: 'Test Goal',
                            description: null,
                        },
                        completedTeams: [],
                        revealed: true,
                    },
                ],
            ];
            room.victoryMasks = [1n];
            room.boardWidth = 1;
            room.boardHeight = 1;
            const player = new Player(room, 'test', 'Test Player', false);
            const team = room.createTeamForPlayer(player);

            const raceHandler = new LocalTimer(room);
            room.raceHandler = raceHandler;

            room.handleMark(
                { payload: { row: 0, col: 0 } } as MarkAction,
                mockTokenPayload,
            );

            expect(team.goalComplete).toBe(true);
            if (mode === 'LINES') {
                expect(emitSpy).toHaveBeenCalledWith(
                    'team:goalProgressChanged',
                    {
                        team: team.toSnapshot(),
                        oldProgress: 0,
                        newProgress: 1,
                    },
                );
            }
            expect(emitSpy).toHaveBeenCalledWith('team:finished', {
                team: team.toSnapshot(),
            });
            expect(room.roomData.finishedAt).toBe(raceHandler.finishedAt);

            room.handleUnmark(
                { payload: { row: 0, col: 0 } } as UnmarkAction,
                mockTokenPayload,
            );

            expect(team.goalComplete).toBe(false);
            expect(emitSpy).toHaveBeenCalledWith('team:unfinished', {
                team: team.toSnapshot(),
            });
        },
    );
});
