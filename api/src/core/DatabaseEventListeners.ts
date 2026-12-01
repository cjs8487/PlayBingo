import {
    addChangeColorAction,
    addChatAction,
    addJoinAction,
    addLeaveAction,
    addMarkAction,
    addUnmarkAction,
    connectRoomToRacetime,
    createUpdatePlayer,
    createUpdateTeam,
    disconnectRoomFromRacetime,
    setRoomBoard,
    updateFinishTime,
    updateRaceHandler,
    updateStartTime,
    updateTeamsEnabled,
} from '../database/Rooms';
import Room, { RoomEvents } from './Room';

const roomListeners = new Map<string, () => void>();
const roomQueueTails = new Map<
    string,
    { result: Promise<unknown>; settled: Promise<void> }
>();

function enqueue<T>(room: Room, operation: () => Promise<T>): Promise<T> {
    const roomId = room.id;
    const previous = roomQueueTails.get(roomId)?.settled ?? Promise.resolve();
    const result = previous.then(operation);

    const settle = async () => {
        try {
            await result;
        } catch (error) {
            room.logError(`Failed to process room database event - ${error}`);
        } finally {
            if (roomQueueTails.get(roomId)?.result === result) {
                roomQueueTails.delete(roomId);
            }
        }
    };
    roomQueueTails.set(roomId, { result, settled: settle() });
    return result;
}

/** Drain queued work before detaching the database listeners. */
export async function shutdownRoomDatabaseListeners(): Promise<void> {
    while (roomQueueTails.size > 0) {
        await Promise.all(
            Array.from(roomQueueTails.values(), (entry) => entry.settled),
        );
    }
    for (const roomId of roomListeners.keys()) {
        unsubscribe(roomId);
    }
}

