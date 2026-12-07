import {
    ChangeColorAction,
    JoinAction,
    JoinTeamAction,
    MarkAction,
    RevealedCell,
    ServerMessage,
    SetTeamsEnabledAction,
    UnmarkAction,
} from '@playbingo/types';
import { BingoMode } from '@prisma/client';
import { mock } from 'jest-mock-extended';
import { RoomTokenPayload } from '../../auth/RoomAuth';
import Connection from '../../core/connection/Connection';
import { subscribe, unsubscribe } from '../../core/DatabaseEventListeners';
import Room from '../../core/Room';
import { joinRoom } from '../../core/RoomServer';
import { createRoomEvent } from '../../database/Rooms';
import { restoreRoomHistory } from '../../routes/rooms/Rooms';

jest.mock('../../database/Rooms');

const createRoom = (teamsEnabled = false, hideCard = false) => {
    const room = new Room(
        'Room',
        'Game',
        'game',
        'room',
        '',
        'room-id',
        hideCard,
        BingoMode.LINES,
        1,
        false,
        'Normal',
        1,
        undefined,
        undefined,
        undefined,
        5,
        5,
        teamsEnabled,
    );
    room.board = Array.from({ length: 5 }, (_row, row) =>
        Array.from(
            { length: 5 },
            (_col, col) =>
                ({
                    goal: {
                        id: `${row}-${col}`,
                        goal: 'Goal',
                        description: null,
                    },
                    completedTeams: [],
                    revealed: true,
                }) as RevealedCell,
        ),
    );
    room.computeVictoryMasks();
    subscribe(room);
    return room;
};

const auth = (playerId: string, isSpectating = false): RoomTokenPayload => ({
    roomSlug: 'room',
    uuid: `${playerId}-connection`,
    playerId,
    isSpectating,
    isMonitor: true,
});

const socket = () => mock<Connection>();

const joinAction = (nickname: string) =>
    ({ action: 'join', payload: { nickname } }) as JoinAction;

// even a mocked resolved promise defers its continuation to a microtask, and the
// player write is chained behind the team write so the foreign key exists
const flushPersistence = () => new Promise(process.nextTick);

afterEach(async () => {
    unsubscribe('room-id');
    await new Promise<void>((resolve) =>
        jest
            .requireActual<typeof import('timers')>('timers')
            .setImmediate(resolve),
    );
});

