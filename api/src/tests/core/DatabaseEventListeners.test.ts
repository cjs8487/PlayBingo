import { BingoMode } from '@prisma/client';
import { mock } from 'jest-mock-extended';
import {
    shutdownRoomDatabaseListeners,
    subscribe,
    unsubscribe,
} from '../../core/DatabaseEventListeners';
import Player from '../../core/Player';
import Room, { BoardGenerationMode } from '../../core/Room';
import {
    addChatAction,
    setRoomBoard,
    updateTeamsEnabled,
} from '../../database/Rooms';

import { useTypedRandom } from '../../database/games/Games';
import { getCategories } from '../../database/games/GoalCategories';
import { goalsForGameFull } from '../../database/games/Goals';

jest.mock('../../database/Rooms');
jest.mock('../../database/games/Games');
jest.mock('../../database/games/GoalCategories');
jest.mock('../../database/games/Goals');

describe('DatabaseEventListeners', () => {
    let room: Room;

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
        jest.clearAllMocks();
    });

    it('loads generation inputs and persists the generated board', async () => {
        const goals = Array.from({ length: 25 }, (_, index) =>
            mock<Awaited<ReturnType<typeof goalsForGameFull>>[number]>({
                id: `goal-${index}`,
            }),
        );
        const goalIds = goals.map((goal) => goal.id);
        jest.mocked(goalsForGameFull).mockResolvedValueOnce(goals);
        jest.mocked(getCategories).mockResolvedValueOnce([]);
        jest.mocked(useTypedRandom).mockResolvedValueOnce(false);

        await room.generateBoard({ mode: BoardGenerationMode.RANDOM, seed: 1 });
        await shutdownRoomDatabaseListeners();

        expect(goalsForGameFull).toHaveBeenCalledWith(room.gameSlug);
        expect(room.board).toHaveLength(5);
        const boardGoalIds = room.board.flat().map((cell) => cell.goal.id);
        expect(boardGoalIds).toHaveLength(25);
        expect(boardGoalIds).toEqual(expect.arrayContaining(goalIds));
        expect(setRoomBoard).toHaveBeenCalledWith(
            room.id,
            boardGoalIds,
            5,
            5,
            expect.any(Date),
        );
    });

    it('keeps board, action, and state writes in order after a failed write', async () => {
        const player = new Player(room, 'alice', 'Alice', false);

        let rejectBoard!: (error: Error) => void;
        jest.mocked(setRoomBoard).mockImplementationOnce(
            () =>
                new Promise<void>((_resolve, reject) => {
                    rejectBoard = reject;
                }),
        );
        const logError = jest
            .spyOn(room, 'logError')
            .mockImplementation(() => {});

        room.emit('board:regenerated', room.board, room.lastGenerationMode);
        const onDrained = jest.fn();
        const drain = shutdownRoomDatabaseListeners().then(onDrained);
        room.emit('chat:playerMessage', player, 'hello');
        unsubscribe(room.id);
        subscribe(room);
        room.emit('room:teamsEnabledChanged', true);

        try {
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(setRoomBoard).toHaveBeenCalledTimes(1);
            expect(addChatAction).not.toHaveBeenCalled();
            expect(updateTeamsEnabled).not.toHaveBeenCalled();
            expect(onDrained).not.toHaveBeenCalled();
        } finally {
            rejectBoard(new Error('board write failed'));
            await drain;
        }
        expect(onDrained).toHaveBeenCalledTimes(1);
        expect(room.listenerCount('room:teamsEnabledChanged')).toBe(0);
        expect(addChatAction).toHaveBeenCalledTimes(1);
        expect(updateTeamsEnabled).toHaveBeenCalledTimes(1);
        expect(
            jest.mocked(addChatAction).mock.invocationCallOrder[0],
        ).toBeLessThan(
            jest.mocked(updateTeamsEnabled).mock.invocationCallOrder[0],
        );
        expect(logError).toHaveBeenCalledWith(
            expect.stringContaining('board write failed'),
        );
    });
});
