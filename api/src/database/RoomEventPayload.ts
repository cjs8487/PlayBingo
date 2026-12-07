import type { RoomEventName, RoomEventPayloads } from '../core/RoomEvents';

export type RoomEventWrite<Event extends RoomEventName = RoomEventName> = {
    [Name in Event]: {
        event: Name;
        payload: RoomEventPayloads[Name];
    };
}[Event];