describe('Room team workflows', () => {
    afterEach(() => {
        jest.clearAllMocks();
        jest.useRealTimers();
    });

    it('stamps chat messages with the elapsed race time', () => {
        jest.useFakeTimers();
        const start = new Date('2026-01-01T00:00:00.000Z');
        jest.setSystemTime(start);

        const room = createRoom();
        joinRoom(room, joinAction('Alice'), auth('alice'), socket());
        const onReveal = jest.fn();
        const onMark = jest.fn();
        room.on('board:revealed', onReveal);
        room.on('board:goalMarked', onMark);
        room.handleStartTimer();
        expect(onReveal).toHaveBeenCalledWith(
            { player: room.getPlayerById('alice')!.toSnapshot() },
            new Date(),
        );

        jest.setSystemTime(new Date(start.getTime() + 65_000));
        room.handleMark(
            { action: 'mark', payload: { row: 0, col: 0 } } as MarkAction,
            auth('alice'),
        );
        const player = room.getPlayerById('alice');
        const team = room.getTeamForPlayer(player!.id);
        const playerSnapshot = player!.toSnapshot();
        const teamSnapshot = team!.toSnapshot();
        player!.nickname = 'Renamed Alice';
        team!.name = 'Renamed Team';
        const oldText = room.board[0][0].goal.goal;
        room.board[0][0].goal.goal = 'Edited goal';
        expect(onMark).toHaveBeenCalledWith(
            {
                cell: room.board[0][0],
                row: 0,
                col: 0,
                player: playerSnapshot,
                team: teamSnapshot,
                goalId: room.board[0][0].goal.id,
                goalText: oldText,
            },
            new Date(),
        );
    });

    it('creates a team for a joining player and exposes team-owned state', async () => {
        const room = createRoom();
        const result = joinRoom(
            room,
            joinAction('Alice'),
            auth('alice'),
            socket(),
        );

        expect(result.action).toBe('connected');
        expect(room.teams.size).toBe(1);
        expect(result).toMatchObject({
            roomData: { teamsEnabled: false },
        });
        const team = room.getTeamForPlayer('alice');
        expect(team).toMatchObject({ name: 'Alice', color: 'blue' });
        expect(room.getPlayerById('alice')?.teamId).toBe(team?.id);
        await flushPersistence();
        expect(createRoomEvent).toHaveBeenCalledWith(
            'room-id',
            expect.objectContaining({
                event: 'players:join',
                payload: expect.objectContaining({
                    player: expect.objectContaining({ id: 'alice' }),
                    team: expect.objectContaining({ id: team!.id }),
                }),
            }),
            expect.any(Date),
        );
        expect(room.getPlayerById('alice')?.getDisplayName()).toBe('Alice');
    });

    it('names the team after the player and announces it when teams are enabled', () => {
        const room = createRoom(true);
        joinRoom(room, joinAction('Alice'), auth('alice'), socket());

        const team = room.getTeamForPlayer('alice')!;
        expect(team.name).toBe("Alice's Team");
        expect(room.getPlayerById('alice')?.getDisplayName()).toBe(
            "Alice (Alice's Team)",
        );
        team.name = 'Renamed Team';
        team.color = 'red';
    });

    it('tracks marks by team ID and applies the team color', async () => {
        const room = createRoom();
        joinRoom(room, joinAction('Alice'), auth('alice'), socket());
        const team = room.getTeamForPlayer('alice')!;

        room.handleMark(
            { action: 'mark', payload: { row: 0, col: 0 } } as MarkAction,
            auth('alice'),
        );
        expect(room.board[0][0].completedTeams).toEqual([team.id]);
        expect(team.hasMarked(0, 0)).toBe(true);

        room.handleUnmark(
            { action: 'unmark', payload: { row: 0, col: 0 } } as UnmarkAction,
            auth('alice'),
        );
        expect(room.board[0][0].completedTeams).toEqual([]);
        expect(team.hasMarked(0, 0)).toBe(false);

        room.handleChangeColor(
            {
                action: 'changeColor',
                payload: { color: 'red' },
            } as ChangeColorAction,
            auth('alice'),
        );
        expect(team.color).toBe('red');
        await flushPersistence();
        expect(createRoomEvent).toHaveBeenLastCalledWith(
            'room-id',
            expect.objectContaining({
                event: 'team:colorChanged',
                payload: expect.objectContaining({
                    team: expect.objectContaining({
                        id: team.id,
                        name: team.name,
                    }),
                    oldColor: 'blue',
                    newColor: 'red',
                }),
            }),
            expect.any(Date),
        );
    });

    it('permits joining another team only when teams are enabled', async () => {
        const room = createRoom();
        joinRoom(room, joinAction('Alice'), auth('alice'), socket());
        joinRoom(room, joinAction('Bob'), auth('bob'), socket());
        const aliceTeam = room.getTeamForPlayer('alice')!;

        const joinTeam = {
            action: 'joinTeam',
            payload: { teamId: aliceTeam.id },
        } as JoinTeamAction;
        expect(room.handleJoinTeam(joinTeam, auth('bob'))).toEqual({
            action: 'forbidden',
        });

        room.handleSetTeamsEnabled({
            action: 'setTeamsEnabled',
            payload: { enabled: true },
        } as SetTeamsEnabledAction);
        await flushPersistence();
        expect(createRoomEvent).toHaveBeenCalledWith(
            'room-id',
            {
                event: 'room:teamsEnabledChanged',
                payload: { enabled: true },
            },
            expect.any(Date),
        );
        expect(room.handleJoinTeam(joinTeam, auth('bob'))?.action).toBe(
            'joinedTeam',
        );
        expect(room.getTeamForPlayer('bob')).toBe(aliceTeam);
    });

    it('uses player names for single-player rooms and team names when enabled', () => {
        const room = createRoom(true);
        joinRoom(room, joinAction('Alice'), auth('alice'), socket());
        const team = room.getTeamForPlayer('alice')!;

        expect(team.getDisplayName()).toBe("Alice's Team");
        room.handleSetTeamsEnabled({
            action: 'setTeamsEnabled',
            payload: { enabled: false },
        } as SetTeamsEnabledAction);
        expect(team.getDisplayName()).toBe('Alice');
    });

    it('attributes team actions to the acting player when teams are enabled', async () => {
        const room = createRoom(true);
        joinRoom(room, joinAction('Alice'), auth('alice'), socket());
        const player = room.getPlayerById('alice')!;
        const team = room.getTeamForPlayer('alice')!;

        expect(player.getDisplayName()).toBe("Alice (Alice's Team)");
        room.handleSetTeamsEnabled({
            action: 'setTeamsEnabled',
            payload: { enabled: false },
        } as SetTeamsEnabledAction);
        expect(player.getDisplayName()).toBe('Alice');
        room.handleSetTeamsEnabled({
            action: 'setTeamsEnabled',
            payload: { enabled: true },
        } as SetTeamsEnabledAction);

        room.handleMark(
            { action: 'mark', payload: { row: 1, col: 1 } } as MarkAction,
            auth('alice'),
        );
        await flushPersistence();
        const payload = {
            player: player.toSnapshot(),
            team: team.toSnapshot(),
            cell: structuredClone(room.board[1][1]),
            row: 1,
            col: 1,
            goalId: '1-1',
            goalText: room.board[1][1].goal.goal,
        };
        expect(createRoomEvent).toHaveBeenCalledWith(
            'room-id',
            {
                event: 'board:goalMarked',
                payload,
            },
            expect.any(Date),
        );
        expect(room.board[1][1].completedTeams).toContain(team.id);
        room.handleUnmark(
            { action: 'unmark', payload: { row: 1, col: 1 } },
            auth('alice'),
        );
        await flushPersistence();
        expect(createRoomEvent).toHaveBeenCalledWith(
            'room-id',
            {
                event: 'board:goalUnmarked',
                payload: { ...payload, cell: room.board[1][1] },
            },
            expect.any(Date),
        );
    });

    it('restores only marks from the current card for the teams that made them', () => {
        const room = createRoom(true);
        joinRoom(room, joinAction('Alice'), auth('alice'), socket());
        joinRoom(room, joinAction('Bob'), auth('bob'), socket());
        const aliceTeam = room.getTeamForPlayer('alice')!;
        const bobTeam = room.getTeamForPlayer('bob')!;

        restoreRoomHistory(room, [
            {
                event: 'board:goalMarked',
                timestamp: new Date(),
                payload: {
                    player: 'alice',
                    team: aliceTeam.id,
                    row: 0,
                    col: 0,
                },
            },
            {
                event: 'board:regenerated',
                timestamp: new Date(),
                payload: {},
            },
            {
                event: 'board:goalMarked',
                timestamp: new Date(),
                payload: {
                    player: {
                        id: 'alice',
                        nickname: 'Original Alice',
                        displayName: 'Original Alice',
                    },
                    team: {
                        id: bobTeam.id,
                        color: 'red',
                    },
                    row: 1,
                    col: 1,
                    goalText: 'Original goal text',
                },
            },
            {
                event: 'board:goalMarked',
                timestamp: new Date(),
                payload: { player: 'bob', team: bobTeam.id, row: 2, col: 2 },
            },
            {
                event: 'board:goalUnmarked',
                timestamp: new Date(),
                payload: { player: 'bob', team: bobTeam.id, row: 2, col: 2 },
            },
        ]);

        expect(room.board[0][0].completedTeams).toEqual([]);
        expect(room.board[1][1].completedTeams).toEqual([bobTeam.id]);
        expect(room.board[2][2].completedTeams).toEqual([]);
        expect(aliceTeam.goalCount).toBe(0);
        expect(bobTeam.goalCount).toBe(1);
        expect(room.chatHistory).toContainEqual([
            '[0:00:00] ',
            { contents: 'Original Alice', color: 'red' },
            ' marked Original goal text (1,1)',
        ]);
    });

    it('creates a team when a spectator starts playing', () => {
        const room = createRoom();
        joinRoom(room, joinAction('Alice'), auth('alice', true), socket());
        const player = room.getPlayerById('alice')!;
        expect(room.teams.size).toBe(0);
        expect(room.spectators.has('alice')).toBe(true);

        expect(room.setPlayerSpectating(player, false)).toBe(true);
        expect(room.spectators.has('alice')).toBe(false);
        expect(room.teams.size).toBe(1);
        const team = room.getTeamForPlayer('alice')!;
        expect(team.name).toBe('Alice');
        expect(player.teamId).toBe(team.id);
    });

    it('tears down the team when a player starts spectating', () => {
        const room = createRoom();
        joinRoom(room, joinAction('Alice'), auth('alice'), socket());
        const player = room.getPlayerById('alice')!;
        const team = room.getTeamForPlayer('alice')!;
        room.handleMark(
            { action: 'mark', payload: { row: 0, col: 0 } } as MarkAction,
            auth('alice'),
        );
        expect(room.board[0][0].completedTeams).toEqual([team.id]);

        expect(room.setPlayerSpectating(player, true)).toBe(true);
        expect(room.spectators.has('alice')).toBe(true);
        expect(room.teams.size).toBe(0);
        expect(player.teamId).toBeUndefined();
        // the team no longer exists, so its marks must not linger on the board
        expect(room.board[0][0].completedTeams).toEqual([]);

        // already spectating, nothing to do
        expect(room.setPlayerSpectating(player, true)).toBe(false);
    });

    it('keeps a shared team alive when one of its players starts spectating', () => {
        const room = createRoom();
        joinRoom(room, joinAction('Alice'), auth('alice'), socket());
        joinRoom(room, joinAction('Bob'), auth('bob'), socket());
        const aliceTeam = room.getTeamForPlayer('alice')!;
        room.handleSetTeamsEnabled({
            action: 'setTeamsEnabled',
            payload: { enabled: true },
        } as SetTeamsEnabledAction);
        room.handleJoinTeam(
            {
                action: 'joinTeam',
                payload: { teamId: aliceTeam.id },
            } as JoinTeamAction,
            auth('bob'),
        );
        expect(room.teams.size).toBe(1);

        room.setPlayerSpectating(room.getPlayerById('bob')!, true);
        expect(room.teams.size).toBe(1);
        expect(aliceTeam.players.has('alice')).toBe(true);
        expect(aliceTeam.players.has('bob')).toBe(false);
    });
    const openSocket = () => mock<Connection>();

    const boardMessages = (connection: Connection) =>
        (connection.send as jest.Mock).mock.calls
            .map(([raw]) => raw as ServerMessage)
            .filter((message) => message.action === 'syncBoard');

    it('syncs the new exploration view to every connection after changing teams', () => {
        const room = createRoom(true);
        room.exploration = true;
        room.alwaysRevealedMask = 1n;
        const first = openSocket();
        const second = openSocket();
        joinRoom(room, joinAction('Alice'), auth('alice'), first);
        joinRoom(
            room,
            joinAction('Alice'),
            { ...auth('alice'), uuid: 'second' },
            second,
        );
        joinRoom(room, joinAction('Bob'), auth('bob'), openSocket());
        const oldTeam = room.getTeamForPlayer('alice')!;
        const newTeam = room.getTeamForPlayer('bob')!;
        oldTeam.mark(0, 0);
        newTeam.mark(4, 4);
        const handleJoin = jest.spyOn(room, 'handleJoin');

        room.handleJoinTeam(
            {
                action: 'joinTeam',
                payload: { teamId: newTeam.id },
            },
            auth('alice'),
        );

        for (const connection of [first, second]) {
            const message = boardMessages(connection).at(-1)!;
            expect(message.connectedPlayer?.teamId).toBe(newTeam.id);
            expect(message.board.hidden).toBe(false);
            if (!message.board.hidden) {
                expect(message.board.board).toEqual(newTeam.obfuscateBoard());
                expect(message.board.board[1][0].revealed).toBe(false);
                expect(message.board.board[4][3].revealed).toBe(true);
            }
        }
        expect(handleJoin).not.toHaveBeenCalled();
        expect(room.getPlayerById('alice')!.connections.size).toBe(2);
    });

    it('syncs spectator visibility and the new solo team when participation changes', () => {
        const room = createRoom();
        room.exploration = true;
        room.alwaysRevealedMask = 1n;
        const connection = openSocket();
        joinRoom(room, joinAction('Alice'), auth('alice'), connection);
        joinRoom(room, joinAction('Bob'), auth('bob'), openSocket());
        room.getTeamForPlayer('bob')!.mark(4, 4);
        const player = room.getPlayerById('alice')!;

        room.setPlayerSpectating(player, true);
        const spectating = boardMessages(connection).at(-1)!;
        expect(spectating.connectedPlayer?.teamId).toBeUndefined();
        if (spectating.board.hidden)
            throw new Error('Expected a revealed board');
        expect(spectating.board.board).toEqual(room.spectatorObfuscateBoard());
        expect(spectating.board.board[4][3].revealed).toBe(true);

        room.setPlayerSpectating(player, false);
        const playing = boardMessages(connection).at(-1)!;
        expect(playing.connectedPlayer?.teamId).toBe(player.teamId);
        if (playing.board.hidden) throw new Error('Expected a revealed board');
        expect(playing.board.board).toEqual(player.getBoardView());
        expect(playing.board.board[4][3].revealed).toBe(false);
        const count = boardMessages(connection).length;
        expect(room.setPlayerSpectating(player, false)).toBe(false);
        expect(boardMessages(connection)).toHaveLength(count);
    });

    it('preserves the reveal gate across membership changes, reveals, and resets', () => {
        const room = createRoom(true, true);
        const connection = openSocket();
        joinRoom(room, joinAction('Alice'), auth('alice'), connection);
        joinRoom(room, joinAction('Bob'), auth('bob'), openSocket());
        const player = room.getPlayerById('alice')!;
        room.handleJoinTeam(
            {
                action: 'joinTeam',
                payload: { teamId: room.getTeamForPlayer('bob')!.id },
            },
            auth('alice'),
        );
        expect(boardMessages(connection).at(-1)!.board).toEqual({
            hidden: true,
            width: 5,
            height: 5,
        });

        room.revealCardForPlayer(player);
        room.setPlayerSpectating(player, true);
        expect(boardMessages(connection).at(-1)!.board.hidden).toBe(false);
        const reconnect = joinRoom(
            room,
            joinAction('Alice'),
            { ...auth('alice'), uuid: 'reconnect' },
            openSocket(),
        );
        expect(reconnect.action).toBe('connected');
        if (reconnect.action !== 'connected')
            throw new Error('Expected connection');
        expect(reconnect.board.hidden).toBe(false);

        room.sendSyncBoard();
        room.setPlayerSpectating(player, false);
        expect(boardMessages(connection).at(-1)!.board).toEqual({
            hidden: true,
            width: 5,
            height: 5,
        });
    });

    it('keeps the full board visible in solo rooms without exploration', () => {
        const room = createRoom();
        const connection = openSocket();
        joinRoom(room, joinAction('Alice'), auth('alice'), connection);
        const player = room.getPlayerById('alice')!;
        room.setPlayerSpectating(player, true);
        room.setPlayerSpectating(player, false);
        const message = boardMessages(connection).at(-1)!;
        expect(message.board.hidden).toBe(false);
        if (!message.board.hidden)
            expect(message.board.board).toEqual(room.board);
    });
    it('preserves other players reveal gates when a membership change disbands a marked team', () => {
        const room = createRoom(true, true);
        const alice = openSocket();
        const bob = openSocket();
        const carol = openSocket();
        joinRoom(room, joinAction('Alice'), auth('alice'), alice);
        joinRoom(room, joinAction('Bob'), auth('bob'), bob);
        joinRoom(room, joinAction('Carol'), auth('carol'), carol);
        room.revealCardForPlayer(room.getPlayerById('alice')!);
        room.revealCardForPlayer(room.getPlayerById('bob')!);
        room.handleMark(
            { action: 'mark', payload: { row: 0, col: 0 } },
            auth('alice'),
        );

        room.setPlayerSpectating(room.getPlayerById('alice')!, true);

        expect(boardMessages(alice).at(-1)!.board.hidden).toBe(false);
        expect(boardMessages(bob).at(-1)!.board.hidden).toBe(false);
        expect(boardMessages(carol).at(-1)!.board.hidden).toBe(true);
    });

    it('keeps a refreshing player on their team instead of creating a new one', () => {
        const room = createRoom(true);
        const aliceSocket = socket();
        joinRoom(room, joinAction('Alice'), auth('alice'), aliceSocket);
        joinRoom(room, joinAction('Bob'), auth('bob'), socket());
        const team = room.getTeamForPlayer('alice')!;
        room.handleJoinTeam(
            {
                action: 'joinTeam',
                payload: { teamId: team.id },
            } as JoinTeamAction,
            auth('bob'),
        );
        room.handleMark(
            { action: 'mark', payload: { row: 0, col: 0 } } as MarkAction,
            auth('alice'),
        );

        // a page refresh drops the old socket, then joins again with the same
        // player id on a new socket
        room.handleSocketClose(aliceSocket);
        expect(room.getPlayerById('alice')?.showInRoom()).toBe(false);
        joinRoom(room, joinAction('Alice'), auth('alice'), socket());

        expect(room.teams.size).toBe(1);
        expect(room.getTeamForPlayer('alice')).toBe(team);
        expect(room.getPlayerById('alice')?.teamId).toBe(team.id);
        expect(team.players.has('bob')).toBe(true);
        expect(room.board[0][0].completedTeams).toEqual([team.id]);
        expect(team.hasMarked(0, 0)).toBe(true);
    });

    it('keeps a refreshing solo player on their team and keeps their marks', () => {
        const room = createRoom(true);
        const aliceSocket = socket();
        joinRoom(room, joinAction('Alice'), auth('alice'), aliceSocket);
        joinRoom(room, joinAction('Bob'), auth('bob'), socket());
        const team = room.getTeamForPlayer('alice')!;
        room.handleMark(
            { action: 'mark', payload: { row: 0, col: 0 } } as MarkAction,
            auth('alice'),
        );

        room.handleSocketClose(aliceSocket);
        joinRoom(room, joinAction('Alice'), auth('alice'), socket());

        expect(room.teams.size).toBe(2);
        expect(room.getTeamForPlayer('alice')).toBe(team);
        expect(room.board[0][0].completedTeams).toEqual([team.id]);
        expect(room.chatHistory).not.toContainEqual(
            expect.objectContaining({
                action: 'team:disbanded',
                team: { name: team.name, color: team.color },
            }),
        );
    });

    it('reports team visibility and closes the room once nobody is connected', () => {
        const room = createRoom(true);
        const close = jest.spyOn(room, 'close').mockImplementation(() => {});
        const aliceSocket = socket();
        const bobSocket = socket();
        joinRoom(room, joinAction('Alice'), auth('alice'), aliceSocket);
        joinRoom(room, joinAction('Bob'), auth('bob', true), bobSocket);
        const team = room.getTeamForPlayer('alice')!;

        room.handleSocketClose(aliceSocket);
        expect(team.showInRoom()).toBe(false);
        expect(team.toClientData().showInRoom).toBe(false);
        expect(close).not.toHaveBeenCalled();

        room.handleSocketClose(bobSocket);
        expect(close).toHaveBeenCalledTimes(1);
    });
});

