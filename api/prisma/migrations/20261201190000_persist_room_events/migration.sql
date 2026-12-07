BEGIN;

ALTER TABLE "RoomAction" ALTER COLUMN "action" TYPE TEXT USING (
    CASE "action"::text
        WHEN 'JOIN' THEN 'players:join'
        WHEN 'LEAVE' THEN 'players:leave'
        WHEN 'MARK' THEN 'board:goalMarked'
        WHEN 'UNMARK' THEN 'board:goalUnmarked'
        WHEN 'CHAT' THEN 'chat:playerMessage'
        WHEN 'CHANGECOLOR' THEN 'team:colorChanged'
        WHEN 'NEWCARD' THEN 'board:regenerated'
        ELSE "action"::text
    END
);

DROP TYPE "RoomActionType";


-- Preserve the legacy order and give new events a stable insertion order.
ALTER TABLE "RoomAction" ADD COLUMN "sequence" BIGSERIAL NOT NULL;

WITH ordered_history AS (
    SELECT "id", row_number() OVER (ORDER BY "timestamp", "id") AS position
    FROM "RoomAction"
)
UPDATE "RoomAction" AS event
SET "sequence" = ordered_history.position
FROM ordered_history
WHERE event."id" = ordered_history."id";

CREATE INDEX "RoomAction_roomId_sequence_idx" ON "RoomAction"("roomId", "sequence");

COMMIT;
