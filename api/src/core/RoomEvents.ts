import type { Cell, RevealedCell } from '@playbingo/types';
import type { RaceHandler } from '@prisma/client';
import type { PlayerSnapshot } from './Player';
import type { BoardGenerationOptions } from './Room';
import type { TeamSnapshot } from './Team';

export type RoomEventPayloads = {
    'team:created': { team: TeamSnapshot; player: PlayerSnapshot };
    'team:disbanded': { team: TeamSnapshot };
    'team:renamed': {
        player: PlayerSnapshot;
        team: TeamSnapshot;
        oldName: string;
    };
    'team:colorChanged': {
        team: TeamSnapshot;
        player: PlayerSnapshot;
        newColor: string;
        oldColor: string;
    };
    'team:goalProgressChanged': {
        team: TeamSnapshot;
        oldProgress: number;
        newProgress: number;
    };
    'team:finished': { team: TeamSnapshot };
    'team:unfinished': { team: TeamSnapshot };
    'player:teamChanged': {
        player: PlayerSnapshot;
        newTeam: TeamSnapshot | null;
        oldTeam: TeamSnapshot | null;
    };
    'race:handlerChanged': { handler: RaceHandler };
    'room:teamsEnabledChanged': { enabled: boolean };
    'room:inactivityWarning': undefined;
    'room:closing': undefined;
    'room:closed': undefined;
    'players:join': { player: PlayerSnapshot; team: TeamSnapshot | null };
    'players:leave': { player: PlayerSnapshot; team: TeamSnapshot | null };
    'player:finishTimeUpdated': {
        player: PlayerSnapshot;
        finishTime: string | null;
    };
    'chat:playerMessage': { player: PlayerSnapshot; message: string };
    'board:cellUpdate': { cell: Cell; row: number; col: number };
    'board:goalMarked': {
        cell: Cell;
        row: number;
        col: number;
        player: PlayerSnapshot;
        team: TeamSnapshot;
        goalId: string;
        goalText: string;
    };
    'board:goalUnmarked': {
        cell: Cell;
        row: number;
        col: number;
        player: PlayerSnapshot;
        team: TeamSnapshot;
        goalId: string;
        goalText: string;
    };
    'board:regenerated': {
        board: RevealedCell[][];
        options: BoardGenerationOptions;
        seed: number;
    };
    'board:revealed': { player: PlayerSnapshot };
    'timer:started': { startTime: string };
    'timer:stopped': { finishTime: string };
    'timer:continued': undefined;
    'timer:reset': undefined;
    'racetime:connected': { url: string };
    'racetime:disconnected': undefined;
};

export type RoomEventName = keyof RoomEventPayloads;

// Look up the whole union before deciding whether the payload is optional.
export type RoomEventEmitArguments<Event extends RoomEventName> =
    RoomEventPayloads[Event] extends undefined
        ? [payload?: undefined]
        : [payload: RoomEventPayloads[Event]];

export type RoomEventArguments = {
    [Event in RoomEventName]: [
        payload: RoomEventPayloads[Event],
        timestamp: Date,
    ];
};

export type RoomEvents = {
    [Event in RoomEventName]: (...args: RoomEventArguments[Event]) => void;
};
