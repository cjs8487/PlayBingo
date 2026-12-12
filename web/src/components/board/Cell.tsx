/* eslint-disable react-hooks/refs */
'use client';
import {
    arrow,
    autoUpdate,
    flip,
    FloatingArrow,
    offset,
    shift,
    useDismiss,
    useFloating,
    useInteractions,
    useRole,
} from '@floating-ui/react';
import { Add, Remove } from '@mui/icons-material';
import Star from '@mui/icons-material/Star';
import {
    Box,
    Chip,
    ClickAwayListener,
    IconButton,
    ListItemIcon,
    ListItemText,
    MenuItem,
    MenuList,
    Paper,
    SxProps,
    Tooltip,
    Typography,
} from '@mui/material';
import { grey } from '@mui/material/colors';
import { Goal } from '@playbingo/types';
import { MouseLeftClickOutline, MouseRightClickOutline } from 'mdi-material-ui';
import Image from 'next/image';
import { MouseEvent, TouchEvent, useCallback, useRef, useState } from 'react';
import { useRoomContext } from '../../context/RoomContext';
import { getMediaForWorkflow } from '../../lib/Utils';
import TextFit from '../TextFit';

const fogSx: SxProps = {
    position: 'absolute',
    inset: 0,
    zIndex: 90,
    background: `
linear-gradient(125deg, rgba(0,0,0,0) 0%, rgba(161, 151, 151, 0.69) 10%, rgba(15, 15, 15, 0.57) 60%, rgba(93, 87, 87, 0.47) 90%, rgba(10,10,20,0.95) 100%),
radial-gradient(circle at 40% 30%, rgba(147, 137, 137, 0.13) 0%, rgba(0,0,0,0) 95%)
`,
    mixBlendMode: 'lighten',
    backdropFilter: 'blur(6px) brightness(0.8)',
    WebkitBackdropFilter: 'blur(6px) brightness(0.8)',
    '::after': {
        content: "''",
        position: 'absolute',
        inset: 0,
        background:
            'radial-gradient(ellipse at center, rgba(105, 105, 105, 0.15) 0%, rgba(0,0,0,0.6) 100%)',
        pointerEvents: 'none',
    },
};

interface BoardCellProps {
    goal?: Goal;
    completedTeams: string[];
    revealed?: boolean;
    onReveal?: () => void;
    row: number;
    col: number;
}