describe('Room handleJoinTeam', () => {
    afterEach(() => jest.clearAllMocks());

    const joinTeam = (teamId: string | null, teamName?: string) =>
        ({
            action: 'joinTeam',
            payload: { teamId, teamName },
        }) as JoinTeamAction;

    // a player must be listed by exactly the team their teamId points to
    const expectOnTeam = (room: Room, playerId: string, teamId: string) => {
        const player = room.getAllPlayers().find((p) => p.id === playerId);
        expect(player).toHaveProperty('teamId', teamId);
        // expect team to have player
        expect(room.teams.get(teamId)!.players.has(playerId)).toBe(true);
        // expect no other team to have player
        room.teams
            .values()
            .filter((t) => t.id != teamId)
            .forEach((team) => expect(team.players.has(playerId)).toBe(false));
    };

    const setup = () => {
        const room = createRoom(true);
        joinRoom(room, joinAction('Alice'), auth('alice'), socket());
        joinRoom(room, joinAction('Bob'), auth('bob'), socket());
        return {
            room,
            aliceTeam: room.getTeamForPlayer('alice')!,
            bobTeam: room.getTeamForPlayer('bob')!,
        };
    };

    it('moves players between existing and new teams, deleting empty teams', async () => {
        const { room, aliceTeam, bobTeam } = setup();
        const onTeamChanged = jest.fn();
        room.on('player:teamChanged', onTeamChanged);
        const bob = room.getPlayerById('bob')!;
        const previousTeam = bobTeam.toSnapshot();

        room.handleJoinTeam(joinTeam(aliceTeam.id), auth('bob'));
        expect(room.teams.has(bobTeam.id)).toBe(false);
        expectOnTeam(room, 'bob', aliceTeam.id);
        expect(onTeamChanged).toHaveBeenCalledWith(
            {
                player: bob.toSnapshot(),
                newTeam: aliceTeam.toSnapshot(),
                oldTeam: previousTeam,
            },
            expect.any(Date),
        );
        await flushPersistence();
        expect(createRoomEvent).toHaveBeenCalledWith(
            room.id,
            {
                event: 'player:teamChanged',
                payload: {
                    player: bob.toSnapshot(),
                    newTeam: aliceTeam.toSnapshot(),
                    oldTeam: previousTeam,
                },
            },
            expect.any(Date),
        );

        const result = room.handleJoinTeam(joinTeam(null, 'New'), auth('bob'));
        expect(result.action).toBe('joinedTeam');
        const newTeam = room.getTeamForPlayer('bob')!;
        expect(newTeam.id).not.toBe(aliceTeam.id);
        expect(newTeam.name).toBe('New');
        expect(room.teams.size).toBe(2);
        expectOnTeam(room, 'alice', aliceTeam.id);
        expectOnTeam(room, 'bob', newTeam.id);
    });

    it('renames the current team without changing membership', async () => {
        const { room, aliceTeam } = setup();
        const onTeamRenamed = jest.fn();
        room.on('team:renamed', onTeamRenamed);
        const alice = room.getPlayerById('alice')!;
        const oldName = aliceTeam.name;

        const result = room.handleJoinTeam(
            joinTeam(aliceTeam.id, 'Renamed'),
            auth('alice'),
        );
        expect(result).toEqual({
            action: 'updatedTeam',
            team: aliceTeam.toClientData(),
        });
        expect(aliceTeam.name).toBe('Renamed');
        expect(room.teams.size).toBe(2);
        expectOnTeam(room, 'alice', aliceTeam.id);
        expect(onTeamRenamed).toHaveBeenCalledWith(
            {
                player: alice.toSnapshot(),
                team: aliceTeam.toSnapshot(),
                oldName,
            },
            expect.any(Date),
        );
        await flushPersistence();
        expect(createRoomEvent).toHaveBeenCalledWith(
            room.id,
            {
                event: 'team:renamed',
                payload: {
                    player: alice.toSnapshot(),
                    team: aliceTeam.toSnapshot(),
                    oldName: oldName,
                },
            },
            expect.any(Date),
        );
    });

    it('rejects unknown teams and players without changing membership', () => {
        const { room, aliceTeam } = setup();

        // team does not exist
        expect(room.handleJoinTeam(joinTeam('missing'), auth('alice'))).toEqual(
            { action: 'unauthorized' },
        );
        // player does not exist
        expect(room.handleJoinTeam(joinTeam(null), auth('nobody'))).toEqual({
            action: 'unauthorized',
        });
        expect(room.teams.size).toBe(2);
        expectOnTeam(room, 'alice', aliceTeam.id);
    });

    it('moves a spectator onto a team', () => {
        const { room, aliceTeam } = setup();
        joinRoom(room, joinAction('Carol'), auth('carol', true), socket());

        room.handleJoinTeam(joinTeam(aliceTeam.id), auth('carol'));
        expect(room.spectators.has('carol')).toBe(false);
        expectOnTeam(room, 'carol', aliceTeam.id);
    });
});