export function subscribe(room: Room): void {
    if (roomListeners.has(room.id)) {
        return;
    }

    const onTeamCreated: RoomEvents['team:created'] = (team, player) => {
        enqueue(room, async () => {
            await createUpdateTeam(room.id, team);
            await createUpdatePlayer(room.id, player);
        });
    };
    const onTeamDisbanded: RoomEvents['team:disbanded'] = (team) => {
        enqueue(room, async () => {
            await createUpdateTeam(room.id, team);
        });
    };

    const onTeamRenamed: RoomEvents['team:renamed'] = (_player, team) => {
        enqueue(room, async () => {
            await createUpdateTeam(room.id, team);
        });
    };

    const onColorChanged: RoomEvents['team:colorChanged'] = (
        team,
        player,
        color,
        oldColor,
        timestamp,
    ) => {
        if (team) {
            enqueue(room, async () => {
                await createUpdateTeam(room.id, team);
                await addChangeColorAction(
                    room.id,
                    player.id,
                    team.id,
                    team.name,
                    oldColor,
                    color,
                    timestamp,
                );
            });
        }
    };

    const onLineCompleted: RoomEvents['team:lineCompleted'] = () => {
        // no-op
    };

    const onTeamFinished: RoomEvents['team:finished'] = (team) => {
        enqueue(room, async () => {
            await createUpdateTeam(room.id, team);
        });
    };

    const onTeamUnfinished: RoomEvents['team:unfinished'] = (team) => {
        enqueue(room, async () => {
            await createUpdateTeam(room.id, team);
        });
    };

    const onPlayerTeamChanged: RoomEvents['player:teamChanged'] = (
        player,
        newTeam,
        oldTeam,
    ) => {
        enqueue(room, async () => {
            if (oldTeam) {
                await createUpdateTeam(room.id, oldTeam);
            }
            if (newTeam) {
                await createUpdateTeam(room.id, newTeam);
            }
            await createUpdatePlayer(room.id, player);
        });
    };

    const onRaceHandlerChanged: RoomEvents['race:handlerChanged'] = (
        handler,
    ) => {
        enqueue(room, async () => {
            await updateRaceHandler(room.id, handler);
        });
    };

    const onTeamsEnabledChanged: RoomEvents['room:teamsEnabledChanged'] = (
        enabled,
    ) => {
        enqueue(room, async () => {
            await updateTeamsEnabled(room.id, enabled);
        });
    };

    const onInactivityWarning: RoomEvents['room:inactivityWarning'] = () => {
        //no-op
    };

    const onRoomClosing: RoomEvents['room:closing'] = () => {
        // no-op
    };

    const onRoomClose: RoomEvents['room:closed'] = () => {
        unsubscribe(room.id);
    };

    const onPlayerJoined: RoomEvents['players:join'] = (
        player,
        team,
        timestamp,
    ) => {
        enqueue(room, async () => {
            if (team) {
                await createUpdateTeam(room.id, team);
            }
            await createUpdatePlayer(room.id, player);
            await addJoinAction(
                room.id,
                player.id,
                player.nickname,
                team?.id,
                timestamp,
            );
        });
    };

    const onPlayerLeave: RoomEvents['players:leave'] = (player, timestamp) => {
        const team = room.getTeamForPlayer(player.id);
        enqueue(room, async () => {
            await addLeaveAction(
                room.id,
                player.id,
                player.nickname,
                team?.id,
                timestamp,
            );
        });
    };

    const onPlayerUpdated: RoomEvents['player:updated'] = (player) => {
        enqueue(room, async () => {
            await createUpdatePlayer(room.id, player);
        });
    };

    const onCellUpdate: RoomEvents['board:cellUpdate'] = () => {
        // no-op
    };

    const onPlayerChat: RoomEvents['chat:playerMessage'] = (
        player,
        message,
        timestamp,
    ) => {
        const { id, nickname } = player;
        enqueue(room, async () => {
            await addChatAction(room.id, id, nickname, message, timestamp);
        });
    };

    const onBoardGoalMarked: RoomEvents['board:goalMarked'] = (
        _cell,
        row,
        col,
        player,
        team,
        timestamp,
    ) => {
        enqueue(room, async () => {
            await addMarkAction(
                room.id,
                player.id,
                team.id,
                row,
                col,
                timestamp,
            );
        });
    };

    const onGoalUnmarked: RoomEvents['board:goalUnmarked'] = (
        _cell,
        row,
        col,
        player,
        team,
        timestamp,
    ) => {
        enqueue(room, () =>
            addUnmarkAction(room.id, player.id, team.id, row, col, timestamp),
        );
    };

    const onBoardRegenerated: RoomEvents['board:regenerated'] = (
        board,
        _options,
        timestamp,
    ) => {
        const goalIds = board.flat().map((cell) => cell.goal.id);
        const { boardWidth, boardHeight } = room;
        enqueue(room, async () => {
            await setRoomBoard(
                room.id,
                goalIds,
                boardWidth,
                boardHeight,
                timestamp,
            );
        });
    };

    const onTimerStarted: RoomEvents['timer:started'] = (startTime) => {
        enqueue(room, async () => {
            await updateStartTime(
                room.id,
                startTime ? new Date(startTime) : null,
            );
        });
    };

    const onTimerStopped: RoomEvents['timer:stopped'] = (finishTime) => {
        enqueue(room, async () => {
            await updateFinishTime(
                room.id,
                finishTime ? new Date(finishTime) : null,
            );
        });
    };

    const onTimerContinued: RoomEvents['timer:continued'] = () => {
        enqueue(room, async () => {
            await updateFinishTime(room.id, null);
        });
    };

    const onTimerReset: RoomEvents['timer:reset'] = () => {
        enqueue(room, async () => {
            await updateStartTime(room.id, null);
            await updateFinishTime(room.id, null);
        });
    };

    const onRacetimeConnected: RoomEvents['racetime:connected'] = (url) => {
        enqueue(room, async () => {
            await connectRoomToRacetime(room.slug, url);
        });
    };

    const onRacetimeDisconnected = () => {
        enqueue(room, async () => {
            await disconnectRoomFromRacetime(room.slug);
        });
    };

    room.on('team:created', onTeamCreated);
    room.on('team:disbanded', onTeamDisbanded);
    room.on('team:renamed', onTeamRenamed);
    room.on('team:colorChanged', onColorChanged);
    room.on('team:lineCompleted', onLineCompleted);
    room.on('team:finished', onTeamFinished);
    room.on('team:unfinished', onTeamUnfinished);
    room.on('player:teamChanged', onPlayerTeamChanged);
    room.on('race:handlerChanged', onRaceHandlerChanged);
    room.on('room:teamsEnabledChanged', onTeamsEnabledChanged);
    room.on('room:inactivityWarning', onInactivityWarning);
    room.on('room:closing', onRoomClosing);
    room.on('room:closing', onRoomClose);
    room.on('players:join', onPlayerJoined);
    room.on('players:leave', onPlayerLeave);
    room.on('player:updated', onPlayerUpdated);
    room.on('chat:playerMessage', onPlayerChat);
    room.on('board:cellUpdate', onCellUpdate);
    room.on('board:goalMarked', onBoardGoalMarked);
    room.on('board:goalUnmarked', onGoalUnmarked);
    room.on('board:regenerated', onBoardRegenerated);
    room.on('timer:started', onTimerStarted);
    room.on('timer:stopped', onTimerStopped);
    room.on('timer:continued', onTimerContinued);
    room.on('timer:reset', onTimerReset);
    room.on('racetime:connected', onRacetimeConnected);
    room.on('racetime:disconnected', onRacetimeDisconnected);
    roomListeners.set(room.id, () => {
        room.off('team:created', onTeamCreated);
        room.off('team:disbanded', onTeamDisbanded);
        room.off('team:renamed', onTeamRenamed);
        room.off('team:colorChanged', onColorChanged);
        room.off('team:lineCompleted', onLineCompleted);
        room.off('team:finished', onTeamFinished);
        room.off('team:unfinished', onTeamUnfinished);
        room.off('player:teamChanged', onPlayerTeamChanged);
        room.off('race:handlerChanged', onRaceHandlerChanged);
        room.off('room:teamsEnabledChanged', onTeamsEnabledChanged);
        room.off('room:inactivityWarning', onInactivityWarning);
        room.off('room:closing', onRoomClosing);
        room.off('room:closing', onRoomClose);
        room.off('players:join', onPlayerJoined);
        room.off('players:leave', onPlayerLeave);
        room.off('player:updated', onPlayerUpdated);
        room.off('chat:playerMessage', onPlayerChat);
        room.off('board:cellUpdate', onCellUpdate);
        room.off('board:goalMarked', onBoardGoalMarked);
        room.off('board:goalUnmarked', onGoalUnmarked);
        room.off('board:regenerated', onBoardRegenerated);
        room.off('timer:started', onTimerStarted);
        room.off('timer:stopped', onTimerStopped);
        room.off('timer:continued', onTimerContinued);
        room.off('timer:reset', onTimerReset);
        room.off('racetime:connected', onRacetimeConnected);
        room.off('racetime:disconnected', onRacetimeDisconnected);
    });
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