export default function BoardCell({
    goal,
    completedTeams,
    revealed = false,
    onReveal,
    row,
    col,
}: BoardCellProps) {
    const {
        markGoal,
        unmarkGoal,
        starredGoals,
        toggleGoalStar,
        showGoalDetails,
        showCounters,
        connectedPlayer,
        colorMap,
        showImages,
        board,
    } = useRoomContext();

    const [wasRevealed, setWasRevealed] = useState(false);
    const [animating, setAnimating] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    // whether the menu was opened by a long-press, in which case we show the
    // goal details (touch has no hover tooltip) and hide mouse shortcut hints
    const [menuViaTouch, setMenuViaTouch] = useState(false);

    // long-press handling for touch devices
    const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const longPressFired = useRef(false);
    const touchStartPos = useRef<{ x: number; y: number } | null>(null);
    const cancelLongPress = () => {
        if (longPressTimer.current) {
            clearTimeout(longPressTimer.current);
            longPressTimer.current = null;
        }
    };

    const toggleSpace = useCallback(() => {
        if (!connectedPlayer) {
            return;
        }
        if (!connectedPlayer.teamId) {
            return;
        }
        if (!revealed) {
            return;
        }
        if (completedTeams.includes(connectedPlayer.teamId)) {
            unmarkGoal(row, col);
        } else {
            markGoal(row, col);
        }
    }, [
        connectedPlayer,
        revealed,
        completedTeams,
        unmarkGoal,
        row,
        col,
        markGoal,
    ]);

    const arrowRef = useRef<SVGSVGElement>(null);
    const { refs, floatingStyles, context } = useFloating({
        open: menuOpen,
        onOpenChange: setMenuOpen,
        middleware: [
            offset({ mainAxis: 5, alignmentAxis: 4 }),
            flip({
                fallbackPlacements: ['bottom-start', 'top-end', 'top-start'],
            }),
            shift({ padding: 10 }),
            arrow({
                element: arrowRef,
            }),
        ],
        placement: 'bottom-end',
        strategy: 'fixed',
        whileElementsMounted: autoUpdate,
    });
    const role = useRole(context, { role: 'menu' });
    const dismiss = useDismiss(context);

    const { getReferenceProps, getFloatingProps } = useInteractions([
        role,
        dismiss,
    ]);

    // calculations
    const colorPortion = 360 / completedTeams.length;
    const isStarred = starredGoals.includes(row * board.width + col);
    const colors = completedTeams
        .map((teamId) => colorMap[teamId])
        .filter((c) => !!c);

    const [counter, setCounter] = useState(0);
    const updateProgress = useCallback((delta: number) => {
        setCounter((prev) => {
            const next = Math.max(0, prev + delta);
            return next;
        });
    }, []);

    const handleClose = () => {
        setMenuOpen(false);
    };

    const handleListKeyDown = (event: React.KeyboardEvent) => {
        if (event.key === 'Tab') {
            event.preventDefault();
            setMenuOpen(false);
        } else if (event.key === 'Escape') {
            setMenuOpen(false);
        }
    };

    const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
        longPressFired.current = false;
        const touch = e.touches[0];
        touchStartPos.current = { x: touch.clientX, y: touch.clientY };
        cancelLongPress();
        longPressTimer.current = setTimeout(() => {
            longPressTimer.current = null;
            longPressFired.current = true;
            setMenuViaTouch(true);
            setMenuOpen(true);
            navigator.vibrate?.(10);
        }, 500);
    };

    const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
        const start = touchStartPos.current;
        const touch = e.touches[0];
        // a scroll or pinch is not a long-press
        if (
            !start ||
            e.touches.length > 1 ||
            Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10
        ) {
            cancelLongPress();
        }
    };

    const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
        cancelLongPress();
        if (longPressFired.current && e.cancelable) {
            // suppress the emulated mouse events, so releasing a long-press
            // does not also toggle the goal
            e.preventDefault();
        }
    };

    const handleCellClick = (e: MouseEvent<HTMLDivElement>) => {
        setMenuOpen(false);
        setMenuViaTouch(false);

        if (e.button === 0) {
            // left click
            if (e.ctrlKey) {
                if (e.shiftKey) {
                    updateProgress(-1);
                } else {
                    updateProgress(1);
                }
            } else {
                toggleSpace();
            }
        } else if (e.button === 2) {
            // right click
            if (e.ctrlKey) {
                toggleGoalStar(row, col);
            } else {
                setMenuOpen(true);
            }
        }
    };

    if (revealed && !wasRevealed) {
        setWasRevealed(true);
        setAnimating(true);
        setTimeout(() => {
            setAnimating(false);
            if (onReveal) onReveal();
        }, 1000);
    }

    return (
        <>
            <Tooltip
                title={
                    showGoalDetails ? (
                        <>
                            {showImages && goal?.image && (
                                <Box
                                    sx={{
                                        pb: 1,
                                        fontSize: 18,
                                        fontWeight: 'bold',
                                    }}
                                >
                                    {goal?.goal}
                                </Box>
                            )}
                            <Box sx={{ pb: 1.5 }}>{goal?.description}</Box>
                            {goal?.difficulty && (
                                <Box>Difficulty: {goal.difficulty}</Box>
                            )}
                            {goal?.categories && (
                                <Box>
                                    Categories:{' '}
                                    {goal.categories
                                        .map((c) => c.name)
                                        .join(', ')}
                                </Box>
                            )}
                        </>
                    ) : (
                        <>
                            {showImages && goal?.image && (
                                <Box
                                    sx={{
                                        pb: 1,
                                        fontSize: 18,
                                        fontWeight: 'bold',
                                    }}
                                >
                                    {goal?.goal}
                                </Box>
                            )}
                            <Box>{goal?.description}</Box>
                        </>
                    )
                }
                arrow
                slotProps={{
                    popper: {
                        modifiers: [
                            {
                                name: 'offset',
                                options: {
                                    offset: [0, -14],
                                },
                            },
                        ],
                        hidden: menuOpen,
                    },
                }}
                enterDelay={1000}
                // long-press opens the goal menu (with details) instead
                disableTouchListener
            >
                <Box
                    id={`cell-${row}-${col}`}
                    sx={{
                        position: 'relative',
                        aspectRatio: '1 / 1',
                        flexGrow: 1,
                        cursor: revealed ? 'pointer' : 'default',
                        overflow: 'hidden',
                        border: 1,
                        borderColor: 'divider',
                        transition: 'all 0.3s ease',
                        background: (theme) => theme.palette.background.default,
                        // only zoom on real hover; on touch screens :hover
                        // sticks to the last tapped cell
                        '@media (hover: hover)': {
                            ':hover': {
                                zIndex: 100,
                                scale: revealed ? '110%' : '100%',
                            },
                        },
                        // keep long-press from selecting text or opening the
                        // native callout instead of the goal menu
                        WebkitTouchCallout: 'none',
                        userSelect: 'none',
                        display: 'flex',
                        flexDirection: 'column',
                        width: '100%',
                        height: '100%',
                        borderRadius: 1,
                    }}
                    ref={refs.setReference}
                    {...getReferenceProps({
                        onMouseDown: handleCellClick,
                        onTouchStart: handleTouchStart,
                        onTouchMove: handleTouchMove,
                        onTouchEnd: handleTouchEnd,
                        onTouchCancel: cancelLongPress,
                        onContextMenu: (e) => {
                            e.preventDefault();
                        },
                        onWheel: (e) => {
                            updateProgress(e.deltaY < 0 ? +1 : -1);
                        },
                    })}
                >
                    <Box
                        sx={{
                            zIndex: 2,
                            display: 'flex',
                            height: showCounters ? 'calc(100% - 24px)' : '100%',
                            width: '100%',
                            alignItems: 'center',
                            justifyContent: 'center',
                            p: 1,
                        }}
                    >
                        {showImages && goal && goal.image ? (
                            <Box
                                sx={{
                                    position: 'relative',
                                    width: '100%',
                                    height: '100%',
                                }}
                            >
                                <Box
                                    sx={{
                                        p: 2,
                                        width: '100%',
                                        height: '100%',
                                        boxSizing: 'border-box',
                                    }}
                                >
                                    <Box
                                        sx={{
                                            position: 'relative',
                                            width: '100%',
                                            height: '100%',
                                        }}
                                    ></Box>
                                    <Image
                                        src={getMediaForWorkflow(
                                            'goalImage',
                                            goal.image.mediaFile,
                                        )}
                                        alt=""
                                        fill
                                        style={{
                                            objectFit: 'contain',
                                        }}
                                    />
                                    {goal.secondaryImage && (
                                        <Image
                                            src={getMediaForWorkflow(
                                                'goalImage',
                                                goal.secondaryImage.mediaFile,
                                            )}
                                            alt=""
                                            width={25}
                                            height={25}
                                            style={{
                                                objectFit: 'contain',
                                                position: 'absolute',
                                                top: 0,
                                                left: 0,
                                            }}
                                        />
                                    )}
                                    {goal.imageTag && (
                                        <Chip
                                            label={goal.imageTag.label}
                                            sx={{
                                                position: 'absolute',
                                                top: 0,
                                                right: 0,
                                                backgroundColor:
                                                    goal.imageTag.color,
                                                opacity: 0.9,
                                            }}
                                            size="small"
                                        />
                                    )}
                                    {goal.count && (
                                        <Typography
                                            sx={{
                                                position: 'absolute',
                                                bottom: -8,
                                                right: 0,
                                                filter: 'drop-shadow(2px 2px 2px rgba(0,0,0,0))',
                                                textShadow: '2px 2px black',
                                                fontSize: 24,
                                            }}
                                        >
                                            {goal.count}
                                        </Typography>
                                    )}
                                </Box>
                            </Box>
                        ) : (
                            <TextFit
                                text={goal?.goal ?? ''}
                                sx={{
                                    p: 1,
                                    filter: 'drop-shadow(2px 2px 2px rgba(0,0,0,0))',
                                }}
                            />
                        )}
                    </Box>
                    {colors.map((color, index) => (
                        <Box
                            key={`${color}-${index}`}
                            sx={{
                                position: 'absolute',
                                width: '100%',
                                height: '100%',
                            }}
                            style={{
                                backgroundImage: `conic-gradient(from ${
                                    colorPortion * index
                                }deg, ${color} 0deg, ${color} ${colorPortion}deg, rgba(0,0,0,0) ${colorPortion}deg)`,
                            }}
                        />
                    ))}
                    {revealed && showCounters && (
                        <Box
                            sx={{
                                position: 'absolute',
                                bottom: 0,
                                display: 'flex',
                                backgroundColor: 'rgba(0,0,0,0.7)',
                                px: 0.5,
                                width: '100%',
                                zIndex: 30,
                            }}
                        >
                            <IconButton
                                size="small"
                                onClick={(e) => {
                                    updateProgress(-1);
                                    e.stopPropagation();
                                }}
                                sx={{ padding: 0.25 }}
                            >
                                <Remove fontSize="small" />
                            </IconButton>
                            <Typography
                                sx={{
                                    textAlign: 'center',
                                    color: 'white',
                                    pointerEvents: 'none',
                                    flexGrow: 1,
                                }}
                            >
                                {counter}
                            </Typography>
                            <IconButton
                                size="small"
                                onClick={(e) => {
                                    updateProgress(+1);
                                    e.stopPropagation();
                                }}
                                sx={{ padding: 0.25 }}
                            >
                                <Add fontSize="small" />
                            </IconButton>
                        </Box>
                    )}
                    {isStarred && (
                        <Box sx={{ position: 'absolute', right: 0 }}>
                            <Star />
                        </Box>
                    )}
                    {!revealed && <Box sx={fogSx} />}
                    {animating && (
                        <Box
                            sx={{
                                ...fogSx,
                                animation: 'fogReveal 1s ease-in forwards',
                            }}
                        />
                    )}
                </Box>
            </Tooltip>
            {menuOpen && (
                <div
                    ref={refs.setFloating}
                    {...getFloatingProps({
                        style: { ...floatingStyles, zIndex: 100 },
                    })}
                >
                    <FloatingArrow
                        ref={arrowRef}
                        context={context}
                        fill={grey[900]}
                        stroke={grey[700]}
                        strokeWidth={1}
                    />
                    <Paper sx={{ maxWidth: 'min(320px, calc(100vw - 20px))' }}>
                        {menuViaTouch && goal && (
                            <Box
                                sx={{
                                    px: 2,
                                    pt: 1.5,
                                    pb: 1,
                                    textAlign: 'left',
                                    borderBottom: 1,
                                    borderColor: 'divider',
                                }}
                            >
                                <Typography
                                    variant="subtitle2"
                                    sx={{ fontWeight: 'bold' }}
                                >
                                    {goal.goal}
                                </Typography>
                                {goal.description && (
                                    <Typography
                                        variant="body2"
                                        sx={{ color: 'text.secondary' }}
                                    >
                                        {goal.description}
                                    </Typography>
                                )}
                            </Box>
                        )}
                        {/* touch dismissal is handled by useDismiss; listening
                            for touchend here would close the menu as soon as
                            the long-press is released */}
                        <ClickAwayListener
                            onClickAway={handleClose}
                            touchEvent={false}
                        >
                            <MenuList
                                autoFocusItem={menuOpen}
                                id="composition-menu"
                                aria-labelledby={`cell-${row}-${col}`}
                                onKeyDown={handleListKeyDown}
                                dense
                            >
                                <MenuItem
                                    onClick={() => {
                                        toggleGoalStar(row, col);
                                        handleClose();
                                    }}
                                    divider
                                >
                                    <ListItemIcon>
                                        <Star />
                                    </ListItemIcon>
                                    <ListItemText
                                        sx={{
                                            textAlign: 'left',
                                        }}
                                    >
                                        Star
                                    </ListItemText>
                                    <ListItemText
                                        sx={{
                                            display: menuViaTouch
                                                ? 'none'
                                                : undefined,
                                        }}
                                    >
                                        <Typography
                                            variant="body2"
                                            sx={{
                                                color: 'text.secondary',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'flex-end',
                                                ml: 4,
                                            }}
                                        >
                                            Ctrl+
                                            <MouseRightClickOutline />
                                        </Typography>
                                    </ListItemText>
                                </MenuItem>
                                <MenuItem
                                    onClick={() => {
                                        updateProgress(1);
                                    }}
                                >
                                    <ListItemIcon>
                                        <Add />
                                    </ListItemIcon>
                                    <ListItemText
                                        sx={{
                                            textAlign: 'left',
                                        }}
                                    >
                                        Increment
                                    </ListItemText>
                                    <ListItemText
                                        sx={{
                                            display: menuViaTouch
                                                ? 'none'
                                                : undefined,
                                        }}
                                    >
                                        <Typography
                                            variant="body2"
                                            sx={{
                                                color: 'text.secondary',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'flex-end',
                                                ml: 4,
                                            }}
                                        >
                                            Ctrl+
                                            <MouseLeftClickOutline />
                                        </Typography>
                                    </ListItemText>
                                </MenuItem>
                                <MenuItem
                                    onClick={() => {
                                        updateProgress(-1);
                                    }}
                                >
                                    <ListItemIcon>
                                        <Remove />
                                    </ListItemIcon>
                                    <ListItemText
                                        sx={{
                                            textAlign: 'left',
                                        }}
                                    >
                                        Decrement
                                    </ListItemText>
                                    <ListItemText
                                        sx={{
                                            display: menuViaTouch
                                                ? 'none'
                                                : undefined,
                                        }}
                                    >
                                        <Typography
                                            variant="body2"
                                            sx={{
                                                color: 'text.secondary',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'flex-end',
                                                ml: 4,
                                            }}
                                        >
                                            Ctrl+Shift+
                                            <MouseLeftClickOutline />
                                        </Typography>
                                    </ListItemText>
                                </MenuItem>
                            </MenuList>
                        </ClickAwayListener>
                    </Paper>
                </div>
            )}
        </>
    );
}
