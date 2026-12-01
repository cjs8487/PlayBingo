'use client';
import RoomCreateForm from '@/components/RoomCreateForm';
import { createRoom } from '@/lib/Rooms';
import { alertError } from '@/lib/Utils';
import { ArrowDropDown } from '@mui/icons-material';
import {
    Button,
    Dialog,
    DialogContent,
    DialogTitle,
    Menu,
    MenuItem,
} from '@mui/material';
import type { Variant } from '@playbingo/types';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import { toast } from 'react-toastify';
import { useCopyToClipboard } from 'react-use';
import { defaultBoardSize, getBoardSizes } from './BoardSizes';

const roomAdjectives = [
    'Bright',
    'Curious',
    'Daring',
    'Gentle',
    'Lucky',
    'Merry',
    'Quiet',
    'Sleepy',
    'Swift',
    'Wandering',
];
const animals = [
    'Albatross',
    'Badger',
    'Capybara',
    'Dolphin',
    'Fox',
    'Gecko',
    'Hedgehog',
    'Koala',
    'Lynx',
    'Otter',
    'Panda',
    'Quokka',
    'Raccoon',
    'Seal',
    'Tapir',
    'Wombat',
];
const passwordCharacters =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function pickRandom(pool: readonly string[] | string) {
    return pool[Math.floor(Math.random() * pool.length)];
}

function RoomPasswordToast({
    password,
    closeToast,
}: {
    password: string;
    closeToast: () => void;
}) {
    const [copyState, copyToClipboard] = useCopyToClipboard();

    useEffect(() => {
        if (copyState.error || !copyState.noUserInteraction) {
            alertError('Unable to copy the room password.');
        } else if (copyState.value !== undefined) {
            closeToast();
        }
    }, [closeToast, copyState]);

    return (
        <Button
            fullWidth
            color="inherit"
            sx={{
                justifyContent: 'space-between',
                textTransform: 'none',
            }}
            onClick={() => copyToClipboard(password)}
        >
            <span>Room password: {password}</span>
            <span>Copy</span>
        </Button>
    );
}

interface Props {
    slug: string;
    variants: Variant[];
}

export default function CreateRoomButton({ slug, variants }: Props) {
    const router = useRouter();
    const buttonId = useId();
    const menuId = useId();
    const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
    const [showSettings, setShowSettings] = useState(false);
    const [creatingRoom, setCreatingRoom] = useState(false);

    async function quickCreateRoom(variant?: string) {
        setAnchorEl(null);
        setCreatingRoom(true);
        try {
            const options = await getBoardSizes(slug, variant);
            const boardSize = options.customLayout
                ? undefined
                : defaultBoardSize(options);
            if (!options.customLayout && boardSize === undefined) {
                throw new Error('No board sizes are available.');
            }
            const name = `${pickRandom(roomAdjectives)} ${pickRandom(animals)}`;
            const nickname = `Anonymous ${pickRandom(animals)}`;
            const password = Array.from({ length: 12 }, () =>
                pickRandom(passwordCharacters),
            ).join('');
            const roomSlug = await createRoom({
                name,
                nickname,
                password,
                game: slug,
                variant,
                boardSize,
                mode: 'LINES',
                lineCount: 1,
            });
            toast.info(
                ({ closeToast }) => (
                    <RoomPasswordToast
                        password={password}
                        closeToast={closeToast}
                    />
                ),
                {
                    autoClose: false,
                    closeOnClick: false,
                    draggable: false,
                    icon: false,
                },
            );
            router.push(`/rooms/${roomSlug}`);
        } catch (error) {
            alertError(
                `Unable to create room - ${error instanceof Error ? error.message : error}`,
            );
            setCreatingRoom(false);
        }
    }

    const menuOpen = !!anchorEl;

    return (
        <>
            <Button
                variant="outlined"
                sx={{ width: '100%', px: 0 }}
                onClick={(event) => setAnchorEl(event.currentTarget)}
                loading={creatingRoom}
                endIcon={<ArrowDropDown />}
                id={buttonId}
                aria-controls={menuOpen ? menuId : undefined}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
            >
                Create Room
            </Button>
            <Menu
                id={menuId}
                anchorEl={anchorEl}
                open={menuOpen}
                onClose={() => setAnchorEl(null)}
                slotProps={{ list: { 'aria-labelledby': buttonId } }}
            >
                <MenuItem
                    onClick={() => {
                        setAnchorEl(null);
                        setShowSettings(true);
                    }}
                >
                    Choose Settings
                </MenuItem>
                <MenuItem onClick={() => void quickCreateRoom()}>
                    Normal
                </MenuItem>
                {variants.map((variant) => (
                    <MenuItem
                        key={variant.id}
                        onClick={() => void quickCreateRoom(variant.id)}
                    >
                        {variant.name}
                    </MenuItem>
                ))}
            </Menu>
            <Dialog open={showSettings} onClose={() => setShowSettings(false)}>
                <DialogTitle>Create a Room</DialogTitle>
                <DialogContent>
                    <RoomCreateForm game={slug} />
                </DialogContent>
            </Dialog>
        </>
    );
}
