import { BingoMode, Prisma } from '@prisma/client';
import type Player from '../core/Player';
import type { RoomEventName } from '../core/RoomEvents';
import type { TeamSnapshot } from '../core/Team';
import { prisma } from './Database';
import type { RoomEventWrite } from './RoomEventPayload';

export const createRoom = (
    slug: string,
    name: string,
    game: string,
    isPrivate: boolean,
    password: string,
    hideCard: boolean,
    bingoMode: BingoMode,
    lineCount: number = 1,
    variant?: string,
    explorationStart?: string,
    seed?: number,
    boardWidth: number = 5,
    boardHeight: number = 5,
    teamsEnabled: boolean = false,
) => {
    return prisma.room.create({
        data: {
            slug,
            name,
            private: isPrivate,
            game: { connect: { id: game } },
            password,
            hideCard,
            bingoMode,
            lineCount,
            variant: variant ? { connect: { id: variant } } : undefined,
            exploration: !!explorationStart,
            explorationStart,
            seed,
            boardWidth,
            boardHeight,
            teamsEnabled,
        },
    });
};

export function createRoomEvent<Event extends RoomEventName>(
    roomId: string,
    change: RoomEventWrite<Event>,
    timestamp: Date,
) {
    const data: Prisma.RoomEventUncheckedCreateInput = {
        roomId,
        event: change.event,
        payload: change.payload ?? {},
        timestamp,
    };
    return prisma.roomEvent.create({ data });
}

export async function persistRoomOperations(
    operations: Prisma.PrismaPromise<unknown>[],
): Promise<void> {
    await prisma.$transaction(operations);
}

export const updateRoom = (roomId: string, data: Prisma.RoomUpdateInput) =>
    prisma.room.update({ where: { id: roomId }, data });

export const createUpdatePlayer = (room: string, player: Player) => {
    const data = {
        nickname: player.nickname,
        userId: player.userId ?? null,
        teamId: player.teamId ?? null,
        spectator: !player.teamId,
        monitor: player.monitor,
        finishedAt: player.finishedAt ?? null,
    };
    return prisma.player.upsert({
        where: { key_roomId: { key: player.id, roomId: room } },
        create: { ...data, key: player.id, roomId: room },
        update: data,
    });
};

export const createUpdateTeam = (room: string, team: TeamSnapshot) => {
    return prisma.team.upsert({
        where: { id_roomId: { id: team.id, roomId: room } },
        create: {
            // the in memory id is the source of truth so that players can be
            // connected to their team by id
            id: team.id,
            key: team.id,
            name: team.name,
            color: team.color,
            room: { connect: { id: room } },
        },
        update: {
            name: team.name,
            color: team.color,
        },
    });
};

export const setRoomBoard = (
    room: string,
    board: string[],
    boardWidth: number,
    boardHeight: number,
    seed: number,
) => updateRoom(room, { board, boardWidth, boardHeight, seed });

export const clearTeamPlayerFinishes = (roomId: string) =>
    prisma.player.updateMany({
        where: { roomId, teamId: { not: null }, finishedAt: { not: null } },
        data: { finishedAt: null },
    });

export const getFullRoomList = () => {
    return prisma.room.findMany({ include: { game: true } });
};

export const getAllRooms = () => {
    return prisma.room.findMany({ include: { history: true } });
};

export const getRoomFromSlug = (slug: string) => {
    return prisma.room.findUnique({
        where: { slug },
        include: {
            history: { orderBy: { sequence: 'asc' } },
            game: true,
            players: true,
            teams: true,
        },
    });
};
