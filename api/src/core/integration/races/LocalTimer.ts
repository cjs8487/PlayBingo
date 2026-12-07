import { RaceStatusConnected } from '@playbingo/types';
import { RaceHandler as RaceHandlers } from '@prisma/client';
import Player from '../../Player';
import Room from '../../Room';
import RaceHandler from './RaceHandler';

export default class LocalTimer implements RaceHandler {
    startedAt?: string;
    finishedAt?: string;
    room: Room;

    constructor(room: Room) {
        this.room = room;
    }

    key() {
        return RaceHandlers.LOCAL;
    }

    connect(_url: string): void {}

    disconnect(): void {}

    async joinPlayer(_player: Player): Promise<boolean> {
        return true;
    }

    async leavePlayer(_player: Player): Promise<boolean> {
        return true;
    }

    async readyPlayer(_player: Player): Promise<boolean> {
        return true;
    }

    async unreadyPlayer(_player: Player): Promise<boolean> {
        return true;
    }

    async refresh(): Promise<void> {}

    getPlayer(
        player: Player,
    ): Omit<RaceStatusConnected, 'connected'> | undefined {
        return {
            username: player.id,
            finishTime: player.finishedAt,
        };
    }

    getStartTime(): string | undefined {
        return this.startedAt;
    }

    getEndTime(): string | undefined {
        return this.finishedAt;
    }

    resetTimer(): void {
        const clockChanged =
            this.startedAt !== undefined || this.finishedAt !== undefined;
        this.startedAt = undefined;
        this.finishedAt = undefined;

        const playersWithFinishTimes = this.room
            .getAllPlayers()
            .filter((player) => player.finishedAt !== undefined);
        playersWithFinishTimes.forEach((player) => {
            this.setPlayerFinishedAt(player, undefined);
        });
        if (clockChanged || playersWithFinishTimes.length > 0) {
            this.room.emit('timer:reset');
        }
    }

    startTimer(): void {
        if (this.startedAt) return;
        this.startedAt = new Date().toISOString();
        this.room.revealCardForAllPlayers();
        this.room.emit('timer:started', { startTime: this.startedAt });
    }

    private setPlayerFinishedAt(
        player: Player,
        finishedAt: string | undefined,
    ) {
        if (player.finishedAt === finishedAt) return;
        player.finishedAt = finishedAt;
        this.room.emit('player:finishTimeUpdated', {
            player: player.toSnapshot(),
            finishTime: finishedAt ?? null,
        });
    }

    async playerFinished(player: Player): Promise<void> {
        this.setPlayerFinishedAt(player, new Date().toISOString());
    }

    async playerUnfinshed(player: Player): Promise<void> {
        this.setPlayerFinishedAt(player, undefined);
    }

    async allPlayersFinished(): Promise<void> {
        this.finishedAt = new Date().toISOString();
        this.room.emit('timer:stopped', { finishTime: this.finishedAt });
    }

    async allPlayersNotFinished(): Promise<void> {
        if (this.finishedAt === undefined) return;
        this.finishedAt = undefined;
        this.room.emit('timer:continued');
    }
}
