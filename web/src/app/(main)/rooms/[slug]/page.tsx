'use client';
import Board from '@/components/board/Board';
import RoomChat from '@/components/room/RoomChat';
import RoomInfo from '@/components/room/RoomInfo';
import RoomLogin from '@/components/room/RoomLogin';
import TimerControls from '@/components/room/timer/TimerControls';
import TimingMethodSelector from '@/components/room/timer/TimingMethodSelector';
import { ConnectionStatus, useRoomContext } from '@/context/RoomContext';
import { Box, Dialog, DialogContent, Paper, Typography } from '@mui/material';
import PlayerList from '../../../../components/room/PlayerList';
import RoomHeader from '../../../../components/room/RoomHeader';
import SettingsPanel from '../../../../components/room/SettingsPanel';

export default function Room() {
    const { connectionStatus, roomData } = useRoomContext();

    let showLogin = false;
    if (
        connectionStatus === ConnectionStatus.UNINITIALIZED ||
        connectionStatus === ConnectionStatus.UNAUTHORIZED
    ) {
        showLogin = true;
    }

    // something went wrong attempting to connect to the server, show the login
    // page which when submitted will restart the connection process, or show an
    // adequate error message on failure
    if (connectionStatus === ConnectionStatus.CLOSED && !roomData) {
        showLogin = true;
    }

    return (
        <>
            <RoomHeader />
            <Box sx={{ width: '100%', height: '100%', maxHeight: '100%' }}>
                <Box
                    sx={{
                        display: { xs: 'flex', sm: 'none' },
                        width: '100%',
                        height: '100%',
                        overflowY: 'auto',
                        flexDirection: 'column',
                        rowGap: 1.5,
                        p: 1,
                    }}
                >
                    <RoomXs />
                </Box>
                <Box
                    sx={{
                        display: {
                            xs: 'none',
                            sm: 'flex',
                            md: 'none',
                        },
                        width: '100%',
                        height: '100%',
                        overflowY: 'auto',
                        flexDirection: 'column',
                        rowGap: 1.5,
                        p: 1,
                    }}
                >
                    <RoomSm />
                </Box>
                <Box
                    sx={{
                        display: {
                            xs: 'none',
                            md: 'flex',
                            lg: 'none',
                        },
                        width: '100%',
                        height: '100%',
                        overflowY: 'auto',
                        flexDirection: 'column',
                        rowGap: 1.5,
                        p: 1,
                    }}
                >
                    <RoomMd />
                </Box>
                <Box
                    sx={{
                        display: {
                            xs: 'none',
                            lg: 'flex',
                            xl: 'none',
                        },
                        width: '100%',
                        height: '100%',
                        overflowY: 'auto',
                        columnGap: 1,
                        p: 1,
                    }}
                >
                    <RoomLg />
                </Box>
                <Box
                    sx={{
                        display: { xs: 'none', xl: 'flex' },
                        width: '100%',
                        height: '100%',
                        overflowY: 'auto',
                        columnGap: 1,
                    }}
                >
                    <RoomXl />
                </Box>
            </Box>
            <Dialog open={showLogin}>
                <DialogContent>
                    <RoomLogin />
                </DialogContent>
            </Dialog>
        </>
    );
}

/**
 * Board container for the stacked (xs/sm) layouts, where the rest of the room
 * UI follows below the board. The container takes the board's own aspect ratio
 * so no empty space is left around it, but never grows taller than the visible
 * area below the header, so the entire board is always on screen without
 * zooming. (`100%` can't be used here: the page's grid row grows with its
 * content, so it is not bound to the viewport.)
 */
function StackedBoard() {
    const { board } = useRoomContext();
    return (
        <Box
            sx={{
                position: 'relative',
                width: '100%',
                aspectRatio: `${board.width} / ${board.height}`,
                // viewport minus header minus the surrounding page padding
                maxHeight: 'calc(100dvh - var(--header-height, 64px) - 16px)',
                mb: 1,
            }}
            className="board-wrapper"
        >
            <Board />
        </Box>
    );
}

function RoomXs() {
    return (
        <Box
            sx={{
                width: '100%',
                height: '100%',
                overflowY: 'auto',
            }}
        >
            <StackedBoard />
            <Paper sx={{ p: 1.5, mb: 1 }}>
                <RoomInfo />
                <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                <PlayerList />
                <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                <SettingsPanel />
                <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                <Box>
                    <Typography variant="h6">Timer Controls</Typography>
                    <TimingMethodSelector />
                    <TimerControls />
                </Box>
                <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
            </Paper>
            <Box
                sx={{
                    position: 'relative',
                    height: '100%',
                }}
                className="relative h-full"
            >
                <RoomChat />
            </Box>
        </Box>
    );
}

