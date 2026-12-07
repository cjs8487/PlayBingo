import type { Prisma } from '@prisma/client';
import {
    clearTeamPlayerFinishes,
    createRoomEvent,
    createUpdatePlayer,
    createUpdateTeam,
    persistRoomOperations,
    setRoomBoard,
    updateRoom,
} from '../database/Rooms';
import Room from './Room';
import type { RoomEventArguments, RoomEventName } from './RoomEvents';

const roomListeners = new Map<string, () => void>();
const roomQueueTails = new Map<string, Promise<void>>();

/** Drain queued work before detaching the database listeners. */
export async function shutdownRoomDatabaseListeners(): Promise<void> {
    while (roomQueueTails.size > 0) {
        await Promise.all(roomQueueTails.values());
    }
    for (const roomId of roomListeners.keys()) {
        unsubscribe(roomId);
    }
}

export async function waitForRoomWrites(slug: string): Promise<void> {
    while (roomQueueTails.has(slug)) {
        await roomQueueTails.get(slug);
    }
}

export function subscribe(room: Room): void {
    const { id, slug } = room;
    if (roomListeners.has(id)) return;

    const enqueue = (operations: Prisma.PrismaPromise<unknown>[]) => {
        const previous = roomQueueTails.get(slug) ?? Promise.resolve();
        const pending = previous
            .then(() => persistRoomOperations(operations))
            .catch((error) => {
                room.logError(`Failed to persist room event - ${error}`);
            })
            .finally(() => {
                if (roomQueueTails.get(slug) === pending)
                    roomQueueTails.delete(slug);
            });
        roomQueueTails.set(slug, pending);
    };

    const detach: (() => void)[] = [];
    const listen = <Event extends Exclude<RoomEventName, 'room:closed'>>(
        event: Event,
        buildOperations: (
            ...args: RoomEventArguments[Event]
        ) => Prisma.PrismaPromise<unknown>[] = () => [],
    ) => {
        const handler = (...args: RoomEventArguments[Event]) => {
            const [payload, timestamp] = args;
            const operations = buildOperations(...args);
            // Boards and cells can change again before this write reaches the queue.
            const history = createRoomEvent<Event>(
                id,
                structuredClone({ event, payload }),
                timestamp,
            );
            enqueue([...operations, history]);
        };
        // Ensure database writes are the first emitters to avoid race
        // conditions with other emitters that may trigger further events
        room.prependListener(event, handler);
        detach.push(() => room.off(event, handler));
    };

    listen('team:created', (payload) => {
        const player = room.getPlayerById(payload.player.id);
        return [
            createUpdateTeam(id, payload.team),
            ...(player ? [createUpdatePlayer(id, player)] : []),
        ];
    });
    listen('team:disbanded');
    listen('team:renamed', (payload) => [createUpdateTeam(id, payload.team)]);
    listen('team:colorChanged', (payload) => [
        createUpdateTeam(id, payload.team),
    ]);
    listen('team:goalProgressChanged');
    listen('team:finished');
    listen('team:unfinished');
    listen('player:teamChanged', (payload) => {
        const player = room.getPlayerById(payload.player.id);
        return [
            ...(payload.newTeam ? [createUpdateTeam(id, payload.newTeam)] : []),
            ...(player ? [createUpdatePlayer(id, player)] : []),
        ];
    });
    listen('race:handlerChanged', (payload) => [
        updateRoom(id, { raceHandler: payload.handler }),
    ]);
    listen('room:teamsEnabledChanged', (payload) => [
        updateRoom(id, { teamsEnabled: payload.enabled }),
    ]);
    listen('players:join', (payload) => {
        const player = room.getPlayerById(payload.player.id);
        return [
            ...(payload.team ? [createUpdateTeam(id, payload.team)] : []),
            ...(player ? [createUpdatePlayer(id, player)] : []),
        ];
    });
    listen('players:leave');
    listen('player:finishTimeUpdated', (payload) => {
        const player = room.getPlayerById(payload.player.id);
        return [...(player ? [createUpdatePlayer(id, player)] : [])];
    });
    listen('chat:playerMessage');
    listen('board:goalMarked');
    listen('board:goalUnmarked');
    listen('board:regenerated', (payload) => [
        setRoomBoard(
            id,
            payload.board.flat().map(({ goal }) => goal.id),
            payload.board[0].length,
            payload.board.length,
            payload.seed,
        ),
        clearTeamPlayerFinishes(id),
    ]);
    listen('timer:started', (payload) => [
        updateRoom(id, { startedAt: new Date(payload.startTime) }),
    ]);
    listen('timer:stopped', (payload) => [
        updateRoom(id, { finishedAt: new Date(payload.finishTime) }),
    ]);
    listen('timer:continued', () => [updateRoom(id, { finishedAt: null })]);
    listen('timer:reset', () => [
        updateRoom(id, { startedAt: null, finishedAt: null }),
    ]);
    listen('racetime:connected', (payload) => [
        updateRoom(id, { racetimeRoom: payload.url }),
    ]);
    listen('racetime:disconnected', () => [
        updateRoom(id, { racetimeRoom: null }),
    ]);

    const onClosed = () => unsubscribe(id);
    room.prependListener('room:closed', onClosed);
    detach.push(() => room.off('room:closed', onClosed));
    roomListeners.set(id, () => detach.forEach((remove) => remove()));
}

export function unsubscribe(roomId: string): void {
    roomListeners.get(roomId)?.();
    roomListeners.delete(roomId);
}

export function getSubscribedRooms(): string[] {
    return Array.from(roomListeners.keys());
}

export function isSubscribed(roomId: string): boolean {
    return roomListeners.has(roomId);
}