function RoomSm() {
    return (
        <Box
            sx={{
                width: '100%',
                height: '100%',
                overflowY: 'auto',
            }}
        >
            <StackedBoard />
            <Box sx={{ display: 'flex', height: '100%', gap: 1 }}>
                <Paper sx={{ p: 1.5, width: '50%' }}>
                    <RoomInfo />
                    <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                    <PlayerList />
                    <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                    <SettingsPanel />
                    <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                    <Box>
                        <Typography variant="h6">Timer Controls</Typography>
                        <TimingMethodSelector />
                        <TimerControls />
                    </Box>
                    <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                </Paper>
                <Box
                    sx={{
                        position: 'relative',
                        height: '100%',
                        flexGrow: 1,
                        width: '50%',
                    }}
                    className="relative h-full"
                >
                    <RoomChat />
                </Box>
            </Box>
        </Box>
    );
}

function RoomMd() {
    return (
        <Box
            sx={{
                width: '100%',
                height: '100%',
                overflow: 'hidden',
                display: 'grid',
                gridTemplateColumns: '1fr 350px',
                gridTemplateRows: 'auto',
            }}
        >
            <Box
                sx={{ position: 'relative', height: '100%' }}
                className="board-wrapper"
            >
                <Board />
            </Box>
            <Paper
                sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    p: 1.5,
                    overflowY: 'auto',
                }}
            >
                <RoomInfo />
                <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                <PlayerList />
                <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                <SettingsPanel />
                <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                <Box>
                    <Typography variant="h6">Timer Controls</Typography>
                    <TimingMethodSelector />
                    <TimerControls />
                </Box>
                <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                <Box sx={{ position: 'relative', flex: '1 0 200px' }}>
                    <RoomChat />
                </Box>
            </Paper>
        </Box>
    );
}

function RoomLg() {
    return (
        <Box
            sx={{
                width: '100%',
                height: '100%',
                overflow: 'hidden',
                display: 'grid',
                gridTemplateColumns: '300px 1fr 300px',
                gridTemplateRows: 'auto',
            }}
        >
            <Paper sx={{ p: 1.5, overflowY: 'auto' }}>
                <RoomInfo />
                <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                <Box
                    sx={{
                        maxHeight: 250,
                        overflowY: 'auto',
                        width: '100%',
                        pr: 1,
                        pt: 1,
                    }}
                >
                    <PlayerList />
                </Box>
                <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                <SettingsPanel />
                <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                <Box>
                    <Typography variant="h6">Timer Controls</Typography>
                    <TimingMethodSelector />
                    <TimerControls />
                </Box>
            </Paper>
            <Box
                sx={{ position: 'relative', height: '100%' }}
                className="board-wrapper"
            >
                <Board />
            </Box>
            <Box
                sx={{ position: 'relative', height: '100%' }}
                className="relative h-full"
            >
                <RoomChat />
            </Box>
        </Box>
    );
}

function RoomXl() {
    const { roomData } = useRoomContext();
    if (!roomData) {
        return null;
    }
    return (
        <Box
            sx={{
                width: '100%',
                height: '100%',
                overflow: 'hidden',
                display: 'grid',
                gridTemplateColumns: '300px 1fr 300px',
                gridTemplateRows: 'auto',
            }}
        >
            <Paper sx={{ p: 1.5, overflowY: 'auto' }}>
                <RoomInfo />
                <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                <Box
                    sx={{
                        maxHeight: 250,
                        overflowY: 'auto',
                        width: '100%',
                        pr: 1,
                        pt: 1,
                    }}
                >
                    <PlayerList />
                </Box>
                <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                <SettingsPanel />
                <Box sx={{ my: 2, border: 1, borderColor: 'divider' }} />
                <Box>
                    <Typography variant="h6">Timer Controls</Typography>
                    <TimingMethodSelector />
                    <TimerControls />
                </Box>
            </Paper>
            <Box
                sx={{ position: 'relative', height: '100%' }}
                className="board-wrapper"
            >
                <Board />
            </Box>
            <Box
                sx={{ position: 'relative', height: '100%' }}
                className="relative h-full"
            >
                <RoomChat />
            </Box>
        </Box>
    );
}
